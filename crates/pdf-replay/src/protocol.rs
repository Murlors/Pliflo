//! Recording v1 的严格解码与校验；在调用底层 PDF 渲染器前拦截所有非法数值与不支持原语。
use anyhow::{bail, ensure, Context, Result};
use krilla::blend::BlendMode;
use serde::{Deserialize, Deserializer};
use serde_json::Value;

/// 限制进入 PDF 渲染器的几何数值，防止极端有限数值导致坐标或矩阵溢出。
pub const MAX_NUMBER: f64 = 1_000_000.0;

pub(crate) fn bounded(value: f64, name: &str) -> Result<()> {
    ensure!(
        value.is_finite() && value.abs() <= MAX_NUMBER,
        "{name} must be finite and within +/-{MAX_NUMBER}"
    );
    Ok(())
}

pub(crate) fn positive(value: f64, name: &str) -> Result<()> {
    bounded(value, name)?;
    ensure!(value > 0.0, "{name} must be positive");
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: f32,
}

/// 解析 Canvas 2D 常见 CSS 颜色字符串：`#RGB`、`#RGBA`、`#RRGGBB`、`#RRGGBBAA`、`rgb()`、`rgba()`、`transparent`。
pub fn parse_css_color(value: &str) -> Result<Rgba> {
    let s = value.trim();
    if s.eq_ignore_ascii_case("transparent") {
        return Ok(Rgba {
            r: 0,
            g: 0,
            b: 0,
            a: 0.0,
        });
    }
    if let Some(hex) = s.strip_prefix('#') {
        ensure!(
            hex.bytes().all(|b| b.is_ascii_hexdigit()),
            "Invalid hex color: {value}"
        );
        let expand = |d: u8| -> u8 { d * 17 };
        let hex_digit = |b: u8| -> u8 {
            match b {
                b'0'..=b'9' => b - b'0',
                b'a'..=b'f' => b - b'a' + 10,
                b'A'..=b'F' => b - b'A' + 10,
                _ => 0,
            }
        };
        let bytes = hex.as_bytes();
        return match bytes.len() {
            3 => Ok(Rgba {
                r: expand(hex_digit(bytes[0])),
                g: expand(hex_digit(bytes[1])),
                b: expand(hex_digit(bytes[2])),
                a: 1.0,
            }),
            4 => Ok(Rgba {
                r: expand(hex_digit(bytes[0])),
                g: expand(hex_digit(bytes[1])),
                b: expand(hex_digit(bytes[2])),
                a: f32::from(expand(hex_digit(bytes[3]))) / 255.0,
            }),
            6 => Ok(Rgba {
                r: u8::from_str_radix(&hex[0..2], 16)?,
                g: u8::from_str_radix(&hex[2..4], 16)?,
                b: u8::from_str_radix(&hex[4..6], 16)?,
                a: 1.0,
            }),
            8 => Ok(Rgba {
                r: u8::from_str_radix(&hex[0..2], 16)?,
                g: u8::from_str_radix(&hex[2..4], 16)?,
                b: u8::from_str_radix(&hex[4..6], 16)?,
                a: f32::from(u8::from_str_radix(&hex[6..8], 16)?) / 255.0,
            }),
            _ => bail!("Unsupported hex color length: {value}"),
        };
    }

    let lower = s.to_ascii_lowercase();
    if let Some(inner) = lower
        .strip_prefix("rgba(")
        .or_else(|| lower.strip_prefix("rgb("))
        .and_then(|rest| rest.strip_suffix(')'))
    {
        let (rgb_part, slash_alpha) = match inner.split_once('/') {
            Some((left, right)) => (left, Some(right.trim())),
            None => (inner, None),
        };
        let parts: Vec<&str> = if rgb_part.contains(',') {
            rgb_part.split(',').map(str::trim).collect()
        } else {
            rgb_part.split_whitespace().collect()
        };
        let parse_channel = |raw: &str| -> Result<u8> {
            let v = if let Some(pct) = raw.strip_suffix('%') {
                let p: f64 = pct.trim().parse().context("Invalid RGB percentage")?;
                ensure!(
                    p.is_finite() && (0.0..=100.0).contains(&p),
                    "RGB percentage out of range"
                );
                (p * 2.55).round()
            } else {
                let n: f64 = raw.parse().context("Invalid RGB channel")?;
                ensure!(
                    n.is_finite() && (0.0..=255.0).contains(&n),
                    "RGB channel out of range"
                );
                n.round()
            };
            Ok(v.clamp(0.0, 255.0) as u8)
        };
        let parse_alpha = |raw: &str| -> Result<f32> {
            let a = if let Some(pct) = raw.strip_suffix('%') {
                let p: f64 = pct.trim().parse().context("Invalid alpha percentage")?;
                ensure!(
                    p.is_finite() && (0.0..=100.0).contains(&p),
                    "Alpha out of range"
                );
                p / 100.0
            } else {
                let n: f64 = raw.parse().context("Invalid alpha value")?;
                ensure!(
                    n.is_finite() && (0.0..=1.0).contains(&n),
                    "Alpha out of range"
                );
                n
            };
            Ok(a as f32)
        };
        return match (parts.as_slice(), slash_alpha) {
            ([r, g, b], None) => Ok(Rgba {
                r: parse_channel(r)?,
                g: parse_channel(g)?,
                b: parse_channel(b)?,
                a: 1.0,
            }),
            ([r, g, b], Some(a)) => Ok(Rgba {
                r: parse_channel(r)?,
                g: parse_channel(g)?,
                b: parse_channel(b)?,
                a: parse_alpha(a)?,
            }),
            ([r, g, b, a], None) => Ok(Rgba {
                r: parse_channel(r)?,
                g: parse_channel(g)?,
                b: parse_channel(b)?,
                a: parse_alpha(a)?,
            }),
            _ => bail!("Invalid rgb()/rgba() color: {value}"),
        };
    }

    bail!("Unsupported color format: {value}")
}

