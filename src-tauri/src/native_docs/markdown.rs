//! 原生 Rust Markdown → Parley + Krilla 矢量 PDF 排版器。
use std::{
    fs,
    ops::Range,
    path::{Component, Path, PathBuf},
};

use anyhow::{ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use canvas_pdf_replay::{
    fonts::{draw_parley_line, FontEngine},
    krilla::{
        color::rgb,
        geom::{PathBuilder, Rect, Size, Transform},
        image::Image as KrillaImage,
        num::NormalizedF32,
        page::PageSettings,
        paint::{Fill, FillRule, LineCap, LineJoin, Stroke},
        surface::Surface,
        Document,
    },
    parley::{
        Alignment, AlignmentOptions, FontFamily, FontStyle, FontWeight, LineHeight, OverflowWrap,
        PositionedLayoutItem, StyleProperty,
    },
};
use pulldown_cmark::{Alignment as TableAlign, Event, HeadingLevel, Options, Parser, Tag, TagEnd};

use super::{
    image::decode_image_bytes, write_pdf_artifact, NativePdfResult, A4_HEIGHT_PT, A4_WIDTH_PT,
    MAX_IMAGE_BYTES,
};

const MAX_MARKDOWN_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Clone, Default)]
struct InlineStyle {
    bold: bool,
    italic: bool,
    code: bool,
    strike: bool,
    link: bool,
}

#[derive(Clone)]
struct TextSpan {
    text: String,
    style: InlineStyle,
}

enum MdBlock {
    Heading {
        level: u8,
        spans: Vec<TextSpan>,
    },
    Paragraph(Vec<TextSpan>),
    ListItem {
        depth: usize,
        marker: String,
        spans: Vec<TextSpan>,
    },
    BlockQuote(Vec<TextSpan>),
    CodeBlock(String),
    Table {
        alignments: Vec<TableAlign>,
        headers: Vec<Vec<TextSpan>>,
        rows: Vec<Vec<Vec<TextSpan>>>,
    },
    Image {
        src: String,
        alt: String,
    },
    Rule,
}

#[derive(Clone)]
struct ListState {
    ordered: bool,
    next_index: u64,
}

struct StoredLayout {
    text: String,
    layout: canvas_pdf_replay::parley::Layout<[u8; 4]>,
    code_ranges: Vec<Range<usize>>,
}

