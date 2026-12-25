//! 纯 Rust 跨平台字体管理与 Parley → Krilla 字形绘制层。
//! 系统字体目录按进程共享一次（macOS CoreText / Windows DirectWrite），
//! 每份文档持有独立 Collection 覆盖层，内嵌字体全程驻留内存，不写临时文件。
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, Mutex, OnceLock},
};

use anyhow::{ensure, Context, Result};
use krilla::{
    color::rgb,
    geom::{Point, Transform},
    num::NormalizedF32,
    paint::{Fill, LineCap, LineJoin, Stroke},
    surface::Surface,
    text::{Font as KrillaFont, GlyphId, KrillaGlyph, Tag},
    Data,
};
use parley::{
    fontique::{
        Blob, Collection, CollectionOptions, FontInfoOverride, FontStyle, FontWeight,
        GenericFamily, Synthesis,
    },
    FontContext, FontData, LayoutContext, Line,
};

use crate::protocol::FontResource;

fn base_system_collection() -> Collection {
    static SYSTEM_COLLECTION: OnceLock<Mutex<Collection>> = OnceLock::new();
    let template = SYSTEM_COLLECTION.get_or_init(|| {
        let mut collection = Collection::new(CollectionOptions {
            system_fonts: true,
            shared: false,
        });
        configure_platform_fallbacks(&mut collection);
        Mutex::new(collection)
    });
    template.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

fn configure_platform_fallbacks(collection: &mut Collection) {
    let append_if_present =
        |collection: &mut Collection, generic: GenericFamily, names: &[&str]| {
            let ids: Vec<_> = names
                .iter()
                .filter_map(|name| collection.family_id(name))
                .collect();
            if !ids.is_empty() {
                collection.append_generic_families(generic, ids.into_iter());
            }
        };
    #[cfg(target_os = "macos")]
    {
        append_if_present(
            collection,
            GenericFamily::SansSerif,
            &["PingFang SC", "Hiragino Sans GB", "Helvetica Neue", "Arial"],
        );
        append_if_present(
            collection,
            GenericFamily::Serif,
            &["Songti SC", "STSong", "Times New Roman", "Georgia"],
        );
        append_if_present(
            collection,
            GenericFamily::Monospace,
            &["Menlo", "SF Mono", "PingFang SC"],
        );
        append_if_present(
            collection,
            GenericFamily::FangSong,
            &["STFangsong", "Songti SC", "STSong"],
        );
        append_if_present(
            collection,
            GenericFamily::Cursive,
            &["Kaiti SC", "STKaiti", "Apple Chancery"],
        );
        append_if_present(
            collection,
            GenericFamily::Fantasy,
            &["Songti SC", "Papyrus"],
        );
        append_if_present(
            collection,
            GenericFamily::SystemUi,
            &["PingFang SC", "Hiragino Sans GB", "Helvetica Neue"],
        );
        append_if_present(
            collection,
            GenericFamily::UiSansSerif,
            &["PingFang SC", "Hiragino Sans GB", "Helvetica Neue"],
        );
        append_if_present(
            collection,
            GenericFamily::UiSerif,
            &["New York", "Songti SC", "STSong", "Georgia"],
        );
        append_if_present(
            collection,
            GenericFamily::UiMonospace,
            &["SF Mono", "Menlo", "PingFang SC"],
        );
        append_if_present(
            collection,
            GenericFamily::UiRounded,
            &["SF Pro Rounded", "PingFang SC", "Helvetica Neue"],
        );
        append_if_present(
            collection,
            GenericFamily::Math,
            &["STIX Two Math", "Cambria Math", "Apple Symbols"],
        );
        append_if_present(collection, GenericFamily::Emoji, &["Apple Color Emoji"]);
    }
    #[cfg(target_os = "windows")]
    {
        append_if_present(
            collection,
            GenericFamily::SansSerif,
            &["Segoe UI", "Microsoft YaHei", "Arial"],
        );
        append_if_present(
            collection,
            GenericFamily::Serif,
            &["Times New Roman", "SimSun", "Georgia"],
        );
        append_if_present(
            collection,
            GenericFamily::Monospace,
            &["Consolas", "Microsoft YaHei"],
        );
        append_if_present(
            collection,
            GenericFamily::FangSong,
            &["FangSong", "STFangsong", "SimSun"],
        );
        append_if_present(
            collection,
            GenericFamily::Cursive,
            &["KaiTi", "STKaiti", "Comic Sans MS"],
        );
        append_if_present(
            collection,
            GenericFamily::Fantasy,
            &["Impact", "SimHei", "Microsoft YaHei"],
        );
        append_if_present(
            collection,
            GenericFamily::SystemUi,
            &["Segoe UI", "Microsoft YaHei"],
        );
        append_if_present(
            collection,
            GenericFamily::UiSansSerif,
            &["Segoe UI", "Microsoft YaHei"],
        );
        append_if_present(
            collection,
            GenericFamily::UiSerif,
            &["Georgia", "Times New Roman", "SimSun"],
        );
        append_if_present(
            collection,
            GenericFamily::UiMonospace,
            &["Consolas", "Microsoft YaHei"],
        );
        append_if_present(
            collection,
            GenericFamily::UiRounded,
            &["Segoe UI", "Microsoft YaHei"],
        );
        append_if_present(
            collection,
            GenericFamily::Math,
            &["Cambria Math", "Segoe UI Symbol"],
        );
        append_if_present(collection, GenericFamily::Emoji, &["Segoe UI Emoji"]);
    }
}

#[derive(Hash, Eq, PartialEq)]
struct FontCacheKey {
    ptr: usize,
    len: usize,
    index: u32,
    variations: Vec<([u8; 4], u32)>,
}

/// 单份 PDF 独占的字体与排版上下文；可被 Canvas 重放器与原生 Markdown 排版器共用。
pub struct FontEngine {
    pub font_cx: FontContext,
    pub layout_cx: LayoutContext<[u8; 4]>,
    krilla_fonts: HashMap<FontCacheKey, KrillaFont>,
    family_names: HashMap<(usize, usize, u32), String>,
    embedded_seen: BTreeMap<String, Vec<(u16, String)>>,
    embedded_bytes: usize,
    embedded_count: usize,
}

impl Default for FontEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl FontEngine {
    pub fn new() -> Self {
        Self {
            font_cx: FontContext {
                collection: base_system_collection(),
                source_cache: Default::default(),
            },
            layout_cx: LayoutContext::new(),
            krilla_fonts: HashMap::new(),
            family_names: HashMap::new(),
            embedded_seen: BTreeMap::new(),
            embedded_bytes: 0,
            embedded_count: 0,
        }
    }

    /// 纯内存注册文档内嵌字体；校验字体格式并提取真实字族名用于诊断。
    pub fn add_embedded(&mut self, fonts: &[FontResource]) -> Result<()> {
        for font in fonts {
            self.embedded_bytes += font.bytes.len();
            self.embedded_count += 1;
            ensure!(
                self.embedded_count <= 64 && self.embedded_bytes <= 64 * 1024 * 1024,
                "Document font resource limit exceeded"
            );
            let bindings = self
                .embedded_seen
                .entry(font.family.to_lowercase())
                .or_default();
            ensure!(
                !bindings
                    .iter()
                    .any(|(weight, style)| *weight == font.weight && *style == font.style),
                "Duplicate embedded font face"
            );

            let blob = Blob::new(Arc::new(font.bytes.clone()));
            let mut probe = Collection::new(CollectionOptions {
                system_fonts: false,
                shared: false,
            });
            let probed = probe.register_fonts(blob.clone(), None);
            ensure!(!probed.is_empty(), "Invalid embedded OpenType font");
            let real_family = probe
                .family_name(probed[0].0)
                .context("Embedded font has no Unicode family name")?
                .to_owned();
            ensure!(
                !real_family.contains([',', '\0']),
                "Unsupported embedded font family name"
            );
            // 确保 krilla 也能解析该字体。
            let krilla_probe =
                Data::from(Arc::new(blob.clone()) as Arc<dyn AsRef<[u8]> + Send + Sync>);
            ensure!(
                KrillaFont::new(krilla_probe, 0).is_some(),
                "Cannot load embedded font into PDF renderer"
            );

            let override_info = FontInfoOverride {
                family_name: Some(&font.family),
                weight: Some(FontWeight::new(f32::from(font.weight))),
                style: Some(if font.style == "italic" {
                    FontStyle::Italic
                } else {
                    FontStyle::Normal
                }),
                ..Default::default()
            };
            let registered = self
                .font_cx
                .collection
                .register_fonts(blob.clone(), Some(override_info));
            ensure!(
                !registered.is_empty(),
                "Cannot register embedded font into document collection"
            );
            let slice = blob.as_ref();
            self.family_names
                .insert((slice.as_ptr() as usize, slice.len(), 0), real_family);
            bindings.push((font.weight, font.style.clone()));
        }
        Ok(())
    }

    pub fn krilla_font(&mut self, font: &FontData, synthesis: Synthesis) -> Option<KrillaFont> {
        let slice = font.data.as_ref();
        let raw_vars: Vec<(Tag, f32)> = synthesis
            .variation_settings()
            .map(|(tag, val)| (Tag::new(&tag.to_bytes()), val))
            .collect();
        let key = FontCacheKey {
            ptr: slice.as_ptr() as usize,
            len: slice.len(),
            index: font.index,
            variations: raw_vars
                .iter()
                .map(|(tag, val)| (*tag.get(), val.to_bits()))
                .collect(),
        };
        if let Some(cached) = self.krilla_fonts.get(&key) {
            return Some(cached.clone());
        }
        let data = Data::from(Arc::new(font.data.clone()) as Arc<dyn AsRef<[u8]> + Send + Sync>);
        let created = if raw_vars.is_empty() {
            KrillaFont::new(data, font.index)?
        } else {
            KrillaFont::new_variable(data, font.index, &raw_vars).or_else(|| {
                KrillaFont::new(
                    Data::from(Arc::new(font.data.clone()) as Arc<dyn AsRef<[u8]> + Send + Sync>),
                    font.index,
                )
            })?
        };
        self.krilla_fonts.insert(key, created.clone());
        Some(created)
    }

    /// 获取字体实际字族名用于诊断日志（永不泄露用户正文）。
    pub fn actual_family_name(&mut self, font: &FontData) -> String {
        let slice = font.data.as_ref();
        let key = (slice.as_ptr() as usize, slice.len(), font.index);
        if let Some(name) = self.family_names.get(&key) {
            return name.clone();
        }
        let mut probe = Collection::new(CollectionOptions {
            system_fonts: false,
            shared: false,
        });
        let registered = probe.register_fonts(font.data.clone(), None);
        let family_id = registered
            .iter()
            .find_map(|(family_id, infos)| {
                infos
                    .iter()
                    .any(|info| info.index() == font.index)
                    .then_some(*family_id)
            })
            .or_else(|| registered.first().map(|(family_id, _)| *family_id));
        let name = family_id
            .and_then(|id| probe.family_name(id))
            .unwrap_or("unknown")
            .to_owned();
        self.family_names.insert(key, name.clone());
        name
    }
}

/// 将一行 Parley 排版结果绘制到 Krilla Surface，自动处理合成粗体、合成斜体、可变字体与 ToUnicode 映射。
/// 合并同行中字形字体、字号、合成样式与笔刷完全一致的相邻脚本 run，避免中英混排被拆成多个 BT/ET 块。
#[allow(clippy::too_many_arguments)]
pub fn draw_parley_line(
    engine: &mut FontEngine,
    surface: &mut Surface<'_>,
    line: &Line<'_, [u8; 4]>,
    text: &str,
    origin_x: f32,
    origin_y: f32,
    override_fill: Option<&Fill>,
    override_stroke: Option<&Stroke>,
    mut on_font: impl FnMut(&str),
) {
    struct MergedBatch {
        font: KrillaFont,
        font_size: f32,
        synthesis: Synthesis,
        style: Option<parley::Style<[u8; 4]>>,
        underline_size: f32,
        underline_offset: f32,
        strikethrough_size: f32,
        strikethrough_offset: f32,
        start_x: f32,
        advance: f32,
        glyphs: Vec<KrillaGlyph>,
    }

    let baseline = origin_y + line.metrics().baseline;
    let mut cursor_x = origin_x + line.metrics().inline_min_coord + line.metrics().offset;
    let mut batches: Vec<MergedBatch> = Vec::new();

    for run in line.runs() {
        let font_size = run.font_size();
        if !font_size.is_finite() || font_size <= 0.0 {
            cursor_x += run.advance();
            continue;
        }
        let synthesis = run.synthesis();
        let Some(krilla_font) = engine.krilla_font(run.font(), synthesis) else {
            cursor_x += run.advance();
            continue;
        };
        let actual_name = engine.actual_family_name(run.font());
        on_font(&actual_name);

        let metrics = run.font_metrics();
        let clusters: Vec<_> = run.visual_clusters().collect();
        let mut idx = 0usize;
        while idx < clusters.len() {
            let cluster = clusters[idx];
            let style = cluster.style().clone();

            // 合并同一连字原子的字节区间与前进宽度，防止 ToUnicode 丢失连字字符。
            let mut range = cluster.text_range();
            let mut atom_advance = cluster.advance();
            let mut atom_glyphs: Vec<_> = cluster.glyphs().collect();
            let mut next_idx = idx + 1;
            if cluster.is_ligature_start() || cluster.is_ligature_continuation() {
                while next_idx < clusters.len() && clusters[next_idx].is_ligature_continuation() {
                    let cont = clusters[next_idx];
                    let cont_range = cont.text_range();
                    range.start = range.start.min(cont_range.start);
                    range.end = range.end.max(cont_range.end);
                    atom_advance += cont.advance();
                    if atom_glyphs.is_empty() {
                        atom_glyphs.extend(cont.glyphs());
                    }
                    next_idx += 1;
                }
            }

            let can_merge = batches.last().is_some_and(|prev| {
                prev.font == krilla_font
                    && prev.font_size.to_bits() == font_size.to_bits()
                    && prev.synthesis == synthesis
                    && prev.style.as_ref() == Some(&style)
                    && (prev.start_x + prev.advance - cursor_x).abs() < 0.05
            });
            if !can_merge {
                batches.push(MergedBatch {
                    font: krilla_font.clone(),
                    font_size,
                    synthesis,
                    style: Some(style),
                    underline_size: metrics.underline_size,
                    underline_offset: metrics.underline_offset,
                    strikethrough_size: metrics.strikethrough_size,
                    strikethrough_offset: metrics.strikethrough_offset,
                    start_x: cursor_x,
                    advance: 0.0,
                    glyphs: Vec::new(),
                });
            }

            let batch = batches.last_mut().unwrap();
            let glyph_advance_sum: f32 = atom_glyphs.iter().map(|g| g.advance).sum();
            let extra_gap = atom_advance - glyph_advance_sum;
            let glyph_count = atom_glyphs.len();
            for (gi, g) in atom_glyphs.into_iter().enumerate() {
                let adv = if gi + 1 == glyph_count {
                    g.advance + extra_gap
                } else {
                    g.advance
                };
                batch.glyphs.push(KrillaGlyph::new(
                    GlyphId::new(g.id),
                    adv / font_size,
                    g.x / font_size,
                    -g.y / font_size,
                    0.0,
                    range.clone(),
                    None,
                ));
            }
            batch.advance += atom_advance;
            cursor_x += atom_advance;
            idx = next_idx;
        }
    }

    for batch in batches {
        if batch.glyphs.is_empty() {
            continue;
        }
        let [r, g, b, a] = batch.style.as_ref().map_or([0, 0, 0, 255], |s| s.brush);
        let default_fill = Fill {
            paint: rgb::Color::new(r, g, b).into(),
            opacity: NormalizedF32::new(f32::from(a) / 255.0).unwrap_or(NormalizedF32::ONE),
            rule: Default::default(),
        };
        let active_fill = match (override_fill, override_stroke) {
            (Some(f), _) => Some(f.clone()),
            (None, Some(_)) => None,
            (None, None) => Some(default_fill),
        };
        let active_stroke = if let Some(s) = override_stroke {
            Some(s.clone())
        } else if batch.synthesis.embolden() {
            active_fill.as_ref().map(|f| Stroke {
                paint: f.paint.clone(),
                width: (batch.font_size * 0.028).max(0.25),
                miter_limit: 4.0,
                line_cap: LineCap::Round,
                line_join: LineJoin::Round,
                opacity: f.opacity,
                dash: None,
            })
        } else {
            None
        };

        surface.set_fill(active_fill);
        surface.set_stroke(active_stroke);

        if let Some(skew_deg) = batch.synthesis.skew() {
            let kx = -skew_deg.to_radians().tan();
            surface.push_transform(&Transform::from_translate(batch.start_x, baseline));
            surface.push_transform(&Transform::from_skew(kx, 0.0));
            surface.draw_glyphs(
                Point::from_xy(0.0, 0.0),
                &batch.glyphs,
                batch.font.clone(),
                text,
                batch.font_size,
                false,
            );
            surface.pop();
            surface.pop();
        } else {
            surface.draw_glyphs(
                Point::from_xy(batch.start_x, baseline),
                &batch.glyphs,
                batch.font.clone(),
                text,
                batch.font_size,
                false,
            );
        }

        // 绘制 Markdown 等富文本需要的下划线与删除线装饰。
        if let Some(style) = &batch.style {
            if let Some(ul) = &style.underline {
                let thick = ul.size.unwrap_or(batch.underline_size).max(0.6);
                let offset = ul.offset.unwrap_or(batch.underline_offset);
                draw_decoration_line(
                    surface,
                    batch.start_x,
                    baseline - offset,
                    batch.advance,
                    thick,
                    ul.brush,
                );
            }
            if let Some(st) = &style.strikethrough {
                let thick = st.size.unwrap_or(batch.strikethrough_size).max(0.6);
                let offset = st.offset.unwrap_or(batch.strikethrough_offset);
                draw_decoration_line(
                    surface,
                    batch.start_x,
                    baseline - offset,
                    batch.advance,
                    thick,
                    st.brush,
                );
            }
        }
    }
}

fn draw_decoration_line(
    surface: &mut Surface<'_>,
    x: f32,
    y: f32,
    width: f32,
    thickness: f32,
    rgba: [u8; 4],
) {
    if width <= 0.0 {
        return;
    }
    let Some(rect) = krilla::geom::Rect::from_xywh(x, y - thickness * 0.5, width, thickness) else {
        return;
    };
    let mut pb = krilla::geom::PathBuilder::new();
    pb.push_rect(rect);
    if let Some(path) = pb.finish() {
        surface.set_fill(Some(Fill {
            paint: rgb::Color::new(rgba[0], rgba[1], rgba[2]).into(),
            opacity: NormalizedF32::new(f32::from(rgba[3]) / 255.0).unwrap_or(NormalizedF32::ONE),
            rule: Default::default(),
        }));
        surface.set_stroke(None);
        surface.draw_path(&path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn resource(bytes: &[u8]) -> FontResource {
        FontResource {
            family: "Document Alias".into(),
            weight: 400,
            style: "normal".into(),
            bytes: bytes.to_vec(),
        }
    }

    #[test]
    fn embedded_fonts_are_isolated_in_memory() {
        let mut first = FontEngine::new();
        let mut second = FontEngine::new();
        first
            .add_embedded(&[resource(include_bytes!("../tests/fixtures/font-a.ttf"))])
            .unwrap();
        second
            .add_embedded(&[resource(include_bytes!("../tests/fixtures/font-b.ttf"))])
            .unwrap();

        let measure = |engine: &mut FontEngine| -> f32 {
            let mut builder =
                engine
                    .layout_cx
                    .ranged_builder(&mut engine.font_cx, "A中", 1.0, false);
            builder.push_default(parley::StyleProperty::FontFamily(
                parley::FontFamily::named("Document Alias"),
            ));
            builder.push_default(parley::StyleProperty::FontSize(10.0));
            let mut layout = builder.build("A中");
            layout.break_all_lines(None);
            layout.width()
        };
        assert!((measure(&mut first) - 10.0).abs() < 0.5);
        assert!((measure(&mut second) - 16.0).abs() < 0.5);
        assert!(first.add_embedded(&[resource(b"bad font")]).is_err());
        assert!(first
            .add_embedded(&[resource(include_bytes!("../tests/fixtures/font-a.ttf"))])
            .is_err());
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn system_fonts_handle_cjk_emoji_and_synthetic_styles() {
        let mut engine = FontEngine::new();
        for (family, weight, style, sample) in [
            (
                "sans-serif",
                400.0,
                FontStyle::Normal,
                "Hello 中文 e\u{0301} 👩‍💻",
            ),
            ("sans-serif", 700.0, FontStyle::Normal, "中文粗体 Bold"),
            ("sans-serif", 400.0, FontStyle::Italic, "中文斜体 Italic"),
            ("serif", 650.0, FontStyle::Normal, "宋体混排 650"),
        ] {
            let mut builder =
                engine
                    .layout_cx
                    .ranged_builder(&mut engine.font_cx, sample, 1.0, false);
            builder.push_default(parley::StyleProperty::FontFamily(parley::FontFamily::from(
                family,
            )));
            builder.push_default(parley::StyleProperty::FontSize(12.0));
            builder.push_default(parley::StyleProperty::FontWeight(FontWeight::new(weight)));
            builder.push_default(parley::StyleProperty::FontStyle(style));
            let mut layout = builder.build(sample);
            layout.break_all_lines(None);
            assert!(layout.width() > 0.0, "{family} {weight} {sample}");
            let mut drawn_runs = 0;
            for line in layout.lines() {
                for run in line.runs() {
                    assert!(engine.krilla_font(run.font(), run.synthesis()).is_some());
                    drawn_runs += 1;
                }
            }
            assert!(drawn_runs > 0);
        }
    }
}