pub(crate) fn parse_blend_mode(composite: &str) -> Result<Option<BlendMode>> {
    match composite {
        "source-over" => Ok(None),
        "multiply" => Ok(Some(BlendMode::Multiply)),
        "screen" => Ok(Some(BlendMode::Screen)),
        "overlay" => Ok(Some(BlendMode::Overlay)),
        "darken" => Ok(Some(BlendMode::Darken)),
        "lighten" => Ok(Some(BlendMode::Lighten)),
        "color-dodge" => Ok(Some(BlendMode::ColorDodge)),
        "color-burn" => Ok(Some(BlendMode::ColorBurn)),
        "hard-light" => Ok(Some(BlendMode::HardLight)),
        "soft-light" => Ok(Some(BlendMode::SoftLight)),
        "difference" => Ok(Some(BlendMode::Difference)),
        "exclusion" => Ok(Some(BlendMode::Exclusion)),
        "hue" => Ok(Some(BlendMode::Hue)),
        "saturation" => Ok(Some(BlendMode::Saturation)),
        "color" => Ok(Some(BlendMode::Color)),
        "luminosity" => Ok(Some(BlendMode::Luminosity)),
        _ => bail!("Composite unsupported: {composite}"),
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Size {
    pub width_pt: f64,
    pub height_pt: f64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Recording {
    pub version: u32,
    pub size: Size,
    pub width: f64,
    pub height: f64,
    pub commands: Vec<Command>,
    pub unsupported: Vec<String>,
    pub index: Option<u32>,
    pub source_pages: Option<u32>,
    pub reference: Option<String>,
    #[serde(default)]
    pub fonts: Vec<FontResource>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FontResource {
    pub family: String,
    pub weight: u16,
    pub style: String,
    #[serde(skip)]
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GradientStop {
    pub offset: f64,
    pub color: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub enum GradientPaint {
    Linear {
        x0: f64,
        y0: f64,
        x1: f64,
        y1: f64,
        stops: Vec<GradientStop>,
    },
    Radial {
        x0: f64,
        y0: f64,
        r0: f64,
        x1: f64,
        y1: f64,
        r1: f64,
        stops: Vec<GradientStop>,
    },
}

#[derive(Debug, Clone)]
pub enum Paint {
    Color(String),
    Gradient(GradientPaint),
    Opaque,
}

impl<'de> Deserialize<'de> for Paint {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = Value::deserialize(deserializer)?;
        match value {
            Value::String(s) => Ok(Self::Color(s)),
            Value::Object(ref map) if map.is_empty() => Ok(Self::Opaque),
            Value::Object(_) => serde_json::from_value(value)
                .map(Self::Gradient)
                .map_err(serde::de::Error::custom),
            _ => Err(serde::de::Error::custom("Invalid paint value")),
        }
    }
}

impl Paint {
    pub(crate) fn validate(&self) -> Result<()> {
        match self {
            Self::Color(s) => {
                parse_css_color(s)?;
                Ok(())
            }
            Self::Gradient(g) => match g {
                GradientPaint::Linear {
                    x0,
                    y0,
                    x1,
                    y1,
                    stops,
                } => {
                    for (v, name) in [(*x0, "x0"), (*y0, "y0"), (*x1, "x1"), (*y1, "y1")] {
                        bounded(v, name)?;
                    }
                    validate_stops(stops)
                }
                GradientPaint::Radial {
                    x0,
                    y0,
                    r0,
                    x1,
                    y1,
                    r1,
                    stops,
                } => {
                    for (v, name) in [
                        (*x0, "x0"),
                        (*y0, "y0"),
                        (*r0, "r0"),
                        (*x1, "x1"),
                        (*y1, "y1"),
                        (*r1, "r1"),
                    ] {
                        bounded(v, name)?;
                    }
                    ensure!(
                        *r0 >= 0.0 && *r1 >= 0.0,
                        "Gradient radius must be non-negative"
                    );
                    validate_stops(stops)
                }
            },
            Self::Opaque => bail!("Unsupported paint object (CanvasPattern)"),
        }
    }
}

fn validate_stops(stops: &[GradientStop]) -> Result<()> {
    for stop in stops {
        ensure!(
            stop.offset.is_finite() && (0.0..=1.0).contains(&stop.offset),
            "Gradient stop offset must be in [0, 1]"
        );
        parse_css_color(&stop.color)?;
    }
    Ok(())
}

impl Recording {
    /// 包括通过 Rust 直接构造的值在内，所有入口都必须经过验证。
    pub fn validate(&self) -> Result<()> {
        ensure!(self.version == 1, "Only recording version 1 is supported");
        ensure!(self.fonts.len() <= 64, "Too many embedded fonts");
        ensure!(
            self.fonts
                .iter()
                .map(|font| font.bytes.len())
                .sum::<usize>()
                <= 64 * 1024 * 1024,
            "Embedded fonts too large"
        );
        for font in &self.fonts {
            ensure!(
                !font.family.trim().is_empty() && !font.family.contains(['\0', ',']),
                "Invalid embedded font family"
            );
            ensure!(
                (1..=1000).contains(&font.weight)
                    && ["normal", "italic"].contains(&font.style.as_str()),
                "Invalid embedded font style"
            );
            ensure!(!font.bytes.is_empty(), "Missing embedded font bytes");
        }
        ensure!(
            self.unsupported.is_empty(),
            "Recording contains unsupported operations"
        );
        positive(self.size.width_pt, "size.widthPt")?;
        positive(self.size.height_pt, "size.heightPt")?;
        positive(self.width, "width")?;
        positive(self.height, "height")?;
        let scale = self.size.width_pt / self.width;
        positive(scale, "page scale")?;
        if let Some(count) = self.source_pages {
            ensure!(count > 0, "sourcePages must be positive");
            ensure!(
                self.index.is_none_or(|index| index < count),
                "index must be below sourcePages"
            );
        }
        let mut depth = 0usize;
        for (index, command) in self.commands.iter().enumerate() {
            command
                .validate(scale)
                .with_context(|| format!("command {index}"))?;
            match command.operation {
                Operation::Save => depth += 1,
                Operation::Restore => {
                    ensure!(depth > 0, "command {index}: Unbalanced restore");
                    depth -= 1;
                }
                _ => {}
            }
        }
        ensure!(depth == 0, "Unbalanced saves");
        Ok(())
    }
}

/// Manifest paths are relative to the working directory, not the manifest directory.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum Page {
    Path(std::path::PathBuf),
    Inline(Recording),
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub pages: Vec<Page>,
}

#[derive(Debug)]
pub enum Input {
    Recording(Recording),
    Manifest(Manifest),
}

impl<'de> Deserialize<'de> for Input {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let value = Value::deserialize(deserializer)?;
        if value.get("pages").is_some() {
            serde_json::from_value(value)
                .map(Self::Manifest)
                .map_err(serde::de::Error::custom)
        } else {
            serde_json::from_value(value)
                .map(Self::Recording)
                .map_err(serde::de::Error::custom)
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Cap {
    Butt,
    Round,
    Square,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Join {
    Miter,
    Round,
    Bevel,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rule {
    Nonzero,
    Evenodd,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct State {
    pub matrix: [f64; 6],
    pub fill: Paint,
    pub stroke: Paint,
    pub alpha: f64,
    pub line_width: f64,
    pub line_cap: Cap,
    pub line_join: Join,
    pub miter_limit: f64,
    pub dash: Vec<f64>,
    pub dash_offset: f64,
    pub font: String,
    pub baseline: String,
    pub align: String,
    #[serde(default = "default_direction")]
    pub direction: String,
    #[serde(default)]
    pub letter_spacing: f64,
    pub composite: String,
    pub shadow_blur: f64,
    pub shadow_offset_x: f64,
    pub shadow_offset_y: f64,
    pub shadow_color: String,
}

fn default_direction() -> String {
    "ltr".into()
}

impl State {
    fn validate(&self, scale: f64) -> Result<()> {
        for value in self.matrix {
            bounded(value, "matrix")?;
            bounded(value * scale, "scaled matrix")?;
        }
        let [a, b, c, d, _, _] = self.matrix;
        let determinant = a * d - b * c;
        ensure!(
            determinant.is_finite() && determinant != 0.0,
            "Singular transform is unsupported"
        );
        for value in [a, b, c, d] {
            ensure!(
                (value / determinant / scale).is_finite(),
                "Transform inverse overflows"
            );
        }
        ensure!(
            self.alpha.is_finite() && (0.0..=1.0).contains(&self.alpha),
            "alpha must be in [0,1]"
        );
        positive(self.line_width, "lineWidth")?;
        positive(self.miter_limit, "miterLimit")?;
        bounded(self.dash_offset, "dashOffset")?;
        bounded(self.letter_spacing, "letterSpacing")?;
        for value in &self.dash {
            bounded(*value, "dash")?;
            ensure!(*value >= 0.0, "Negative dash length");
        }
        if !self.dash.is_empty() {
            positive(self.dash.iter().sum(), "dash total")?;
        }
        parse_blend_mode(&self.composite)?;
        ensure!(
            ["ltr", "rtl"].contains(&self.direction.as_str()),
            "Unsupported text direction"
        );
        ensure!(
            self.shadow_blur == 0.0 && self.shadow_offset_x == 0.0 && self.shadow_offset_y == 0.0,
            "Shadow unsupported"
        );
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Image {
    pub png: String,
    #[serde(skip)]
    pub bytes: Option<Vec<u8>>,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy)]
pub enum DrawImageArgs {
    Rect([f64; 4]),
    Cropped([f64; 4], [f64; 4]),
}

#[derive(Debug)]
pub enum Operation {
    Save,
    Restore,
    BeginPath,
    ClosePath,
    Rect([f64; 4]),
    RoundRect([f64; 12]),
    MoveTo([f64; 2]),
    LineTo([f64; 2]),
    BezierCurveTo([f64; 6]),
    QuadraticCurveTo([f64; 4]),
    Arc([f64; 5], bool),
    ArcTo([f64; 5]),
    Ellipse([f64; 7], bool),
    Clip(Rule),
    Fill(Rule),
    Stroke,
    ClearRect([f64; 4]),
    StrokeRect([f64; 4]),
    FillRect([f64; 4]),
    FillText(String, f64, f64, Option<f64>),
    StrokeText(String, f64, f64, Option<f64>),
    DrawImage(Image, DrawImageArgs),
}

#[derive(Debug)]
pub struct Command {
    pub operation: Operation,
    pub state: Option<State>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawCommand {
    op: String,
    args: Value,
    state: Option<State>,
}

impl<'de> Deserialize<'de> for Command {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let raw = RawCommand::deserialize(deserializer)?;
        Self::decode(raw).map_err(serde::de::Error::custom)
    }
}

fn decode_text_args(args: Value) -> Result<(String, f64, f64, Option<f64>)> {
    let arr = args
        .as_array()
        .context("Expected array for text arguments")?;
    ensure!(
        arr.len() == 3 || arr.len() == 4,
        "Expected 3 or 4 text arguments"
    );
    let text: String = serde_json::from_value(arr[0].clone())?;
    let x: f64 = serde_json::from_value(arr[1].clone())?;
    let y: f64 = serde_json::from_value(arr[2].clone())?;
    let max_width = if arr.len() == 4 {
        Some(serde_json::from_value(arr[3].clone())?)
    } else {
        None
    };
    Ok((text, x, y, max_width))
}

fn decode_arc_args(args: Value) -> Result<([f64; 5], bool)> {
    let arr = args.as_array().context("Expected array for arc")?;
    ensure!(arr.len() == 5 || arr.len() == 6, "Expected 5 or 6 arc args");
    let mut nums = [0.0; 5];
    for (slot, val) in nums.iter_mut().zip(&arr[..5]) {
        *slot = serde_json::from_value(val.clone())?;
    }
    let ccw = if arr.len() == 6 {
        serde_json::from_value(arr[5].clone())?
    } else {
        false
    };
    Ok((nums, ccw))
}

fn decode_ellipse_args(args: Value) -> Result<([f64; 7], bool)> {
    let arr = args.as_array().context("Expected array for ellipse")?;
    ensure!(
        arr.len() == 7 || arr.len() == 8,
        "Expected 7 or 8 ellipse args"
    );
    let mut nums = [0.0; 7];
    for (slot, val) in nums.iter_mut().zip(&arr[..7]) {
        *slot = serde_json::from_value(val.clone())?;
    }
    let ccw = if arr.len() == 8 {
        serde_json::from_value(arr[7].clone())?
    } else {
        false
    };
    Ok((nums, ccw))
}

fn decode_draw_image_args(args: Value) -> Result<(Image, DrawImageArgs)> {
    let arr = args.as_array().context("Expected array for drawImage")?;
    match arr.len() {
        5 => {
            let image: Image = serde_json::from_value(arr[0].clone())?;
            let rect = [
                serde_json::from_value(arr[1].clone())?,
                serde_json::from_value(arr[2].clone())?,
                serde_json::from_value(arr[3].clone())?,
                serde_json::from_value(arr[4].clone())?,
            ];
            Ok((image, DrawImageArgs::Rect(rect)))
        }
        9 => {
            let image: Image = serde_json::from_value(arr[0].clone())?;
            let src = [
                serde_json::from_value(arr[1].clone())?,
                serde_json::from_value(arr[2].clone())?,
                serde_json::from_value(arr[3].clone())?,
                serde_json::from_value(arr[4].clone())?,
            ];
            let dst = [
                serde_json::from_value(arr[5].clone())?,
                serde_json::from_value(arr[6].clone())?,
                serde_json::from_value(arr[7].clone())?,
                serde_json::from_value(arr[8].clone())?,
            ];
            Ok((image, DrawImageArgs::Cropped(src, dst)))
        }
        _ => bail!("Expected 5-argument or 9-argument drawImage"),
    }
}

impl Command {
    fn decode(raw: RawCommand) -> Result<Self> {
        let a = raw.args;
        let operation = match raw.op.as_str() {
            "save" | "restore" | "beginPath" | "closePath" | "stroke" => {
                let _: [f64; 0] = serde_json::from_value(a).context("Expected empty args")?;
                match raw.op.as_str() {
                    "save" => Operation::Save,
                    "restore" => Operation::Restore,
                    "beginPath" => Operation::BeginPath,
                    "closePath" => Operation::ClosePath,
                    _ => Operation::Stroke,
                }
            }
            "rect" => Operation::Rect(serde_json::from_value(a)?),
            "roundRect" => Operation::RoundRect(serde_json::from_value(a)?),
            "moveTo" => Operation::MoveTo(serde_json::from_value(a)?),
            "lineTo" => Operation::LineTo(serde_json::from_value(a)?),
            "bezierCurveTo" => Operation::BezierCurveTo(serde_json::from_value(a)?),
            "quadraticCurveTo" => Operation::QuadraticCurveTo(serde_json::from_value(a)?),
            "arc" => {
                let (nums, ccw) = decode_arc_args(a)?;
                Operation::Arc(nums, ccw)
            }
            "arcTo" => Operation::ArcTo(serde_json::from_value(a)?),
            "ellipse" => {
                let (nums, ccw) = decode_ellipse_args(a)?;
                Operation::Ellipse(nums, ccw)
            }
            "clearRect" => Operation::ClearRect(serde_json::from_value(a)?),
            "strokeRect" => Operation::StrokeRect(serde_json::from_value(a)?),
            "fillRect" => Operation::FillRect(serde_json::from_value(a)?),
            "clip" | "fill" => {
                let rules: Vec<Rule> = serde_json::from_value(a)?;
                ensure!(rules.len() <= 1, "Expected zero or one fill rule");
                let rule = rules.first().copied().unwrap_or(Rule::Nonzero);
                if raw.op == "clip" {
                    Operation::Clip(rule)
                } else {
                    Operation::Fill(rule)
                }
            }
            "fillText" => {
                let (text, x, y, max_w) = decode_text_args(a)?;
                Operation::FillText(text, x, y, max_w)
            }
            "strokeText" => {
                let (text, x, y, max_w) = decode_text_args(a)?;
                Operation::StrokeText(text, x, y, max_w)
            }
            "drawImage" => {
                let (image, draw_args) = decode_draw_image_args(a)?;
                Operation::DrawImage(image, draw_args)
            }
            _ => bail!("Unsupported operation: {}", raw.op),
        };
        Ok(Self {
            operation,
            state: raw.state,
        })
    }

    fn validate(&self, scale: f64) -> Result<()> {
        if matches!(self.operation, Operation::Save | Operation::Restore) {
            return Ok(());
        }
        let state = self.state.as_ref().context("Missing command state")?;
        state.validate(scale)?;
        match &self.operation {
            Operation::Rect(a)
            | Operation::ClearRect(a)
            | Operation::StrokeRect(a)
            | Operation::FillRect(a)
            | Operation::QuadraticCurveTo(a) => {
                for value in a {
                    bounded(*value, "geometry")?;
                }
            }
            Operation::RoundRect(a) => {
                for value in a {
                    bounded(*value, "roundRect")?;
                }
                for radius in &a[4..] {
                    ensure!(*radius >= 0.0, "Negative roundRect radius");
                }
            }
            Operation::MoveTo(a) | Operation::LineTo(a) => {
                for value in a {
                    bounded(*value, "point")?;
                }
            }
            Operation::BezierCurveTo(a) => {
                for value in a {
                    bounded(*value, "bezierCurveTo")?;
                }
            }
            Operation::Arc(a, _) => {
                for value in a {
                    bounded(*value, "arc")?;
                }
                ensure!(a[2] >= 0.0, "Negative arc radius");
            }
            Operation::ArcTo(a) => {
                for value in a {
                    bounded(*value, "arcTo")?;
                }
                ensure!(a[4] >= 0.0, "Negative arcTo radius");
            }
            Operation::Ellipse(a, _) => {
                for value in a {
                    bounded(*value, "ellipse")?;
                }
                ensure!(a[2] >= 0.0 && a[3] >= 0.0, "Negative ellipse radius");
            }
            Operation::FillText(text, x, y, max_w) | Operation::StrokeText(text, x, y, max_w) => {
                bounded(*x, "text x")?;
                bounded(*y, "text y")?;
                if let Some(mw) = max_w {
                    bounded(*mw, "maxWidth")?;
                }
                ensure!(!text.contains('\0'), "NUL in text is unsupported");
                ensure!(
                    [
                        "alphabetic",
                        "top",
                        "middle",
                        "bottom",
                        "hanging",
                        "ideographic"
                    ]
                    .contains(&state.baseline.as_str()),
                    "Unsupported text baseline"
                );
                ensure!(
                    ["left", "start", "end", "right", "center"].contains(&state.align.as_str()),
                    "Unsupported text alignment"
                );
                crate::text::parse_font(&state.font, &Default::default())?;
            }
            Operation::DrawImage(image, args) => {
                positive(image.width, "image width")?;
                positive(image.height, "image height")?;
                ensure!(
                    image.width.fract() == 0.0 && image.height.fract() == 0.0,
                    "Image dimensions must be integers"
                );
                match args {
                    DrawImageArgs::Rect(dst) => {
                        for value in dst {
                            bounded(*value, "image rectangle")?;
                        }
                        ensure!(
                            dst[2] != 0.0 && dst[3] != 0.0,
                            "Zero image destination size is unsupported"
                        );
                    }
                    DrawImageArgs::Cropped(src, dst) => {
                        for value in src.iter().chain(dst.iter()) {
                            bounded(*value, "image crop rectangle")?;
                        }
                        ensure!(
                            src[2] != 0.0 && src[3] != 0.0 && dst[2] != 0.0 && dst[3] != 0.0,
                            "Zero image source or destination size is unsupported"
                        );
                    }
                }
            }
            _ => {}
        }
        match self.operation {
            Operation::Fill(_) | Operation::FillRect(_) | Operation::FillText(..) => {
                state.fill.validate()?;
            }
            Operation::Stroke | Operation::StrokeRect(_) | Operation::StrokeText(..) => {
                state.stroke.validate()?;
            }
            _ => {}
        }
        Ok(())
    }
}