fn heading_level_num(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

fn extract_html_attr(tag: &str, attr: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let needle = format!("{attr}=");
    let start = lower.find(&needle)? + needle.len();
    let rest = tag[start..].trim_start();
    if let Some(first) = rest.chars().next() {
        if first == '"' || first == '\'' {
            let end = rest[1..].find(first)?;
            return Some(rest[1..1 + end].to_owned());
        }
    }
    let end = rest
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(rest.len());
    (!rest[..end].is_empty()).then(|| rest[..end].to_owned())
}

/// 将 CommonMark + GFM 事件流整理为有序块列表，保留行内富文本样式与图文顺序。
fn parse_markdown_blocks(source: &str) -> Vec<MdBlock> {
    let opts = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let parser = Parser::new_ext(source, opts);

    let mut blocks: Vec<MdBlock> = Vec::new();
    let mut style = InlineStyle::default();
    let mut bold_depth = 0usize;
    let mut italic_depth = 0usize;
    let mut strike_depth = 0usize;
    let mut link_depth = 0usize;
    let mut quote_depth = 0usize;
    let mut lists: Vec<ListState> = Vec::new();

    let mut in_heading: Option<u8> = None;
    let mut in_code_block = false;
    let mut code_buf = String::new();
    let mut in_image: Option<(String, String)> = None;
    let mut spans: Vec<TextSpan> = Vec::new();
    let mut pending_list_marker: Option<(usize, String)> = None;

    let mut in_table = false;
    let mut table_aligns: Vec<TableAlign> = Vec::new();
    let mut table_headers: Vec<Vec<TextSpan>> = Vec::new();
    let mut table_rows: Vec<Vec<Vec<TextSpan>>> = Vec::new();
    let mut current_row: Vec<Vec<TextSpan>> = Vec::new();
    let mut in_table_head = false;
    let mut in_table_cell = false;

    let flush_spans = |spans: &mut Vec<TextSpan>,
                       blocks: &mut Vec<MdBlock>,
                       pending_marker: &mut Option<(usize, String)>,
                       quote_depth: usize| {
        if spans.is_empty() {
            return;
        }
        let taken = std::mem::take(spans);
        if let Some((depth, marker)) = pending_marker.take() {
            blocks.push(MdBlock::ListItem {
                depth,
                marker,
                spans: taken,
            });
        } else if quote_depth > 0 {
            blocks.push(MdBlock::BlockQuote(taken));
        } else {
            blocks.push(MdBlock::Paragraph(taken));
        }
    };

    let push_text = |spans: &mut Vec<TextSpan>, text: &str, style: &InlineStyle| {
        if text.is_empty() {
            return;
        }
        spans.push(TextSpan {
            text: text.to_owned(),
            style: style.clone(),
        });
    };

    for event in parser {
        if let Some((_, alt)) = in_image.as_mut() {
            match event {
                Event::Text(t) | Event::Code(t) => alt.push_str(&t),
                Event::End(TagEnd::Image) => {
                    let (src, alt) = in_image.take().unwrap();
                    if in_table_cell {
                        push_text(&mut spans, &alt, &style);
                    } else {
                        flush_spans(
                            &mut spans,
                            &mut blocks,
                            &mut pending_list_marker,
                            quote_depth,
                        );
                        blocks.push(MdBlock::Image { src, alt });
                    }
                }
                _ => {}
            }
            continue;
        }

        match event {
            Event::Start(tag) => match tag {
                Tag::Heading { level, .. } => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    in_heading = Some(heading_level_num(level));
                }
                Tag::Paragraph => {
                    if !spans.is_empty() && pending_list_marker.is_none() {
                        flush_spans(
                            &mut spans,
                            &mut blocks,
                            &mut pending_list_marker,
                            quote_depth,
                        );
                    }
                }
                Tag::BlockQuote(_) => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    quote_depth += 1;
                }
                Tag::CodeBlock(_) => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    in_code_block = true;
                    code_buf.clear();
                }
                Tag::List(start) => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    lists.push(ListState {
                        ordered: start.is_some(),
                        next_index: start.unwrap_or(1),
                    });
                }
                Tag::Item => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    let depth = lists.len().saturating_sub(1);
                    let marker = if let Some(top) = lists.last_mut() {
                        if top.ordered {
                            let n = top.next_index;
                            top.next_index += 1;
                            format!("{n}.")
                        } else {
                            match depth {
                                0 => "•".into(),
                                1 => "◦".into(),
                                _ => "▪".into(),
                            }
                        }
                    } else {
                        "•".into()
                    };
                    pending_list_marker = Some((depth, marker));
                }
                Tag::Table(aligns) => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    in_table = true;
                    table_aligns = aligns;
                    table_headers.clear();
                    table_rows.clear();
                }
                Tag::TableHead => {
                    in_table_head = true;
                    current_row.clear();
                }
                Tag::TableRow => {
                    current_row.clear();
                }
                Tag::TableCell => {
                    in_table_cell = true;
                    spans.clear();
                }
                Tag::Emphasis => {
                    italic_depth += 1;
                    style.italic = true;
                }
                Tag::Strong => {
                    bold_depth += 1;
                    style.bold = true;
                }
                Tag::Strikethrough => {
                    strike_depth += 1;
                    style.strike = true;
                }
                Tag::Link { .. } => {
                    link_depth += 1;
                    style.link = true;
                }
                Tag::Image { dest_url, .. } => {
                    in_image = Some((dest_url.into_string(), String::new()));
                }
                _ => {}
            },
            Event::End(tag) => match tag {
                TagEnd::Heading(_) => {
                    if let Some(level) = in_heading.take() {
                        let taken = std::mem::take(&mut spans);
                        if !taken.is_empty() {
                            blocks.push(MdBlock::Heading {
                                level,
                                spans: taken,
                            });
                        }
                    }
                }
                TagEnd::Paragraph => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                }
                TagEnd::BlockQuote(_) => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    quote_depth = quote_depth.saturating_sub(1);
                }
                TagEnd::CodeBlock => {
                    in_code_block = false;
                    let text = std::mem::take(&mut code_buf);
                    blocks.push(MdBlock::CodeBlock(text));
                }
                TagEnd::Item => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                }
                TagEnd::List(_) => {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    lists.pop();
                }
                TagEnd::TableCell => {
                    in_table_cell = false;
                    current_row.push(std::mem::take(&mut spans));
                }
                TagEnd::TableHead => {
                    in_table_head = false;
                    if !current_row.is_empty() {
                        table_headers = std::mem::take(&mut current_row);
                    }
                }
                TagEnd::TableRow => {
                    if !current_row.is_empty() {
                        if in_table_head {
                            table_headers = std::mem::take(&mut current_row);
                        } else {
                            table_rows.push(std::mem::take(&mut current_row));
                        }
                    }
                }
                TagEnd::Table => {
                    in_table = false;
                    blocks.push(MdBlock::Table {
                        alignments: std::mem::take(&mut table_aligns),
                        headers: std::mem::take(&mut table_headers),
                        rows: std::mem::take(&mut table_rows),
                    });
                }
                TagEnd::Emphasis => {
                    italic_depth = italic_depth.saturating_sub(1);
                    style.italic = italic_depth > 0;
                }
                TagEnd::Strong => {
                    bold_depth = bold_depth.saturating_sub(1);
                    style.bold = bold_depth > 0;
                }
                TagEnd::Strikethrough => {
                    strike_depth = strike_depth.saturating_sub(1);
                    style.strike = strike_depth > 0;
                }
                TagEnd::Link => {
                    link_depth = link_depth.saturating_sub(1);
                    style.link = link_depth > 0;
                }
                _ => {}
            },
            Event::Text(text) => {
                if in_code_block {
                    code_buf.push_str(&text);
                } else {
                    push_text(&mut spans, &text, &style);
                }
            }
            Event::Code(code) => {
                let mut code_style = style.clone();
                code_style.code = true;
                push_text(&mut spans, &code, &code_style);
            }
            Event::SoftBreak => {
                if in_code_block {
                    code_buf.push('\n');
                } else {
                    push_text(&mut spans, " ", &style);
                }
            }
            Event::HardBreak => {
                if in_code_block {
                    code_buf.push('\n');
                } else {
                    push_text(&mut spans, "\n", &style);
                }
            }
            Event::Rule => {
                flush_spans(
                    &mut spans,
                    &mut blocks,
                    &mut pending_list_marker,
                    quote_depth,
                );
                blocks.push(MdBlock::Rule);
            }
            Event::TaskListMarker(checked) => {
                if let Some((depth, _)) = pending_list_marker.as_mut() {
                    let _ = depth;
                    let glyph = if checked { "☑" } else { "☐" };
                    pending_list_marker = pending_list_marker.map(|(d, _)| (d, glyph.to_owned()));
                }
            }
            Event::InlineHtml(html) | Event::Html(html) => {
                // 仅处理高频安全 HTML 标签（<br>、<hr>、<img>），忽略其余原始 HTML 标签。
                let trimmed = html.trim();
                let lower = trimmed.to_ascii_lowercase();
                if lower.starts_with("<br") {
                    push_text(&mut spans, "\n", &style);
                } else if lower.starts_with("<hr") && !in_table {
                    flush_spans(
                        &mut spans,
                        &mut blocks,
                        &mut pending_list_marker,
                        quote_depth,
                    );
                    blocks.push(MdBlock::Rule);
                } else if lower.starts_with("<img") {
                    if let Some(src) = extract_html_attr(trimmed, "src") {
                        let alt = extract_html_attr(trimmed, "alt").unwrap_or_default();
                        if in_table_cell {
                            push_text(&mut spans, &alt, &style);
                        } else {
                            flush_spans(
                                &mut spans,
                                &mut blocks,
                                &mut pending_list_marker,
                                quote_depth,
                            );
                            blocks.push(MdBlock::Image { src, alt });
                        }
                    }
                }
            }
            _ => {}
        }
    }
    flush_spans(
        &mut spans,
        &mut blocks,
        &mut pending_list_marker,
        quote_depth,
    );
    blocks
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_owned())
}

