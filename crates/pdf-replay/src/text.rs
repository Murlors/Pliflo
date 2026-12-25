//! Canvas 2D CSS font 字符串解析与单行文本对齐/基线渲染。
use std::collections::{BTreeMap, BTreeSet};

use anyhow::{ensure, Context, Result};
use krilla::{
    geom::Transform,
    paint::{Fill, Stroke},
    surface::Surface,
};
use parley::{BaseDirection, FontFamily, FontStyle, FontWeight, StyleProperty};

use crate::{
    fonts::{draw_parley_line, FontEngine},
    protocol::State,
    FontDiagnostic,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ParsedFamily {
    pub name: String,
    pub generic: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ParsedFont {
    pub family_css: String,
    pub families: Vec<ParsedFamily>,
    pub size: f32,
    pub weight: f32,
    pub style: FontStyle,
}

/// 只解析 px 之前的样式，不把字体族名中的 Bold/Italic 当作样式。
pub(crate) fn parse_font(font: &str, aliases: &BTreeMap<String, String>) -> Result<ParsedFont> {
    ensure!(!font.contains('\0'), "NUL in font is unsupported");
    let (before, after) = font
        .split_once("px")
        .context("Expected px font size followed by family")?;
    ensure!(
        after.starts_with(char::is_whitespace),
        "Expected whitespace after px"
    );
    let mut tokens: Vec<_> = before.split_whitespace().collect();
    let size = tokens.pop().context("Missing font size")?;
    ensure!(
        !size.is_empty() && size.bytes().all(|b| b.is_ascii_digit() || b == b'.'),
        "Invalid font size"
    );
    let size: f64 = size.parse().context("Invalid font size")?;
    ensure!(
        size.is_finite() && size > 0.0 && size <= 16_384.0,
        "Font size must be in (0,16384]"
    );

    let mut families = Vec::new();
    let mut parsed_families = Vec::new();
    for raw in after.split(',').map(str::trim) {
        let name = if raw.starts_with(['\'', '"']) {
            let quote = raw.chars().next().unwrap();
            ensure!(
                raw.len() >= 2 && raw.ends_with(quote),
                "Unclosed font family quote"
            );
            &raw[1..raw.len() - 1]
        } else {
            raw
        };
        ensure!(!name.is_empty(), "Empty font family");
        let resolved = aliases.get(name).map(String::as_str).unwrap_or(name);
        // 统一转为标准 CSS 列表格式，保留带空格字族名的引号。
        let lower = resolved.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "serif"
                | "sans-serif"
                | "monospace"
                | "cursive"
                | "fantasy"
                | "system-ui"
                | "ui-serif"
                | "ui-sans-serif"
                | "ui-monospace"
                | "ui-rounded"
                | "emoji"
                | "math"
                | "fangsong"
        ) {
            families.push(lower.clone());
            parsed_families.push(ParsedFamily {
                name: lower,
                generic: true,
            });
        } else if lower == "-apple-system" || lower == "blinkmacsystemfont" {
            families.push("system-ui".to_owned());
            parsed_families.push(ParsedFamily {
                name: "system-ui".to_owned(),
                generic: true,
            });
        } else {
            let clean = resolved.replace('"', "");
            families.push(format!("\"{clean}\""));
            parsed_families.push(ParsedFamily {
                name: clean,
                generic: false,
            });
        }
    }

    let mut weight = 400.0_f32;
    let mut style = FontStyle::Normal;
    for token in tokens {
        match token {
            "normal" => {}
            "bold" => weight = 700.0,
            "italic" => style = FontStyle::Italic,
            "oblique" => style = FontStyle::Oblique(None),
            value => {
                ensure!(
                    value.bytes().all(|b| b.is_ascii_digit()),
                    "Unsupported font style prefix"
                );
                let value: u16 = value.parse().context("Unsupported font weight")?;
                ensure!(
                    (1..=1000).contains(&value),
                    "Font weight must be in [1,1000]"
                );
                weight = f32::from(value);
            }
        }
    }

    Ok(ParsedFont {
        family_css: families.join(", "),
        families: parsed_families,
        size: size as f32,
        weight,
        style,
    })
}

fn normalize_family_key(name: &str) -> String {
    name.chars()
        .filter(|ch| !ch.is_whitespace() && *ch != '-' && *ch != '_')
        .flat_map(char::to_lowercase)
        .collect()
}

fn sanitize_font_label(name: &str) -> Option<String> {
    let cleaned: String = name.chars().filter(|ch| !ch.is_control()).collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

fn is_symbol_or_emoji_font(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.contains("emoji")
        || lower.contains("symbol")
        || lower.contains("lastresort")
        || lower.contains("dingbat")
}

const SONG_SC: &[&str] = &["SimSun", "NSimSun", "Songti SC", "STSong"];
const SONG_TC: &[&str] = &["PMingLiU", "MingLiU", "Songti TC", "Songti SC", "SimSun"];
const FANGSONG: &[&str] = &["FangSong", "STFangsong", "Songti SC", "SimSun"];
const KAI_SC: &[&str] = &["KaiTi", "Kaiti SC", "STKaiti", "Songti SC", "SimSun"];
const KAI_TC: &[&str] = &[
    "DFKai-SB",
    "BiauKaiTC",
    "BiauKaiHK",
    "Kaiti TC",
    "Kaiti SC",
    "STKaiti",
    "KaiTi",
];
const HEI_SC: &[&str] = &[
    "SimHei",
    "Heiti SC",
    "STHeiti",
    "PingFang SC",
    "Microsoft YaHei",
];
const SANS_SC: &[&str] = &[
    "Microsoft YaHei",
    "DengXian",
    "PingFang SC",
    "Hiragino Sans GB",
    "Heiti SC",
    "SimHei",
];
const SANS_TC: &[&str] = &[
    "Microsoft JhengHei",
    "PingFang TC",
    "Heiti TC",
    "PingFang SC",
    "Microsoft YaHei",
];
const LATIN_SANS: &[&str] = &["Calibri", "Carlito", "Helvetica Neue", "Segoe UI", "Arial"];
const LATIN_SERIF: &[&str] = &["Cambria", "Caladea", "Georgia", "Times New Roman"];
const LATIN_PALATINO: &[&str] = &[
    "Palatino Linotype",
    "Palatino",
    "Georgia",
    "Times New Roman",
];
const LATIN_MONO: &[&str] = &["Consolas", "Menlo", "SF Mono", "Courier New"];

/// 精确表未命中时，对未知字体做保守词根风格归类（参考 LibreOffice VCL.xcu FontType 思路）。
fn classify_unknown_font_style(normalized_key: &str) -> &'static [&'static str] {
    let is_tc = normalized_key.contains('繁')
        || normalized_key.contains('體')
        || normalized_key.contains("標楷")
        || normalized_key.contains("細明")
        || normalized_key.contains("正黑")
        || normalized_key.contains('儷')
        || normalized_key.ends_with("tc")
        || normalized_key.ends_with("hk")
        || normalized_key.ends_with("tw");

    // 1. 等宽优先（避免 "DejaVu Sans Mono" 被 "sans" 抢先归类）
    if normalized_key.contains("mono")
        || normalized_key.contains("console")
        || normalized_key.contains("courier")
        || normalized_key.ends_with("code")
    {
        return LATIN_MONO;
    }
    // 2. 仿宋优先于宋体（"仿宋"/"fangsong" 含 "宋"/"song"）
    if normalized_key.contains("仿宋") || normalized_key.contains("fangsong") {
        return FANGSONG;
    }
    // 3. 楷体（避免裸匹配 "kai" 误伤非楷体字族）
    if normalized_key.contains('楷')
        || normalized_key.contains("kaiti")
        || normalized_key.contains("simkai")
        || normalized_key.contains("fzkai")
        || normalized_key.contains("stkai")
        || normalized_key.contains("biaukai")
        || normalized_key.contains("xingkai")
    {
        return if is_tc { KAI_TC } else { KAI_SC };
    }
    // 4. 宋体 / 明体
    if normalized_key.contains('宋')
        || normalized_key.contains("明体")
        || normalized_key.contains("明體")
        || normalized_key.contains("明朝")
        || normalized_key.contains("mincho")
        || normalized_key.contains("songti")
        || normalized_key.contains("simsun")
        || normalized_key.contains("stsong")
        || normalized_key.contains("fzsong")
        || normalized_key.contains("shusong")
        || normalized_key.contains("zhongsong")
        || normalized_key.contains("mingliu")
        || normalized_key.contains("lisung")
        || normalized_key.contains("myungjo")
    {
        return if is_tc { SONG_TC } else { SONG_SC };
    }
    // 5. 无衬线 / 黑体 / 圆体（必须在匹配通用 "serif" 之前，避免 "sansserif" 误判）
    if normalized_key.contains('黑')
        || normalized_key.contains("雅黑")
        || normalized_key.contains("等线")
        || normalized_key.contains("圆体")
        || normalized_key.contains("圓體")
        || normalized_key.contains("幼圆")
        || normalized_key.contains("ゴシック")
        || normalized_key.contains("고딕")
        || normalized_key.contains("heiti")
        || normalized_key.contains("simhei")
        || normalized_key.contains("yahei")
        || normalized_key.contains("jhenghei")
        || normalized_key.contains("xihei")
        || normalized_key.contains("dengxian")
        || normalized_key.contains("pingfang")
    {
        return if is_tc { SANS_TC } else { SANS_SC };
    }
    if normalized_key.contains("sans")
        || normalized_key.contains("gothic")
        || normalized_key.contains("grotesk")
        || normalized_key.contains("grotesque")
    {
        return LATIN_SANS;
    }
    // 6. 西文衬线
    if normalized_key.contains("serif")
        || normalized_key.contains("garamond")
        || normalized_key.contains("palatino")
        || normalized_key.contains("baskerville")
        || normalized_key.contains("cambria")
        || normalized_key.contains("didot")
        || normalized_key.contains("bodoni")
        || normalized_key.contains("caslon")
    {
        return LATIN_SERIF;
    }
    &[]
}

/// 跨平台 Office / 公文常见字体的同风格等效候选表（参考 LibreOffice VCL.xcu 与 Fontconfig 30-metric-aliases；
/// 仅在原字体未安装时按序补充，绝不抢占本机已安装原字）。
fn equivalent_font_candidates(normalized_key: &str) -> &'static [&'static str] {
    match normalized_key {
        // 中文宋体 / 明体（简体优先；若本机安装了原版 SimSun 则优先命中）
        "simsun"
        | "宋体"
        | "nsimsun"
        | "新宋体"
        | "simsunextb"
        | "simsunextg"
        | "stsong"
        | "songtisc"
        | "华文宋体"
        | "宋体sc"
        | "stzhongsong"
        | "华文中宋"
        | "fzxbsjw"
        | "fzssjw"
        | "fzsongti"
        | "方正小标宋简体"
        | "方正小标宋gbk"
        | "方正书宋简体"
        | "方正书宋gbk"
        | "sourcehanserifsc"
        | "sourcehanserifcn"
        | "思源宋体"
        | "notoserifsc"
        | "notoserifcjksc" => SONG_SC,
        // 中文繁体明体
        "mingliu" | "pmingliu" | "細明體" | "新細明體" | "细明体" | "新细明体" | "songtitc"
        | "lisongpro" | "儷宋pro" | "applelisung" | "sourcehanseriftc" | "notoseriftc"
        | "notoserifcjktc" => SONG_TC,
        // 中文仿宋（GB/T 9704 公文正文）
        "fangsong" | "仿宋" | "fangsonggb2312" | "仿宋gb2312" | "stfangsong" | "华文仿宋"
        | "fzfsjw" | "fzfangsong" | "方正仿宋简体" | "方正仿宋gbk" => FANGSONG,
        // 中文楷体 / 书法装饰体（简体；含 LibreOffice 常见旧别名 SimKai）
        "kaiti" | "simkai" | "楷体" | "kaitigb2312" | "楷体gb2312" | "stkaiti" | "华文楷体"
        | "kaitisc" | "stxingkai" | "华文行楷" | "stxinwei" | "华文新魏" | "stliti"
        | "华文隶书" | "lisu" | "隶书" | "fzktjw" | "fzkai" | "方正楷体简体" | "方正楷体gbk" => {
            KAI_SC
        }
        // 中文繁体标楷体
        "dfkaisb" | "biaukai" | "biaukaitc" | "biaukaihk" | "标楷体" | "標楷體" | "kaititc" => {
            KAI_TC
        }
        // 中文传统黑体
        "simhei" | "黑体" | "stheiti" | "华文黑体" | "heitisc" | "fzhtjw" | "fzhei"
        | "方正黑体简体" | "方正黑体gbk" => HEI_SC,
        // 中文现代无衬线 / 细黑 / 圆体（简体）
        "microsoftyahei"
        | "微软雅黑"
        | "microsoftyaheiui"
        | "dengxian"
        | "等线"
        | "dengxianlight"
        | "stxihei"
        | "华文细黑"
        | "youyuan"
        | "幼圆"
        | "pingfangsc"
        | "苹方简"
        | "hiraginosansgb"
        | "冬青黑体简体中文"
        | "notosanssc"
        | "notosanscjksc"
        | "sourcehansanssc"
        | "sourcehansanscn"
        | "思源黑体" => SANS_SC,
        // 中文现代无衬线（繁体）
        "microsoftjhenghei"
        | "微软正黑体"
        | "微軟正黑體"
        | "microsoftjhengheiui"
        | "pingfangtc"
        | "pingfanghk"
        | "苹方繁"
        | "蘋方繁"
        | "liheipro"
        | "儷黑pro"
        | "notosanstc"
        | "notosanscjktc"
        | "sourcehansanstc" => SANS_TC,
        // 日文黑体 / 明朝
        "yugothic"
        | "yugothicui"
        | "游ゴシック"
        | "游ゴシック体"
        | "meiryo"
        | "meiryoui"
        | "メイリオ"
        | "mspgothic"
        | "msgothic"
        | "ｍｓｐゴシック"
        | "ｍｓゴシック"
        | "hiraginosans"
        | "hiraginokakugothicpron" => &[
            "Yu Gothic",
            "Meiryo",
            "MS PGothic",
            "Hiragino Sans",
            "Hiragino Kaku Gothic ProN",
        ],
        "yumincho" | "游明朝" | "mspmincho" | "msmincho" | "ｍｓｐ明朝" | "ｍｓ明朝"
        | "hiraginominchopron" => &[
            "Yu Mincho",
            "MS PMincho",
            "Hiragino Mincho ProN",
            "Songti SC",
        ],
        // 韩文常见 Office 字体
        "malgungothic" | "맑은고딕" | "gulim" | "굴림" | "dotum" | "돋움" | "applesdgothicneo" => {
            &["Malgun Gothic", "Apple SD Gothic Neo", "Gulim"]
        }
        "batang" | "바탕" | "applemyungjo" => &["Batang", "AppleMyungjo", "Songti SC"],
        // 拉丁 Office 现代无衬线 + Linux 度量等价无衬线（Fontconfig 30-metric-aliases）
        "calibri"
        | "calibrilight"
        | "aptos"
        | "aptosdisplay"
        | "aptosnarrow"
        | "candara"
        | "corbel"
        | "bahnschrift"
        | "segoeui"
        | "segoeuivariable"
        | "helveticaneue"
        | "helvetica"
        | "sfpro"
        | "sfprotext"
        | "sfprodisplay"
        | "liberationsans"
        | "arimo"
        | "dejavusans"
        | "franklingothic"
        | "franklingothicbook"
        | "franklingothicmedium"
        | "centurygothic" => LATIN_SANS,
        "lucidasansunicode" | "lucidasans" => &[
            "Lucida Sans Unicode",
            "Lucida Grande",
            "Helvetica Neue",
            "Arial",
        ],
        "tahoma" | "verdana" | "trebuchetms" => &["Verdana", "Tahoma", "Helvetica Neue", "Arial"],
        // 拉丁 Office 经典衬线 + Linux 度量等价衬线
        "bookantiqua" | "palatinolinotype" | "palatino" => LATIN_PALATINO,
        "cambria" | "constantia" | "sitkatext" | "newyork" | "garamond" | "bookmanoldstyle"
        | "century" | "centuryschoolbook" | "liberationserif" | "tinos" | "dejavuserif" => {
            LATIN_SERIF
        }
        // 等宽代码字体（Windows / macOS / Linux 度量等价）
        "consolas" | "cascadiacode" | "cascadiamono" | "menlo" | "sfmono" | "liberationmono"
        | "cousine" | "dejavusansmono" => LATIN_MONO,
        _ => classify_unknown_font_style(normalized_key),
    }
}