/// 仅允许同目录相对路径图片或内嵌 data:image/...;base64；拒绝外链与路径穿越。
fn load_markdown_image(src: &str, base_dir: &Path) -> Option<KrillaImage> {
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("//") {
        return None;
    }
    if lower.starts_with("data:image/") {
        let (header, payload) = trimmed.split_once(',')?;
        if !header.to_ascii_lowercase().contains(";base64") {
            return None;
        }
        let mime = header
            .strip_prefix("data:image/")
            .and_then(|s| s.split(';').next())
            .unwrap_or("");
        let mime_lower = mime.to_ascii_lowercase();
        let ext = match mime_lower.as_str() {
            "jpeg" => "jpg",
            other => other,
        };
        let bytes = STANDARD.decode(payload.trim()).ok()?;
        return decode_image_bytes(bytes, Some(ext)).ok();
    }

    let decoded = percent_decode(trimmed).replace('\\', "/");
    if decoded.starts_with('/') || decoded.contains(':') {
        return None;
    }
    let rel = PathBuf::from(&decoded);
    if rel.components().any(|c| {
        matches!(
            c,
            Component::ParentDir | Component::RootDir | Component::Prefix(_)
        )
    }) {
        return None;
    }
    let full = base_dir.join(&rel);
    let meta = fs::metadata(&full).ok()?;
    if !meta.is_file() || meta.len() > MAX_IMAGE_BYTES {
        return None;
    }
    let bytes = fs::read(&full).ok()?;
    let ext = full.extension().and_then(|s| s.to_str());
    decode_image_bytes(bytes, ext).ok()
}

enum DrawOp {
    FillRect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        color: [u8; 3],
    },
    StrokeRect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        color: [u8; 3],
        width: f32,
    },
    TextLine {
        layout_idx: usize,
        line_idx: usize,
        x: f32,
        y: f32,
    },
    Image {
        image: KrillaImage,
        x: f32,
        y: f32,
        w: f32,
        h: f32,
    },
}

struct PageBuilder {
    margin: f32,
    content_width: f32,
    bottom: f32,
    y: f32,
    pages: Vec<Vec<DrawOp>>,
    layouts: Vec<StoredLayout>,
}

impl PageBuilder {
    fn new(margin: f32) -> Self {
        Self {
            margin,
            content_width: A4_WIDTH_PT - margin * 2.0,
            bottom: A4_HEIGHT_PT - margin,
            y: margin,
            pages: vec![Vec::new()],
            layouts: Vec::new(),
        }
    }

    fn next_page(&mut self) {
        self.pages.push(Vec::new());
        self.y = self.margin;
    }

    fn ensure_space(&mut self, height: f32) {
        if self.y + height > self.bottom && self.y > self.margin {
            self.next_page();
        }
    }

    fn push_op(&mut self, op: DrawOp) {
        self.pages.last_mut().unwrap().push(op);
    }

    fn store_layout(&mut self, stored: StoredLayout) -> usize {
        let idx = self.layouts.len();
        self.layouts.push(stored);
        idx
    }
}

fn fill_rect(surface: &mut Surface<'_>, x: f32, y: f32, w: f32, h: f32, color: [u8; 3]) {
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let Some(rect) = Rect::from_xywh(x, y, w, h) else {
        return;
    };
    let mut pb = PathBuilder::new();
    pb.push_rect(rect);
    if let Some(path) = pb.finish() {
        surface.set_fill(Some(Fill {
            paint: rgb::Color::new(color[0], color[1], color[2]).into(),
            opacity: NormalizedF32::ONE,
            rule: FillRule::NonZero,
        }));
        surface.set_stroke(None);
        surface.draw_path(&path);
    }
}

fn stroke_rect(
    surface: &mut Surface<'_>,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    color: [u8; 3],
    width: f32,
) {
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let Some(rect) = Rect::from_xywh(x, y, w, h) else {
        return;
    };
    let mut pb = PathBuilder::new();
    pb.push_rect(rect);
    if let Some(path) = pb.finish() {
        surface.set_fill(None);
        surface.set_stroke(Some(Stroke {
            paint: rgb::Color::new(color[0], color[1], color[2]).into(),
            width,
            miter_limit: 4.0,
            line_cap: LineCap::Butt,
            line_join: LineJoin::Miter,
            opacity: NormalizedF32::ONE,
            dash: None,
        }));
        surface.draw_path(&path);
    }
}

/// 绘制圆角胶囊底色（用于行内代码 `code` 片段）。
fn draw_rounded_pill(
    surface: &mut Surface<'_>,
    [x, y, w, h]: [f32; 4],
    radius: f32,
    fill_color: [u8; 3],
    border_color: [u8; 3],
) {
    if w <= 0.0 || h <= 0.0 {
        return;
    }
    let r = radius.min(w * 0.5).min(h * 0.5);
    const K: f32 = 0.552_284_8;
    let c = r * K;
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.cubic_to(x + w - r + c, y, x + w, y + r - c, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.cubic_to(x + w, y + h - r + c, x + w - r + c, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.cubic_to(x + r - c, y + h, x, y + h - r + c, x, y + h - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - c, x + r - c, y, x + r, y);
    pb.close();
    if let Some(path) = pb.finish() {
        surface.set_fill(Some(Fill {
            paint: rgb::Color::new(fill_color[0], fill_color[1], fill_color[2]).into(),
            opacity: NormalizedF32::ONE,
            rule: FillRule::NonZero,
        }));
        surface.set_stroke(Some(Stroke {
            paint: rgb::Color::new(border_color[0], border_color[1], border_color[2]).into(),
            width: 0.45,
            miter_limit: 4.0,
            line_cap: LineCap::Butt,
            line_join: LineJoin::Miter,
            opacity: NormalizedF32::ONE,
            dash: None,
        }));
        surface.draw_path(&path);
    }
}

/// 在绘制文字前为该行内所有命中的行内代码区间绘制浅底圆角胶囊。
fn draw_inline_code_pills(
    surface: &mut Surface<'_>,
    line: &canvas_pdf_replay::parley::Line<'_, [u8; 4]>,
    code_ranges: &[Range<usize>],
    origin_x: f32,
    origin_y: f32,
) {
    if code_ranges.is_empty() {
        return;
    }
    let mut active: Option<(f32, f32, f32, f32)> = None;
    let flush = |surface: &mut Surface<'_>, box_opt: &mut Option<(f32, f32, f32, f32)>| {
        if let Some((min_x, max_x, top, bottom)) = box_opt.take() {
            draw_rounded_pill(
                surface,
                [
                    min_x - 2.0,
                    top - 0.8,
                    (max_x - min_x) + 4.0,
                    (bottom - top) + 1.6,
                ],
                2.2,
                [238, 242, 248],
                [218, 226, 238],
            );
        }
    };

    for item in line.items() {
        let PositionedLayoutItem::GlyphRun(glyph_run) = item else {
            flush(surface, &mut active);
            continue;
        };
        let run = glyph_run.run();
        let text_range = run.text_range();
        let is_code = code_ranges
            .iter()
            .any(|cr| text_range.start < cr.end && text_range.end > cr.start);
        if !is_code {
            flush(surface, &mut active);
            continue;
        }
        let metrics = run.font_metrics();
        let x0 = origin_x + glyph_run.offset();
        let x1 = x0 + glyph_run.advance();
        let baseline = origin_y + glyph_run.baseline();
        let top = baseline - metrics.ascent;
        let bottom = baseline + metrics.descent;
        match &mut active {
            Some((_, max_x, t, b)) if (x0 - *max_x).abs() < 4.5 => {
                *max_x = max_x.max(x1);
                *t = t.min(top);
                *b = b.max(bottom);
            }
            _ => {
                flush(surface, &mut active);
                active = Some((x0, x1, top, bottom));
            }
        }
    }
    flush(surface, &mut active);
}

#[allow(clippy::too_many_arguments)]
fn build_rich_layout(
    engine: &mut FontEngine,
    spans: &[TextSpan],
    base_size: f32,
    base_weight: f32,
    base_color: [u8; 4],
    line_height_ratio: f32,
    max_width: f32,
    align: Alignment,
) -> StoredLayout {
    let mut full_text = String::new();
    let mut ranges: Vec<(Range<usize>, &InlineStyle)> = Vec::with_capacity(spans.len());
    let mut code_ranges: Vec<Range<usize>> = Vec::new();
    for span in spans {
        let start = full_text.len();
        full_text.push_str(&span.text);
        let end = full_text.len();
        if end > start {
            if span.style.code {
                code_ranges.push(start..end);
            }
            ranges.push((start..end, &span.style));
        }
    }

    let mut builder = engine
        .layout_cx
        .ranged_builder(&mut engine.font_cx, &full_text, 1.0, false);
    builder.push_default(StyleProperty::FontFamily(FontFamily::from("sans-serif")));
    builder.push_default(StyleProperty::FontSize(base_size));
    builder.push_default(StyleProperty::FontWeight(FontWeight::new(base_weight)));
    builder.push_default(StyleProperty::LineHeight(LineHeight::FontSizeRelative(
        line_height_ratio,
    )));
    // 防止超长无空格 URL 或连续标识撑破页边距和表格列宽。
    builder.push_default(StyleProperty::OverflowWrap(OverflowWrap::Anywhere));
    builder.push_default(StyleProperty::Brush(base_color));

    for (range, st) in ranges {
        if st.bold {
            builder.push(StyleProperty::FontWeight(FontWeight::BOLD), range.clone());
        }
        if st.italic {
            builder.push(StyleProperty::FontStyle(FontStyle::Italic), range.clone());
        }
        if st.code {
            builder.push(
                StyleProperty::FontFamily(FontFamily::from("monospace")),
                range.clone(),
            );
            builder.push(StyleProperty::FontSize(base_size * 0.88), range.clone());
            builder.push(StyleProperty::Brush([23, 92, 211, 255]), range.clone());
        } else if st.link {
            builder.push(StyleProperty::Brush([23, 92, 211, 255]), range.clone());
            builder.push(StyleProperty::Underline(true), range.clone());
            builder.push(
                StyleProperty::UnderlineBrush(Some([23, 92, 211, 255])),
                range.clone(),
            );
        }
        if st.strike {
            builder.push(StyleProperty::Strikethrough(true), range.clone());
        }
    }

    let mut layout = builder.build(&full_text);
    layout.break_all_lines(Some(max_width.max(24.0)));
    layout.set_alignment(align, AlignmentOptions::default());
    StoredLayout {
        text: full_text,
        layout,
        code_ranges,
    }
}

fn plain_text_of(spans: &[TextSpan]) -> String {
    let mut s = String::new();
    for sp in spans {
        s.push_str(&sp.text);
    }
    s
}

fn draw_page_footer(
    engine: &mut FontEngine,
    surface: &mut Surface<'_>,
    page_num: usize,
    total_pages: usize,
    margin: f32,
) {
    let label = format!("{page_num} / {total_pages}");
    let mut builder = engine
        .layout_cx
        .ranged_builder(&mut engine.font_cx, &label, 1.0, false);
    builder.push_default(StyleProperty::FontFamily(FontFamily::from("sans-serif")));
    builder.push_default(StyleProperty::FontSize(8.5));
    builder.push_default(StyleProperty::Brush([138, 146, 158, 255]));
    let mut layout = builder.build(&label);
    layout.break_all_lines(Some(A4_WIDTH_PT - margin * 2.0));
    layout.set_alignment(Alignment::Center, AlignmentOptions::default());
    if let Some(line) = layout.get(0) {
        let footer_offset = (margin * 0.58).clamp(18.0, 28.0);
        let y = A4_HEIGHT_PT - footer_offset - line.metrics().block_min_coord;
        draw_parley_line(
            engine,
            surface,
            &line,
            &label,
            margin,
            y,
            None,
            None,
            |_| {},
        );
    }
}

struct MdMetrics {
    margin: f32,
    body_size: f32,
    body_lh: f32,
    list_lh: f32,
    code_size: f32,
    code_lh: f32,
    table_size: f32,
    table_lh: f32,
    cell_pad_x: f32,
    cell_pad_y: f32,
    para_gap: f32,
    list_gap: f32,
    heading_scale: f32,
}

impl MdMetrics {
    fn for_density(compact: bool) -> Self {
        if compact {
            Self {
                margin: 34.0,
                body_size: 9.0,
                body_lh: 1.38,
                list_lh: 1.35,
                code_size: 8.0,
                code_lh: 11.4,
                table_size: 8.5,
                table_lh: 1.3,
                cell_pad_x: 5.0,
                cell_pad_y: 3.5,
                para_gap: 4.5,
                list_gap: 2.0,
                heading_scale: 0.86,
            }
        } else {
            Self {
                margin: 48.0,
                body_size: 10.5,
                body_lh: 1.55,
                list_lh: 1.5,
                code_size: 9.0,
                code_lh: 13.5,
                table_size: 9.5,
                table_lh: 1.4,
                cell_pad_x: 6.0,
                cell_pad_y: 5.0,
                para_gap: 7.0,
                list_gap: 3.0,
                heading_scale: 1.0,
            }
        }
    }
}

pub(crate) fn render_markdown_to_session(
    source_path: &Path,
    compact: bool,
    session_dir: &Path,
) -> Result<NativePdfResult> {
    let meta = fs::metadata(source_path)
        .with_context(|| format!("Cannot read {}", source_path.display()))?;
    ensure!(meta.is_file(), "Not a file: {}", source_path.display());
    ensure!(
        meta.len() <= MAX_MARKDOWN_BYTES,
        "Markdown file exceeds 16 MiB limit"
    );
    let raw_bytes =
        fs::read(source_path).with_context(|| format!("Cannot read {}", source_path.display()))?;
    let source = String::from_utf8_lossy(&raw_bytes);
    let base_dir = source_path.parent().unwrap_or_else(|| Path::new("."));
    let blocks = parse_markdown_blocks(&source);

    let dm = MdMetrics::for_density(compact);
    let mut engine = FontEngine::new();
    let mut pb = PageBuilder::new(dm.margin);
    let left = pb.margin;
    let width = pb.content_width;

    for block in blocks {
        match block {
            MdBlock::Heading { level, spans } => {
                let (base_size, base_before, base_after) = match level {
                    1 => (20.0, 10.0, 8.0),
                    2 => (16.5, 10.0, 6.0),
                    3 => (14.0, 8.0, 5.0),
                    4 => (12.0, 6.0, 4.0),
                    5 => (11.0, 5.0, 4.0),
                    _ => (10.5, 5.0, 4.0),
                };
                let size = base_size * dm.heading_scale;
                let before = base_before * dm.heading_scale;
                let after = base_after * dm.heading_scale;
                if pb.y > pb.margin {
                    pb.y += before;
                }
                let built = build_rich_layout(
                    &mut engine,
                    &spans,
                    size,
                    650.0,
                    [20, 22, 26, 255],
                    1.3,
                    width,
                    Alignment::Start,
                );
                let line_metrics: Vec<(f32, f32)> = built
                    .layout
                    .lines()
                    .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                    .collect();
                let keep_height = (built.layout.height() + 28.0).min(pb.bottom - pb.margin);
                let layout_idx = pb.store_layout(built);
                pb.ensure_space(keep_height);
                for (line_idx, (lh, min_y)) in line_metrics.into_iter().enumerate() {
                    pb.ensure_space(lh);
                    let y = pb.y - min_y;
                    pb.push_op(DrawOp::TextLine {
                        layout_idx,
                        line_idx,
                        x: left,
                        y,
                    });
                    pb.y += lh;
                }
                if level <= 2 {
                    pb.y += 3.0;
                    let y = pb.y;
                    pb.push_op(DrawOp::FillRect {
                        x: left,
                        y,
                        w: width,
                        h: 0.75,
                        color: [218, 222, 228],
                    });
                    pb.y += 4.0;
                }
                pb.y += after;
            }
            MdBlock::Paragraph(spans) => {
                let built = build_rich_layout(
                    &mut engine,
                    &spans,
                    dm.body_size,
                    400.0,
                    [28, 31, 36, 255],
                    dm.body_lh,
                    width,
                    Alignment::Start,
                );
                let line_metrics: Vec<(f32, f32)> = built
                    .layout
                    .lines()
                    .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                    .collect();
                let layout_idx = pb.store_layout(built);
                for (line_idx, (lh, min_y)) in line_metrics.into_iter().enumerate() {
                    pb.ensure_space(lh);
                    let y = pb.y - min_y;
                    pb.push_op(DrawOp::TextLine {
                        layout_idx,
                        line_idx,
                        x: left,
                        y,
                    });
                    pb.y += lh;
                }
                pb.y += dm.para_gap;
            }
            MdBlock::ListItem {
                depth,
                marker,
                spans,
            } => {
                let indent = (depth as f32) * 16.0;
                let marker_x = left + indent + 4.0;
                let text_x = left + indent + 20.0;
                let item_width = (width - indent - 20.0).max(80.0);

                let marker_spans = [TextSpan {
                    text: marker,
                    style: InlineStyle::default(),
                }];
                let marker_built = build_rich_layout(
                    &mut engine,
                    &marker_spans,
                    dm.body_size,
                    500.0,
                    [84, 90, 102, 255],
                    dm.list_lh,
                    18.0,
                    Alignment::Start,
                );
                let marker_min_y = marker_built
                    .layout
                    .lines()
                    .next()
                    .map(|l| l.metrics().block_min_coord);
                let marker_idx = pb.store_layout(marker_built);

                let built = build_rich_layout(
                    &mut engine,
                    &spans,
                    dm.body_size,
                    400.0,
                    [28, 31, 36, 255],
                    dm.list_lh,
                    item_width,
                    Alignment::Start,
                );
                let line_metrics: Vec<(f32, f32)> = built
                    .layout
                    .lines()
                    .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                    .collect();
                let layout_idx = pb.store_layout(built);

                for (line_idx, (lh, min_y)) in line_metrics.into_iter().enumerate() {
                    pb.ensure_space(lh);
                    if line_idx == 0 {
                        if let Some(m_min_y) = marker_min_y {
                            let my = pb.y - m_min_y;
                            pb.push_op(DrawOp::TextLine {
                                layout_idx: marker_idx,
                                line_idx: 0,
                                x: marker_x,
                                y: my,
                            });
                        }
                    }
                    let y = pb.y - min_y;
                    pb.push_op(DrawOp::TextLine {
                        layout_idx,
                        line_idx,
                        x: text_x,
                        y,
                    });
                    pb.y += lh;
                }
                pb.y += dm.list_gap;
            }
            MdBlock::BlockQuote(spans) => {
                let built = build_rich_layout(
                    &mut engine,
                    &spans,
                    dm.body_size,
                    400.0,
                    [84, 90, 102, 255],
                    dm.list_lh,
                    width - 18.0,
                    Alignment::Start,
                );
                let line_metrics: Vec<(f32, f32)> = built
                    .layout
                    .lines()
                    .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                    .collect();
                let layout_idx = pb.store_layout(built);
                for (line_idx, (lh, min_y)) in line_metrics.into_iter().enumerate() {
                    pb.ensure_space(lh);
                    let bar_y = pb.y;
                    pb.push_op(DrawOp::FillRect {
                        x: left,
                        y: bar_y,
                        w: 2.5,
                        h: lh,
                        color: [186, 194, 206],
                    });
                    pb.push_op(DrawOp::TextLine {
                        layout_idx,
                        line_idx,
                        x: left + 12.0,
                        y: bar_y - min_y,
                    });
                    pb.y += lh;
                }
                pb.y += dm.para_gap;
            }
            MdBlock::CodeBlock(raw) => {
                let code_text = raw.trim_end_matches('\n');
                let code_lines: Vec<&str> = if code_text.is_empty() {
                    vec![""]
                } else {
                    code_text.split('\n').collect()
                };
                let pad_x = 10.0;
                let pad_y = if compact { 4.5 } else { 6.0 };
                let inner_w = width - pad_x * 2.0;

                let mut flat: Vec<(usize, usize, f32, f32)> = Vec::new();
                for raw_line in code_lines {
                    let line_str = if raw_line.is_empty() { " " } else { raw_line };
                    let mut builder =
                        engine
                            .layout_cx
                            .ranged_builder(&mut engine.font_cx, line_str, 1.0, false);
                    builder.push_default(StyleProperty::FontFamily(FontFamily::from("monospace")));
                    builder.push_default(StyleProperty::FontSize(dm.code_size));
                    builder
                        .push_default(StyleProperty::LineHeight(LineHeight::Absolute(dm.code_lh)));
                    builder.push_default(StyleProperty::OverflowWrap(OverflowWrap::Anywhere));
                    builder.push_default(StyleProperty::Brush([32, 36, 42, 255]));
                    let mut layout = builder.build(line_str);
                    layout.break_all_lines(Some(inner_w));
                    let metrics: Vec<(f32, f32)> = layout
                        .lines()
                        .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                        .collect();
                    let layout_idx = pb.store_layout(StoredLayout {
                        text: line_str.to_owned(),
                        layout,
                        code_ranges: Vec::new(),
                    });
                    for (li, (lh, min_y)) in metrics.into_iter().enumerate() {
                        flat.push((layout_idx, li, lh, min_y));
                    }
                }

                let mut cursor = 0usize;
                while cursor < flat.len() {
                    pb.ensure_space(pad_y * 2.0 + flat[cursor].2);
                    let start = cursor;
                    let mut chunk_h = pad_y * 2.0;
                    while cursor < flat.len() {
                        let next_h = chunk_h + flat[cursor].2;
                        if cursor > start && pb.y + next_h > pb.bottom {
                            break;
                        }
                        chunk_h = next_h;
                        cursor += 1;
                    }
                    let box_y = pb.y;
                    pb.push_op(DrawOp::FillRect {
                        x: left,
                        y: box_y,
                        w: width,
                        h: chunk_h,
                        color: [245, 246, 248],
                    });
                    pb.push_op(DrawOp::StrokeRect {
                        x: left,
                        y: box_y,
                        w: width,
                        h: chunk_h,
                        color: [224, 228, 234],
                        width: 0.6,
                    });
                    let mut cur_y = box_y + pad_y;
                    for &(layout_idx, line_idx, lh, min_y) in &flat[start..cursor] {
                        pb.push_op(DrawOp::TextLine {
                            layout_idx,
                            line_idx,
                            x: left + pad_x,
                            y: cur_y - min_y,
                        });
                        cur_y += lh;
                    }
                    pb.y += chunk_h + 4.0;
                    if cursor < flat.len() {
                        pb.next_page();
                    }
                }
                pb.y += 4.0;
            }
            MdBlock::Table {
                alignments,
                headers,
                rows,
            } => {
                let col_count = headers
                    .len()
                    .max(rows.iter().map(Vec::len).max().unwrap_or(0))
                    .max(1);
                let mut weights = vec![4.0_f32; col_count];
                for row in std::iter::once(&headers).chain(rows.iter()) {
                    for (ci, cell) in row.iter().enumerate().take(col_count) {
                        let chars = plain_text_of(cell).chars().count().clamp(4, 36) as f32;
                        weights[ci] = weights[ci].max(chars);
                    }
                }
                let total_w: f32 = weights.iter().sum();
                let col_widths: Vec<f32> = weights.iter().map(|w| (w / total_w) * width).collect();
                let cell_pad_x = dm.cell_pad_x;
                let cell_pad_y = dm.cell_pad_y;

                type RowCellLayout = (usize, Vec<(f32, f32)>);
                let layout_row = |pb: &mut PageBuilder,
                                  engine: &mut FontEngine,
                                  cells: &[Vec<TextSpan>],
                                  is_header: bool|
                 -> (Vec<RowCellLayout>, f32) {
                    let mut built = Vec::with_capacity(col_count);
                    let mut max_h = 12.0_f32;
                    for (ci, &col_w) in col_widths.iter().enumerate() {
                        let cell_spans = cells.get(ci).map(Vec::as_slice).unwrap_or(&[]);
                        let align = match alignments.get(ci).copied().unwrap_or(TableAlign::None) {
                            TableAlign::Center => Alignment::Center,
                            TableAlign::Right => Alignment::End,
                            _ => Alignment::Start,
                        };
                        let pair = build_rich_layout(
                            engine,
                            cell_spans,
                            dm.table_size,
                            if is_header { 650.0 } else { 400.0 },
                            [24, 27, 32, 255],
                            dm.table_lh,
                            (col_w - cell_pad_x * 2.0).max(16.0),
                            align,
                        );
                        max_h = max_h.max(pair.layout.height());
                        let lines: Vec<(f32, f32)> = pair
                            .layout
                            .lines()
                            .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                            .collect();
                        let idx = pb.store_layout(pair);
                        built.push((idx, lines));
                    }
                    (built, max_h + cell_pad_y * 2.0)
                };

                let emit_row_slice = |pb: &mut PageBuilder,
                                      row_cells: &[RowCellLayout],
                                      ranges: &[Range<usize>],
                                      row_h: f32,
                                      is_header: bool| {
                    let y = pb.y;
                    let mut x = left;
                    for (ci, (layout_idx, lines)) in row_cells.iter().enumerate() {
                        let cw = col_widths[ci];
                        if is_header {
                            pb.push_op(DrawOp::FillRect {
                                x,
                                y,
                                w: cw,
                                h: row_h,
                                color: [242, 244, 247],
                            });
                        }
                        pb.push_op(DrawOp::StrokeRect {
                            x,
                            y,
                            w: cw,
                            h: row_h,
                            color: [214, 219, 226],
                            width: 0.5,
                        });
                        let mut cy = y + cell_pad_y;
                        for line_idx in ranges[ci].clone() {
                            let (lh, min_y) = lines[line_idx];
                            pb.push_op(DrawOp::TextLine {
                                layout_idx: *layout_idx,
                                line_idx,
                                x: x + cell_pad_x,
                                y: cy - min_y,
                            });
                            cy += lh;
                        }
                        x += cw;
                    }
                    pb.y += row_h;
                };

                let full_ranges = |row_cells: &[RowCellLayout]| -> Vec<Range<usize>> {
                    row_cells.iter().map(|(_, lines)| 0..lines.len()).collect()
                };

                let header_row = if headers.is_empty() {
                    None
                } else {
                    Some(layout_row(&mut pb, &mut engine, &headers, true))
                };

                if let Some((ref hb, hh)) = header_row {
                    pb.ensure_space(hh + 24.0);
                    let hr = full_ranges(hb);
                    emit_row_slice(&mut pb, hb, &hr, hh, true);
                }

                let max_page_body = pb.bottom - pb.margin;
                for row in &rows {
                    let (rb, rh) = layout_row(&mut pb, &mut engine, row, false);
                    let header_h = header_row.as_ref().map(|(_, h)| *h).unwrap_or(0.0);
                    if rh <= (max_page_body - header_h).max(32.0) {
                        if pb.y + rh > pb.bottom && pb.y > pb.margin {
                            pb.next_page();
                            if let Some((ref hb, hh)) = header_row {
                                let hr = full_ranges(hb);
                                emit_row_slice(&mut pb, hb, &hr, hh, true);
                            }
                        }
                        let rr = full_ranges(&rb);
                        emit_row_slice(&mut pb, &rb, &rr, rh, false);
                    } else {
                        // 超高表格行按行切片跨页，避免单个长单元格溢出页底，并在续页重复表头。
                        let mut cursors = vec![0usize; col_count];
                        loop {
                            let has_more = rb
                                .iter()
                                .enumerate()
                                .any(|(ci, (_, lines))| cursors[ci] < lines.len());
                            if !has_more {
                                break;
                            }
                            let min_next_h = rb
                                .iter()
                                .enumerate()
                                .filter_map(|(ci, (_, lines))| {
                                    lines.get(cursors[ci]).map(|(lh, _)| *lh)
                                })
                                .fold(14.0_f32, f32::max)
                                + cell_pad_y * 2.0;
                            if pb.y + min_next_h > pb.bottom && pb.y > pb.margin {
                                pb.next_page();
                                if let Some((ref hb, hh)) = header_row {
                                    let hr = full_ranges(hb);
                                    emit_row_slice(&mut pb, hb, &hr, hh, true);
                                }
                            }
                            let avail_text_h = (pb.bottom - pb.y - cell_pad_y * 2.0).max(14.0);
                            let mut slice_ranges = Vec::with_capacity(col_count);
                            let mut max_slice_h = 14.0_f32;
                            for (ci, (_, lines)) in rb.iter().enumerate() {
                                let start = cursors[ci];
                                let mut end = start;
                                let mut h = 0.0_f32;
                                while end < lines.len() {
                                    let lh = lines[end].0;
                                    if end > start && h + lh > avail_text_h {
                                        break;
                                    }
                                    h += lh;
                                    end += 1;
                                }
                                cursors[ci] = end;
                                max_slice_h = max_slice_h.max(h);
                                slice_ranges.push(start..end);
                            }
                            emit_row_slice(
                                &mut pb,
                                &rb,
                                &slice_ranges,
                                max_slice_h + cell_pad_y * 2.0,
                                false,
                            );
                        }
                    }
                }
                pb.y += 8.0;
            }
            MdBlock::Image { src, alt } => {
                if let Some(image) = load_markdown_image(&src, base_dir) {
                    let (iw, ih) = image.size();
                    let max_h = (pb.bottom - pb.margin).min(520.0);
                    let scale = (width / (iw as f32))
                        .min(max_h / (ih as f32))
                        .min(72.0 / 96.0);
                    let draw_w = (iw as f32) * scale;
                    let draw_h = (ih as f32) * scale;
                    pb.ensure_space(draw_h + 8.0);
                    let y = pb.y;
                    pb.push_op(DrawOp::Image {
                        image,
                        x: left,
                        y,
                        w: draw_w,
                        h: draw_h,
                    });
                    pb.y += draw_h + 10.0;
                } else if !alt.is_empty() {
                    let alt_spans = [TextSpan {
                        text: alt,
                        style: InlineStyle {
                            italic: true,
                            ..Default::default()
                        },
                    }];
                    let built = build_rich_layout(
                        &mut engine,
                        &alt_spans,
                        10.0,
                        400.0,
                        [110, 118, 129, 255],
                        1.4,
                        width,
                        Alignment::Start,
                    );
                    let line_metrics: Vec<(f32, f32)> = built
                        .layout
                        .lines()
                        .map(|l| (l.metrics().line_height, l.metrics().block_min_coord))
                        .collect();
                    let layout_idx = pb.store_layout(built);
                    for (line_idx, (lh, min_y)) in line_metrics.into_iter().enumerate() {
                        pb.ensure_space(lh);
                        let y = pb.y - min_y;
                        pb.push_op(DrawOp::TextLine {
                            layout_idx,
                            line_idx,
                            x: left,
                            y,
                        });
                        pb.y += lh;
                    }
                    pb.y += 6.0;
                }
            }
            MdBlock::Rule => {
                pb.ensure_space(14.0);
                pb.y += 5.0;
                let y = pb.y;
                pb.push_op(DrawOp::FillRect {
                    x: left,
                    y,
                    w: width,
                    h: 0.8,
                    color: [212, 216, 222],
                });
                pb.y += 9.0;
            }
        }
    }

    let mut doc = Document::new();
    let page_count = pb.pages.len();
    for (page_idx, ops) in pb.pages.into_iter().enumerate() {
        let mut page =
            doc.start_page_with(PageSettings::from_wh(A4_WIDTH_PT, A4_HEIGHT_PT).unwrap());
        let mut surface = page.surface();
        for op in ops {
            match op {
                DrawOp::FillRect { x, y, w, h, color } => {
                    fill_rect(&mut surface, x, y, w, h, color)
                }
                DrawOp::StrokeRect {
                    x,
                    y,
                    w,
                    h,
                    color,
                    width,
                } => stroke_rect(&mut surface, x, y, w, h, color, width),
                DrawOp::TextLine {
                    layout_idx,
                    line_idx,
                    x,
                    y,
                } => {
                    let stored = &pb.layouts[layout_idx];
                    if let Some(line) = stored.layout.get(line_idx) {
                        draw_inline_code_pills(&mut surface, &line, &stored.code_ranges, x, y);
                        draw_parley_line(
                            &mut engine,
                            &mut surface,
                            &line,
                            &stored.text,
                            x,
                            y,
                            None,
                            None,
                            |_| {},
                        );
                    }
                }
                DrawOp::Image { image, x, y, w, h } => {
                    if let Some(size) = Size::from_wh(w, h) {
                        surface.push_transform(&Transform::from_translate(x, y));
                        surface.draw_image(image, size);
                        surface.pop();
                    }
                }
            }
        }
        if page_count > 1 {
            draw_page_footer(
                &mut engine,
                &mut surface,
                page_idx + 1,
                page_count,
                dm.margin,
            );
        }
        surface.finish();
        page.finish();
    }

    let pdf_bytes = doc
        .finish()
        .map_err(|e| anyhow::anyhow!("PDF serialization failed: {e:?}"))?;
    let print_path = write_pdf_artifact(session_dir, &pdf_bytes)?;
    Ok(NativePdfResult {
        print_path,
        pages: page_count,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_docs::image::tests::RED_2X2_PNG;
    use tempfile::tempdir;

    #[test]
    fn native_markdown_pdf_preserves_rich_text_tables_images_and_security() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("pic.png"), RED_2X2_PNG).unwrap();
        let md_path = dir.path().join("doc.md");
        let mut long_code = String::new();
        for i in 1..=80 {
            long_code.push_str(&format!("let line_{i} = \"value\";\n"));
        }
        let long_url = "https://example.com/very/long/unspaced/path/segment/alpha/beta/gamma/delta/epsilon/zeta/eta/theta/iota/kappa";
        let md = format!(
            "# 中文标题 Heading\n\n\
             普通段落包含 **粗体**、*斜体*、`inline_code`、~~删除线~~ 与 [{long_url}]({long_url})。\n\n\
             - 第一项\n  - 嵌套子项\n- [x] 已完成任务\n\n\
             > 引用内容中文 English\n\n\
             ![本地图片](pic.png)\n\n\
             ![禁止越权](../secret.png)\n\n\
             | 项目 | 数值 |\n| --- | ---: |\n| 表格测试 | 123 |\n\n\
             ```rust\n{long_code}```\n"
        );
        fs::write(&md_path, md).unwrap();
        let out_dir = dir.path().join("out-md");
        fs::create_dir(&out_dir).unwrap();
        let res = render_markdown_to_session(&md_path, false, &out_dir).unwrap();
        assert!(
            res.pages >= 2,
            "expected multi-page markdown, got {}",
            res.pages
        );
        let out_compact = dir.path().join("out-md-compact");
        fs::create_dir(&out_compact).unwrap();
        let compact_res = render_markdown_to_session(&md_path, true, &out_compact).unwrap();
        assert!(
            compact_res.pages <= res.pages,
            "expected compact ({}) <= normal ({})",
            compact_res.pages,
            res.pages
        );
        let pdf = lopdf::Document::load(&res.print_path).unwrap();
        assert_eq!(pdf.get_pages().len(), res.pages);
        let page1 = pdf.extract_text(&[1]).unwrap();
        assert!(page1.contains("中文标题"), "extracted: {page1:?}");
        assert!(page1.contains("inline_code"), "extracted: {page1:?}");
        assert!(page1.contains("表格测试"), "extracted: {page1:?}");
        assert!(
            page1.contains(&format!("1 / {}", res.pages)),
            "expected footer page number in page 1: {page1:?}"
        );
    }

    #[test]
    fn native_markdown_splits_oversized_table_rows_across_pages() {
        let dir = tempdir().unwrap();
        let md_path = dir.path().join("tall-cell.md");
        // Windows Segoe UI 字宽略窄于 macOS PingFang SC，使用足够多词元确保跨平台稳定溢出到第 2 页。
        let cell_tokens: Vec<String> = (0..700).map(|i| format!("CELL{i:04}")).collect();
        let md = format!(
            "| Long cell | End |\n| --- | --- |\n| {} | TABLE-END |\n",
            cell_tokens.join(" ")
        );
        fs::write(&md_path, md).unwrap();
        let out_dir = dir.path().join("out-tall");
        fs::create_dir(&out_dir).unwrap();
        let res = render_markdown_to_session(&md_path, false, &out_dir).unwrap();
        assert!(
            res.pages >= 2,
            "expected tall cell to split across pages, got {}",
            res.pages
        );
        let pdf = lopdf::Document::load(&res.print_path).unwrap();
        let page_nums: Vec<u32> = (1..=res.pages as u32).collect();
        let all_text = pdf.extract_text(&page_nums).unwrap();
        assert!(all_text.contains("CELL0000"));
        assert!(all_text.contains("CELL0699"));
        assert!(all_text.contains("TABLE-END"));
        let page2 = pdf.extract_text(&[2]).unwrap();
        assert!(
            page2.contains("Long cell"),
            "expected repeated table header on page 2: {page2:?}"
        );
    }
}