pub(crate) struct TextRenderer<'a> {
    pub aliases: &'a BTreeMap<String, String>,
    pub diagnostics: bool,
    pub seen: BTreeSet<FontDiagnostic>,
    pub fallback_candidates: BTreeMap<String, Vec<String>>,
    pub resolved_primaries: BTreeSet<String>,
    pub engine: FontEngine,
}

impl TextRenderer<'_> {
    /// 识别文档声明的首选具名字体是否缺失；若已命中系统或内嵌字体则返回 None。
    fn missing_primary_family(&mut self, families: &[ParsedFamily]) -> Option<String> {
        for (index, family) in families.iter().enumerate() {
            if family.generic {
                return None;
            }
            if family.name.starts_with("__ooxml_") {
                if self
                    .engine
                    .font_cx
                    .collection
                    .family_id(&family.name)
                    .is_some()
                {
                    return None;
                }
                continue;
            }
            if family.name.starts_with('.') {
                return None;
            }
            // OOXML 未声明具体字体时会以 `"Noto Sans", "Noto Sans Hebrew", ...` 作为通用兜底栈开头，不视为缺字。
            if family.name.eq_ignore_ascii_case("Noto Sans")
                && families
                    .get(index + 1)
                    .is_some_and(|next| next.name.eq_ignore_ascii_case("Noto Sans Hebrew"))
            {
                return None;
            }
            if self
                .engine
                .font_cx
                .collection
                .family_id(&family.name)
                .is_some()
            {
                return None;
            }
            return Some(family.name.clone());
        }
        None
    }

    /// 汇总真正缺失的系统字体回退，排除已成功命中的字体与纯符号/Emoji 覆盖回退。
    pub fn collect_font_fallbacks(&self) -> Vec<FontDiagnostic> {
        let mut out = Vec::new();
        for (requested, actuals) in &self.fallback_candidates {
            let key = normalize_family_key(requested);
            if key.is_empty() || self.resolved_primaries.contains(&key) {
                continue;
            }
            let Some(clean_req) = sanitize_font_label(requested) else {
                continue;
            };
            let picked = actuals
                .iter()
                .find(|actual| !is_symbol_or_emoji_font(actual))
                .or_else(|| actuals.first());
            let Some(clean_actual) = picked.and_then(|actual| sanitize_font_label(actual)) else {
                continue;
            };
            if normalize_family_key(&clean_req) == normalize_family_key(&clean_actual) {
                continue;
            }
            out.push(FontDiagnostic {
                requested: clean_req,
                actual: clean_actual,
            });
        }
        out
    }

    /// 在原字体未命中本机或内嵌库时，紧随其后追加同风格已安装等效字体，避免直接塌缩到默认无衬线。
    fn resolve_family_css(&mut self, parsed: &ParsedFont) -> String {
        let mut expanded = Vec::with_capacity(parsed.families.len() + 4);
        let mut changed = false;
        for family in &parsed.families {
            if family.generic {
                expanded.push(family.name.clone());
                continue;
            }
            expanded.push(format!("\"{}\"", family.name));
            if family.name.starts_with("__ooxml_") || family.name.starts_with('.') {
                continue;
            }
            if self
                .engine
                .font_cx
                .collection
                .family_id(&family.name)
                .is_some()
            {
                continue;
            }
            let key = normalize_family_key(&family.name);
            for candidate in equivalent_font_candidates(&key) {
                if self
                    .engine
                    .font_cx
                    .collection
                    .family_id(candidate)
                    .is_some()
                {
                    expanded.push(format!("\"{candidate}\""));
                    changed = true;
                }
            }
        }
        if changed {
            expanded.join(", ")
        } else {
            parsed.family_css.clone()
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn draw(
        &mut self,
        surface: &mut Surface<'_>,
        state: &State,
        text: &str,
        x: f64,
        y: f64,
        max_width: Option<f64>,
        fill: Option<&Fill>,
        stroke: Option<&Stroke>,
    ) -> Result<()> {
        if text.is_empty() {
            return Ok(());
        }
        let parsed = parse_font(&state.font, self.aliases)?;
        let missing_primary = if self.diagnostics {
            self.missing_primary_family(&parsed.families)
        } else {
            None
        };
        let resolved_family_css = self.resolve_family_css(&parsed);
        let font_family = FontFamily::from(resolved_family_css.as_str());

        let mut builder =
            self.engine
                .layout_cx
                .ranged_builder(&mut self.engine.font_cx, text, 1.0, false);
        builder.set_base_direction(if state.direction == "rtl" {
            BaseDirection::Rtl
        } else {
            BaseDirection::Ltr
        });
        builder.push_default(StyleProperty::FontFamily(font_family));
        builder.push_default(StyleProperty::FontSize(parsed.size));
        builder.push_default(StyleProperty::FontWeight(FontWeight::new(parsed.weight)));
        builder.push_default(StyleProperty::FontStyle(parsed.style));
        if state.letter_spacing != 0.0 {
            builder.push_default(StyleProperty::LetterSpacing(state.letter_spacing as f32));
        }

        let mut layout = builder.build(text);
        layout.break_all_lines(None);

        let Some(line) = layout.lines().next() else {
            return Ok(());
        };

        let raw_width = line.metrics().advance;
        let scale_x = match max_width {
            Some(mw) if mw <= 0.0 => return Ok(()),
            Some(mw) if raw_width > mw as f32 && raw_width > 0.0 => (mw as f32) / raw_width,
            _ => 1.0,
        };
        let effective_width = raw_width * scale_x;

        let mut draw_x = x as f32;
        match state.align.as_str() {
            "center" => draw_x -= effective_width * 0.5,
            "right" => draw_x -= effective_width,
            "start" if state.direction == "rtl" => draw_x -= effective_width,
            "end" if state.direction != "rtl" => draw_x -= effective_width,
            _ => {}
        }

        let first_metrics = line.runs().next().map(|r| *r.font_metrics());
        let ascent = first_metrics.map_or(parsed.size * 0.8, |m| m.ascent);
        let descent = first_metrics.map_or(parsed.size * 0.2, |m| m.descent);

        let mut baseline_y = y as f32;
        match state.baseline.as_str() {
            "top" | "hanging" => baseline_y += ascent,
            "middle" => baseline_y += (ascent - descent) * 0.5,
            "bottom" | "ideographic" => baseline_y -= descent,
            _ => {}
        }
        let origin_y = baseline_y - line.metrics().baseline;

        let diagnostics = self.diagnostics;
        let requested = state.font.clone();
        let seen = &mut self.seen;
        let fallback_candidates = &mut self.fallback_candidates;
        let resolved_primaries = &mut self.resolved_primaries;
        let mut record_actual = |actual: &str| {
            if !diagnostics {
                return;
            }
            seen.insert(FontDiagnostic {
                requested: requested.clone(),
                actual: actual.to_owned(),
            });
            let Some(primary) = missing_primary.as_deref() else {
                return;
            };
            if actual.is_empty() || actual == "unknown" || actual.starts_with('.') {
                return;
            }
            let primary_key = normalize_family_key(primary);
            if primary_key == normalize_family_key(actual) {
                resolved_primaries.insert(primary_key);
                return;
            }
            let list = fallback_candidates.entry(primary.to_owned()).or_default();
            if !list.iter().any(|existing| existing == actual) {
                list.push(actual.to_owned());
            }
        };

        if (scale_x - 1.0).abs() > 1e-4 {
            surface.push_transform(&Transform::from_translate(draw_x, baseline_y));
            surface.push_transform(&Transform::from_scale(scale_x, 1.0));
            draw_parley_line(
                &mut self.engine,
                surface,
                &line,
                text,
                0.0,
                -line.metrics().baseline,
                fill,
                stroke,
                &mut record_actual,
            );
            surface.pop();
            surface.pop();
        } else {
            draw_parley_line(
                &mut self.engine,
                surface,
                &line,
                text,
                draw_x,
                origin_y,
                fill,
                stroke,
                &mut record_actual,
            );
        }

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn font_prefix_aliases_and_fractional_sizes() {
        let aliases = BTreeMap::from([("Missing Font".into(), "sans-serif".into())]);
        let parsed = parse_font(
            "italic 650 12.5px \"Missing Font\", Bold Italic Family",
            &aliases,
        )
        .unwrap();
        assert_eq!(parsed.family_css, "sans-serif, \"Bold Italic Family\"");
        assert_eq!(parsed.style, FontStyle::Italic);
        assert_eq!(parsed.weight, 650.0);
        assert!((parsed.size - 12.5).abs() < 1e-5);

        let normal = parse_font("12px Bold Italic Family", &BTreeMap::new()).unwrap();
        assert_eq!(normal.style, FontStyle::Normal);
        assert_eq!(normal.weight, 400.0);
    }

    #[test]
    fn rejects_bad_fonts() {
        for font in [
            "12pt serif",
            "12px",
            "-1px serif",
            "0px serif",
            "1..2px serif",
            "1001 12px serif",
            "small-caps 12px serif",
            "1e2px serif",
            "17000px serif",
            "12px serif,",
            "12px \0serif",
            "12px \"\"",
            "12px 'Unclosed",
        ] {
            assert!(parse_font(font, &BTreeMap::new()).is_err(), "{font:?}");
        }
    }

    #[test]
    fn collects_real_fallbacks_and_deprioritizes_emoji_and_resolved_families() {
        let aliases = BTreeMap::new();
        let mut renderer = TextRenderer {
            aliases: &aliases,
            diagnostics: true,
            seen: BTreeSet::new(),
            fallback_candidates: BTreeMap::from([
                (
                    "Missing Corporate".into(),
                    vec!["Apple Color Emoji".into(), "Helvetica Neue".into()],
                ),
                ("Arial".into(), vec!["PingFang SC".into()]),
                ("Same Name".into(), vec!["same-name".into()]),
            ]),
            resolved_primaries: BTreeSet::from([normalize_family_key("Arial")]),
            engine: FontEngine::new(),
        };
        let fallbacks = renderer.collect_font_fallbacks();
        assert_eq!(
            fallbacks,
            vec![FontDiagnostic {
                requested: "Missing Corporate".into(),
                actual: "Helvetica Neue".into(),
            }]
        );
        // Generic-only stacks and OOXML's default Noto fallback tail never count as missing named fonts.
        let generic = parse_font("12px sans-serif", &aliases).unwrap();
        assert_eq!(renderer.missing_primary_family(&generic.families), None);
        let ooxml_default = parse_font(
            "12px \"Noto Sans\", \"Noto Sans Hebrew\", Arial, sans-serif",
            &aliases,
        )
        .unwrap();
        assert_eq!(
            renderer.missing_primary_family(&ooxml_default.families),
            None
        );
        let explicit_missing = parse_font(
            "12px \"Pliflo Missing Sans\", \"Noto Sans\", \"Noto Sans Hebrew\", Arial, sans-serif",
            &aliases,
        )
        .unwrap();
        assert_eq!(
            renderer
                .missing_primary_family(&explicit_missing.families)
                .as_deref(),
            Some("Pliflo Missing Sans")
        );
    }

    #[test]
    fn maps_office_fonts_by_style_without_overriding_installed_fonts() {
        // 精准表与风格词根兜底优先级（fangsong > song、mono > sans > serif，未知品牌不改写）。
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("Adobe Fangsong Std")),
            FANGSONG
        );
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("汉仪书宋二简")),
            SONG_SC
        );
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("汉仪楷体简")),
            KAI_SC
        );
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("JetBrains Mono NL")),
            LATIN_MONO
        );
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("Custom Sans Serif")),
            LATIN_SANS
        );
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("Source Han Serif TC")),
            SONG_TC
        );
        assert_eq!(
            equivalent_font_candidates(&normalize_family_key("Pliflo Missing Brand")),
            &[] as &[&str]
        );

        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let aliases = BTreeMap::new();
            let mut renderer = TextRenderer {
                aliases: &aliases,
                diagnostics: false,
                seen: BTreeSet::new(),
                fallback_candidates: BTreeMap::new(),
                resolved_primaries: BTreeSet::new(),
                engine: FontEngine::new(),
            };
            // 本机已安装字体保持原样；缺失的跨平台别名只校验成功追加了候选，不赌具体系统字库版本。
            let installed = parse_font("12px \"Arial\", sans-serif", &aliases).unwrap();
            assert_eq!(
                renderer.resolve_family_css(&installed),
                installed.family_css
            );
            let missing_known =
                parse_font("12px \"Liberation Sans\", sans-serif", &aliases).unwrap();
            assert_ne!(
                renderer.resolve_family_css(&missing_known),
                missing_known.family_css
            );
        }
    }
}
