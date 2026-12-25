//! Canvas 2D 指令重放 → Krilla PDF 页面（支持曲线、圆角、rgba、渐变、混合模式、9参裁图与文字）。
use std::f64::consts::{FRAC_PI_2, TAU};

use anyhow::{ensure, Context as _, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use krilla::{
    color::rgb,
    geom::{Path, PathBuilder, Rect, Size, Transform},
    image::Image as KrillaImage,
    num::NormalizedF32,
    page::PageSettings,
    paint::{
        Fill, FillRule, LineCap, LineJoin, LinearGradient, Paint as KrillaPaint, RadialGradient,
        SpreadMethod, Stop, Stroke, StrokeDash,
    },
    surface::Surface,
    Data, Document,
};

use crate::{
    protocol::{
        parse_blend_mode, parse_css_color, Cap, DrawImageArgs, GradientPaint, Image, Join,
        Operation, Paint, Recording, Rule, State,
    },
    text::TextRenderer,
};

#[derive(Clone)]
enum PathVerb {
    MoveTo(f32, f32),
    LineTo(f32, f32),
    QuadTo(f32, f32, f32, f32),
    CubicTo(f32, f32, f32, f32, f32, f32),
    Close,
}

/// 在页面 PDF 坐标空间保存当前 Canvas 路径，确保路径跟随建路径时的 CTM 而非填色时的 CTM。
#[derive(Default)]
struct CurrentPath {
    verbs: Vec<PathVerb>,
    last_page_point: Option<(f64, f64)>,
    subpath_start: Option<(f64, f64)>,
}

impl CurrentPath {
    fn clear(&mut self) {
        self.verbs.clear();
        self.last_page_point = None;
        self.subpath_start = None;
    }

    fn transform_point(m: &[f64; 6], x: f64, y: f64) -> (f64, f64) {
        (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
    }

    fn invert_point(m: &[f64; 6], px: f64, py: f64) -> Option<(f64, f64)> {
        let det = m[0] * m[3] - m[1] * m[2];
        if !det.is_finite() || det.abs() < 1e-18 {
            return None;
        }
        let dx = px - m[4];
        let dy = py - m[5];
        Some((
            (m[3] * dx - m[2] * dy) / det,
            (-m[1] * dx + m[0] * dy) / det,
        ))
    }

    fn move_to(&mut self, m: &[f64; 6], x: f64, y: f64) {
        let p = Self::transform_point(m, x, y);
        self.verbs.push(PathVerb::MoveTo(p.0 as f32, p.1 as f32));
        self.last_page_point = Some(p);
        self.subpath_start = Some(p);
    }

    fn line_to(&mut self, m: &[f64; 6], x: f64, y: f64) {
        let p = Self::transform_point(m, x, y);
        if self.last_page_point.is_none() {
            self.verbs.push(PathVerb::MoveTo(p.0 as f32, p.1 as f32));
            self.subpath_start = Some(p);
        } else {
            self.verbs.push(PathVerb::LineTo(p.0 as f32, p.1 as f32));
        }
        self.last_page_point = Some(p);
    }

    fn quad_to(&mut self, m: &[f64; 6], cx: f64, cy: f64, x: f64, y: f64) {
        let c = Self::transform_point(m, cx, cy);
        let p = Self::transform_point(m, x, y);
        if self.last_page_point.is_none() {
            self.verbs.push(PathVerb::MoveTo(c.0 as f32, c.1 as f32));
            self.subpath_start = Some(c);
        }
        self.verbs.push(PathVerb::QuadTo(
            c.0 as f32, c.1 as f32, p.0 as f32, p.1 as f32,
        ));
        self.last_page_point = Some(p);
    }

    #[allow(clippy::too_many_arguments)]
    fn cubic_to(&mut self, m: &[f64; 6], c1x: f64, c1y: f64, c2x: f64, c2y: f64, x: f64, y: f64) {
        let c1 = Self::transform_point(m, c1x, c1y);
        let c2 = Self::transform_point(m, c2x, c2y);
        let p = Self::transform_point(m, x, y);
        if self.last_page_point.is_none() {
            self.verbs.push(PathVerb::MoveTo(c1.0 as f32, c1.1 as f32));
            self.subpath_start = Some(c1);
        }
        self.verbs.push(PathVerb::CubicTo(
            c1.0 as f32,
            c1.1 as f32,
            c2.0 as f32,
            c2.1 as f32,
            p.0 as f32,
            p.1 as f32,
        ));
        self.last_page_point = Some(p);
    }

    fn close(&mut self) {
        if self.subpath_start.is_some() {
            self.verbs.push(PathVerb::Close);
            self.last_page_point = self.subpath_start;
        }
    }

    fn rect(&mut self, m: &[f64; 6], x: f64, y: f64, w: f64, h: f64) {
        self.move_to(m, x, y);
        self.line_to(m, x + w, y);
        self.line_to(m, x + w, y + h);
        self.line_to(m, x, y + h);
        self.close();
    }

    #[allow(clippy::too_many_arguments)]
    fn ellipse(
        &mut self,
        m: &[f64; 6],
        cx: f64,
        cy: f64,
        rx: f64,
        ry: f64,
        rotation: f64,
        start_angle: f64,
        end_angle: f64,
        ccw: bool,
    ) {
        let mut sweep = end_angle - start_angle;
        if ccw {
            if sweep <= -TAU {
                sweep = -TAU;
            } else {
                while sweep > 0.0 {
                    sweep -= TAU;
                }
            }
        } else if sweep >= TAU {
            sweep = TAU;
        } else {
            while sweep < 0.0 {
                sweep += TAU;
            }
        }

        let (sin_r, cos_r) = rotation.sin_cos();
        let point_at = |angle: f64| -> (f64, f64) {
            let (s, c) = angle.sin_cos();
            let lx = rx * c;
            let ly = ry * s;
            (cx + lx * cos_r - ly * sin_r, cy + lx * sin_r + ly * cos_r)
        };
        let deriv_at = |angle: f64| -> (f64, f64) {
            let (s, c) = angle.sin_cos();
            let dx = -rx * s;
            let dy = ry * c;
            (dx * cos_r - dy * sin_r, dx * sin_r + dy * cos_r)
        };

        let start = point_at(start_angle);
        if self.last_page_point.is_some() {
            self.line_to(m, start.0, start.1);
        } else {
            self.move_to(m, start.0, start.1);
        }

        if sweep.abs() < 1e-12 || (rx == 0.0 && ry == 0.0) {
            return;
        }

        let segments = (sweep.abs() / FRAC_PI_2).ceil().max(1.0) as usize;
        let delta = sweep / (segments as f64);
        let alpha = (4.0 / 3.0) * (delta / 4.0).tan();

        let mut a0 = start_angle;
        let mut p0 = start;
        for _ in 0..segments {
            let a1 = a0 + delta;
            let p1 = point_at(a1);
            let d0 = deriv_at(a0);
            let d1 = deriv_at(a1);
            let c1 = (p0.0 + alpha * d0.0, p0.1 + alpha * d0.1);
            let c2 = (p1.0 - alpha * d1.0, p1.1 - alpha * d1.1);
            self.cubic_to(m, c1.0, c1.1, c2.0, c2.1, p1.0, p1.1);
            a0 = a1;
            p0 = p1;
        }
    }

    fn arc_to(&mut self, m: &[f64; 6], x1: f64, y1: f64, x2: f64, y2: f64, radius: f64) {
        let Some((x0, y0)) = self
            .last_page_point
            .and_then(|(px, py)| Self::invert_point(m, px, py))
        else {
            self.move_to(m, x1, y1);
            return;
        };

        let v1x = x0 - x1;
        let v1y = y0 - y1;
        let v2x = x2 - x1;
        let v2y = y2 - y1;
        let len1 = v1x.hypot(v1y);
        let len2 = v2x.hypot(v2y);
        let cross = v1x * v2y - v1y * v2x;

        if radius == 0.0 || len1 < 1e-9 || len2 < 1e-9 || cross.abs() < 1e-9 {
            self.line_to(m, x1, y1);
            return;
        }

        let u1x = v1x / len1;
        let u1y = v1y / len1;
        let u2x = v2x / len2;
        let u2y = v2y / len2;
        let dot = (u1x * u2x + u1y * u2y).clamp(-1.0, 1.0);
        let half_angle = dot.acos() * 0.5;
        let tan_half = half_angle.tan();
        if tan_half.abs() < 1e-9 {
            self.line_to(m, x1, y1);
            return;
        }
        let dist = radius / tan_half;
        let t1x = x1 + u1x * dist;
        let t1y = y1 + u1y * dist;
        let t2x = x1 + u2x * dist;
        let t2y = y1 + u2y * dist;

        // 圆心位于 (t1 -> t1 + normal * radius)，方向朝向角平分线内侧。
        let sign = if cross > 0.0 { -1.0 } else { 1.0 };
        let cx = t1x - sign * u1y * radius;
        let cy = t1y + sign * u1x * radius;
        let start_angle = (t1y - cy).atan2(t1x - cx);
        let end_angle = (t2y - cy).atan2(t2x - cx);
        let ccw = cross > 0.0;

        self.line_to(m, t1x, t1y);
        self.ellipse(m, cx, cy, radius, radius, 0.0, start_angle, end_angle, ccw);
    }

    fn round_rect(&mut self, m: &[f64; 6], a: &[f64; 12]) {
        let [mut x, mut y, mut w, mut h, rx0, ry0, rx1, ry1, rx2, ry2, rx3, ry3] = *a;
        if w < 0.0 {
            x += w;
            w = -w;
        }
        if h < 0.0 {
            y += h;
            h = -h;
        }
        if w == 0.0 && h == 0.0 {
            self.move_to(m, x, y);
            return;
        }
        let mut scale = 1.0_f64;
        for (sum, limit) in [
            (rx0 + rx1, w),
            (rx2 + rx3, w),
            (ry0 + ry3, h),
            (ry1 + ry2, h),
        ] {
            if sum > limit && sum > 0.0 {
                scale = scale.min(limit / sum);
            }
        }
        let (rx0, ry0) = (rx0 * scale, ry0 * scale);
        let (rx1, ry1) = (rx1 * scale, ry1 * scale);
        let (rx2, ry2) = (rx2 * scale, ry2 * scale);
        let (rx3, ry3) = (rx3 * scale, ry3 * scale);

        const K: f64 = 0.552_284_749_830_793_6;
        self.move_to(m, x + rx0, y);
        self.line_to(m, x + w - rx1, y);
        if rx1 > 0.0 || ry1 > 0.0 {
            self.cubic_to(
                m,
                x + w - rx1 * (1.0 - K),
                y,
                x + w,
                y + ry1 * (1.0 - K),
                x + w,
                y + ry1,
            );
        }
        self.line_to(m, x + w, y + h - ry2);
        if rx2 > 0.0 || ry2 > 0.0 {
            self.cubic_to(
                m,
                x + w,
                y + h - ry2 * (1.0 - K),
                x + w - rx2 * (1.0 - K),
                y + h,
                x + w - rx2,
                y + h,
            );
        }
        self.line_to(m, x + rx3, y + h);
        if rx3 > 0.0 || ry3 > 0.0 {
            self.cubic_to(
                m,
                x + rx3 * (1.0 - K),
                y + h,
                x,
                y + h - ry3 * (1.0 - K),
                x,
                y + h - ry3,
            );
        }
        self.line_to(m, x, y + ry0);
        if rx0 > 0.0 || ry0 > 0.0 {
            self.cubic_to(
                m,
                x,
                y + ry0 * (1.0 - K),
                x + rx0 * (1.0 - K),
                y,
                x + rx0,
                y,
            );
        }
        self.close();
    }

    fn build(&self) -> Option<Path> {
        if self.verbs.is_empty() {
            return None;
        }
        let mut pb = PathBuilder::new();
        for verb in &self.verbs {
            match *verb {
                PathVerb::MoveTo(x, y) => pb.move_to(x, y),
                PathVerb::LineTo(x, y) => pb.line_to(x, y),
                PathVerb::QuadTo(cx, cy, x, y) => pb.quad_to(cx, cy, x, y),
                PathVerb::CubicTo(c1x, c1y, c2x, c2y, x, y) => {
                    pb.cubic_to(c1x, c1y, c2x, c2y, x, y)
                }
                PathVerb::Close => pb.close(),
            }
        }
        pb.finish()
    }
}

fn ctm_from_state(state: &State, scale: f64) -> ([f64; 6], Transform) {
    let m = state.matrix.map(|v| v * scale);
    let tf = Transform::from_row(
        m[0] as f32,
        m[1] as f32,
        m[2] as f32,
        m[3] as f32,
        m[4] as f32,
        m[5] as f32,
    );
    (m, tf)
}

fn build_paint(
    paint: &Paint,
    alpha: f64,
    gradient_transform: Transform,
) -> Result<(KrillaPaint, NormalizedF32)> {
    let base_alpha = (alpha as f32).clamp(0.0, 1.0);
    match paint {
        Paint::Color(css) => {
            let rgba = parse_css_color(css)?;
            let opacity = NormalizedF32::new((rgba.a * base_alpha).clamp(0.0, 1.0))
                .unwrap_or(NormalizedF32::ZERO);
            Ok((rgb::Color::new(rgba.r, rgba.g, rgba.b).into(), opacity))
        }
        Paint::Gradient(grad) => {
            let opacity = NormalizedF32::new(base_alpha).unwrap_or(NormalizedF32::ONE);
            match grad {
                GradientPaint::Linear {
                    x0,
                    y0,
                    x1,
                    y1,
                    stops,
                } => {
                    let mut krilla_stops = build_stops(stops)?;
                    if krilla_stops.is_empty() {
                        return Ok((rgb::Color::new(0, 0, 0).into(), NormalizedF32::ZERO));
                    }
                    if krilla_stops.len() == 1 {
                        let c = krilla_stops[0].color.clone();
                        let o = NormalizedF32::new(krilla_stops[0].opacity.get() * base_alpha)
                            .unwrap_or(NormalizedF32::ZERO);
                        return Ok((c.into(), o));
                    }
                    krilla_stops.sort_by(|a, b| a.offset.partial_cmp(&b.offset).unwrap());
                    Ok((
                        LinearGradient {
                            x1: *x0 as f32,
                            y1: *y0 as f32,
                            x2: *x1 as f32,
                            y2: *y1 as f32,
                            transform: gradient_transform,
                            spread_method: SpreadMethod::Pad,
                            stops: krilla_stops,
                            anti_alias: true,
                        }
                        .into(),
                        opacity,
                    ))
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
                    let mut krilla_stops = build_stops(stops)?;
                    if krilla_stops.is_empty() {
                        return Ok((rgb::Color::new(0, 0, 0).into(), NormalizedF32::ZERO));
                    }
                    if krilla_stops.len() == 1 {
                        let c = krilla_stops[0].color.clone();
                        let o = NormalizedF32::new(krilla_stops[0].opacity.get() * base_alpha)
                            .unwrap_or(NormalizedF32::ZERO);
                        return Ok((c.into(), o));
                    }
                    krilla_stops.sort_by(|a, b| a.offset.partial_cmp(&b.offset).unwrap());
                    Ok((
                        RadialGradient {
                            fx: *x0 as f32,
                            fy: *y0 as f32,
                            fr: *r0 as f32,
                            cx: *x1 as f32,
                            cy: *y1 as f32,
                            cr: *r1 as f32,
                            transform: gradient_transform,
                            spread_method: SpreadMethod::Pad,
                            stops: krilla_stops,
                            anti_alias: true,
                        }
                        .into(),
                        opacity,
                    ))
                }
            }
        }
        Paint::Opaque => anyhow::bail!("Unsupported paint object"),
    }
}

fn build_stops(stops: &[crate::protocol::GradientStop]) -> Result<Vec<Stop>> {
    stops
        .iter()
        .map(|s| {
            let rgba = parse_css_color(&s.color)?;
            Ok(Stop {
                offset: NormalizedF32::new((s.offset as f32).clamp(0.0, 1.0))
                    .unwrap_or(NormalizedF32::ZERO),
                color: rgb::Color::new(rgba.r, rgba.g, rgba.b).into(),
                opacity: NormalizedF32::new(rgba.a.clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ONE),
            })
        })
        .collect()
}

fn build_fill(state: &State, rule: Rule, gradient_transform: Transform) -> Result<Fill> {
    let (paint, opacity) = build_paint(&state.fill, state.alpha, gradient_transform)?;
    Ok(Fill {
        paint,
        opacity,
        rule: match rule {
            Rule::Nonzero => FillRule::NonZero,
            Rule::Evenodd => FillRule::EvenOdd,
        },
    })
}

fn build_stroke(state: &State, gradient_transform: Transform) -> Result<Stroke> {
    let (paint, opacity) = build_paint(&state.stroke, state.alpha, gradient_transform)?;
    let dash = if state.dash.is_empty() {
        None
    } else {
        // Canvas 2D 奇数虚线数组自动复制一遍，与 PDF 行为一致。
        let mut array: Vec<f32> = state.dash.iter().map(|v| *v as f32).collect();
        if array.len() % 2 == 1 {
            let dup = array.clone();
            array.extend(dup);
        }
        Some(StrokeDash {
            array,
            offset: state.dash_offset as f32,
        })
    };
    Ok(Stroke {
        paint,
        width: state.line_width as f32,
        miter_limit: state.miter_limit as f32,
        line_cap: match state.line_cap {
            Cap::Butt => LineCap::Butt,
            Cap::Round => LineCap::Round,
            Cap::Square => LineCap::Square,
        },
        line_join: match state.line_join {
            Join::Miter => LineJoin::Miter,
            Join::Round => LineJoin::Round,
            Join::Bevel => LineJoin::Bevel,
        },
        opacity,
        dash,
    })
}

fn rect_path(x: f64, y: f64, w: f64, h: f64) -> Option<Path> {
    let mut pb = PathBuilder::new();
    pb.move_to(x as f32, y as f32);
    pb.line_to((x + w) as f32, y as f32);
    pb.line_to((x + w) as f32, (y + h) as f32);
    pb.line_to(x as f32, (y + h) as f32);
    pb.close();
    pb.finish()
}

fn decode_png_image(image: &Image) -> Result<KrillaImage> {
    ensure!(
        image.png.len() <= 128 * 1024 * 1024,
        "Encoded PNG exceeds 128 MiB limit"
    );
    let bytes: Vec<u8> = if let Some(raw) = &image.bytes {
        raw.clone()
    } else {
        STANDARD.decode(&image.png).context("Invalid PNG base64")?
    };
    // 解码前检查 IHDR，防止伪造的小尺寸元数据触发巨幅图像分配。
    ensure!(
        bytes.len() >= 24
            && &bytes[..8] == b"\x89PNG\r\n\x1a\n"
            && bytes[8..12] == [0, 0, 0, 13]
            && &bytes[12..16] == b"IHDR",
        "Invalid PNG header"
    );
    let width = u32::from_be_bytes(bytes[16..20].try_into()?);
    let height = u32::from_be_bytes(bytes[20..24].try_into()?);
    ensure!(
        width > 0 && height > 0 && u64::from(width) * u64::from(height) <= 64_000_000,
        "PNG exceeds 64 million pixel limit or is empty"
    );
    ensure!(
        f64::from(width) == image.width && f64::from(height) == image.height,
        "PNG dimensions disagree with recording"
    );
    KrillaImage::from_png(Data::from(bytes), true)
        .map_err(|e| anyhow::anyhow!("Invalid PNG image: {e}"))
}

fn draw_image(
    surface: &mut Surface<'_>,
    image: &Image,
    args: DrawImageArgs,
    tf: Transform,
    alpha: f64,
) -> Result<()> {
    let krilla_img = decode_png_image(image)?;
    let opacity = NormalizedF32::new((alpha as f32).clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ONE);
    let push_alpha = opacity != NormalizedF32::ONE;

    surface.push_transform(&tf);
    if push_alpha {
        surface.push_opacity(opacity);
    }

    match args {
        DrawImageArgs::Rect([dx, dy, dw, dh]) => {
            let (tx, sx) = if dw < 0.0 {
                (dx + dw, -1.0_f32)
            } else {
                (dx, 1.0_f32)
            };
            let (ty, sy) = if dh < 0.0 {
                (dy + dh, -1.0_f32)
            } else {
                (dy, 1.0_f32)
            };
            if let Some(size) = Size::from_wh(dw.abs() as f32, dh.abs() as f32) {
                surface.push_transform(&Transform::from_translate(tx as f32, ty as f32));
                if sx < 0.0 || sy < 0.0 {
                    surface.push_transform(&Transform::from_row(
                        sx,
                        0.0,
                        0.0,
                        sy,
                        if sx < 0.0 { dw.abs() as f32 } else { 0.0 },
                        if sy < 0.0 { dh.abs() as f32 } else { 0.0 },
                    ));
                    surface.draw_image(krilla_img, size);
                    surface.pop();
                } else {
                    surface.draw_image(krilla_img, size);
                }
                surface.pop();
            }
        }
        DrawImageArgs::Cropped([sx, sy, sw, sh], [dx, dy, dw, dh]) => {
            if let Some(clip) = rect_path(dx, dy, dw, dh) {
                if let Some(full_size) = Size::from_wh(image.width as f32, image.height as f32) {
                    surface.push_clip_path(&clip, &FillRule::NonZero);
                    let scale_x = (dw / sw) as f32;
                    let scale_y = (dh / sh) as f32;
                    let tx = (dx - sx * (dw / sw)) as f32;
                    let ty = (dy - sy * (dh / sh)) as f32;
                    surface
                        .push_transform(&Transform::from_row(scale_x, 0.0, 0.0, scale_y, tx, ty));
                    surface.draw_image(krilla_img, full_size);
                    surface.pop();
                    surface.pop();
                }
            }
        }
    }

    if push_alpha {
        surface.pop();
    }
    surface.pop();
    Ok(())
}

fn with_blend(
    surface: &mut Surface<'_>,
    state: &State,
    draw: impl FnOnce(&mut Surface<'_>) -> Result<()>,
) -> Result<()> {
    let blend = parse_blend_mode(&state.composite)?;
    if let Some(mode) = blend {
        surface.push_blend_mode(mode);
    }
    let result = draw(surface);
    if blend.is_some() {
        surface.pop();
    }
    result
}

pub(crate) fn page(
    document: &mut Document,
    recording: &Recording,
    text: &mut TextRenderer<'_>,
) -> Result<()> {
    let settings = PageSettings::from_wh(
        recording.size.width_pt as f32,
        recording.size.height_pt as f32,
    )
    .context("Invalid page dimensions")?;
    let mut page = document.start_page_with(settings);
    let mut surface = page.surface();

    let scale = recording.size.width_pt / recording.width;
    let mut path = CurrentPath::default();
    // 跟踪每个 Canvas save 帧内压入的 clip 数量，保证 restore 与页末 100% 平衡 pop。
    let mut clip_stack: Vec<usize> = vec![0];

    let render_result = (|| -> Result<()> {
        for (index, command) in recording.commands.iter().enumerate() {
            let step = (|| -> Result<()> {
                match &command.operation {
                    Operation::Save => {
                        clip_stack.push(0);
                        return Ok(());
                    }
                    Operation::Restore => {
                        let popped_clips = clip_stack.pop().unwrap_or(0);
                        for _ in 0..popped_clips {
                            surface.pop();
                        }
                        return Ok(());
                    }
                    _ => {}
                }
                let s = command.state.as_ref().context("Missing state")?;
                let (m, tf) = ctm_from_state(s, scale);

                match &command.operation {
                    Operation::BeginPath => path.clear(),
                    Operation::ClosePath => path.close(),
                    Operation::Rect([x, y, w, h]) => path.rect(&m, *x, *y, *w, *h),
                    Operation::RoundRect(args) => path.round_rect(&m, args),
                    Operation::MoveTo([x, y]) => path.move_to(&m, *x, *y),
                    Operation::LineTo([x, y]) => path.line_to(&m, *x, *y),
                    Operation::BezierCurveTo([c1x, c1y, c2x, c2y, x, y]) => {
                        path.cubic_to(&m, *c1x, *c1y, *c2x, *c2y, *x, *y)
                    }
                    Operation::QuadraticCurveTo([cx, cy, x, y]) => {
                        path.quad_to(&m, *cx, *cy, *x, *y)
                    }
                    Operation::Arc([cx, cy, r, start, end], ccw) => {
                        path.ellipse(&m, *cx, *cy, *r, *r, 0.0, *start, *end, *ccw)
                    }
                    Operation::ArcTo([x1, y1, x2, y2, r]) => {
                        path.arc_to(&m, *x1, *y1, *x2, *y2, *r)
                    }
                    Operation::Ellipse([cx, cy, rx, ry, rot, start, end], ccw) => {
                        path.ellipse(&m, *cx, *cy, *rx, *ry, *rot, *start, *end, *ccw)
                    }
                    Operation::Clip(rule) => {
                        let fill_rule = match rule {
                            Rule::Evenodd => FillRule::EvenOdd,
                            Rule::Nonzero => FillRule::NonZero,
                        };
                        let clip_path = path.build().unwrap_or_else(|| {
                            let mut pb = PathBuilder::new();
                            pb.push_rect(Rect::from_xywh(0.0, 0.0, 0.0001, 0.0001).unwrap());
                            pb.finish().unwrap()
                        });
                        surface.push_clip_path(&clip_path, &fill_rule);
                        if let Some(top) = clip_stack.last_mut() {
                            *top += 1;
                        }
                    }
                    Operation::Fill(rule) => {
                        if let Some(built) = path.build() {
                            let fill = build_fill(s, *rule, tf)?;
                            with_blend(&mut surface, s, |surf| {
                                surf.set_fill(Some(fill));
                                surf.set_stroke(None);
                                surf.draw_path(&built);
                                Ok(())
                            })?;
                        }
                    }
                    Operation::Stroke => {
                        if let Some(built) = path.build() {
                            // 回到用户坐标系描边，确保非均匀缩放矩阵下线宽与 Canvas 2D 一致。
                            if let Some(inv) = tf.invert() {
                                if let Some(local_path) = built.transform(inv) {
                                    let stroke = build_stroke(s, Transform::identity())?;
                                    with_blend(&mut surface, s, |surf| {
                                        surf.push_transform(&tf);
                                        surf.set_fill(None);
                                        surf.set_stroke(Some(stroke));
                                        surf.draw_path(&local_path);
                                        surf.pop();
                                        Ok(())
                                    })?;
                                }
                            }
                        }
                    }
                    Operation::FillRect([x, y, w, h]) => {
                        if let Some(rect) = rect_path(*x, *y, *w, *h) {
                            let fill = build_fill(s, Rule::Nonzero, Transform::identity())?;
                            with_blend(&mut surface, s, |surf| {
                                surf.push_transform(&tf);
                                surf.set_fill(Some(fill));
                                surf.set_stroke(None);
                                surf.draw_path(&rect);
                                surf.pop();
                                Ok(())
                            })?;
                        }
                    }
                    Operation::StrokeRect([x, y, w, h]) => {
                        if let Some(rect) = rect_path(*x, *y, *w, *h) {
                            let stroke = build_stroke(s, Transform::identity())?;
                            with_blend(&mut surface, s, |surf| {
                                surf.push_transform(&tf);
                                surf.set_fill(None);
                                surf.set_stroke(Some(stroke));
                                surf.draw_path(&rect);
                                surf.pop();
                                Ok(())
                            })?;
                        }
                    }
                    Operation::ClearRect([x, y, w, h]) => {
                        // PDF 纸张无透明挖洞操作，clearRect 按不透明白纸擦除。
                        if let Some(rect) = rect_path(*x, *y, *w, *h) {
                            surface.push_transform(&tf);
                            surface.set_fill(Some(Fill {
                                paint: rgb::Color::white().into(),
                                opacity: NormalizedF32::ONE,
                                rule: FillRule::NonZero,
                            }));
                            surface.set_stroke(None);
                            surface.draw_path(&rect);
                            surface.pop();
                        }
                    }
                    Operation::FillText(value, x, y, max_w) => {
                        let fill = build_fill(s, Rule::Nonzero, Transform::identity())?;
                        with_blend(&mut surface, s, |surf| {
                            surf.push_transform(&tf);
                            let res = text.draw(surf, s, value, *x, *y, *max_w, Some(&fill), None);
                            surf.pop();
                            res
                        })?;
                    }
                    Operation::StrokeText(value, x, y, max_w) => {
                        let stroke = build_stroke(s, Transform::identity())?;
                        with_blend(&mut surface, s, |surf| {
                            surf.push_transform(&tf);
                            let res =
                                text.draw(surf, s, value, *x, *y, *max_w, None, Some(&stroke));
                            surf.pop();
                            res
                        })?;
                    }
                    Operation::DrawImage(value, args) => {
                        with_blend(&mut surface, s, |surf| {
                            draw_image(surf, value, *args, tf, s.alpha)
                        })?;
                    }
                    Operation::Save | Operation::Restore => unreachable!(),
                }
                Ok(())
            })();
            step.with_context(|| format!("command {index}"))?;
        }
        Ok(())
    })();

    // 无论成功或中途出错，都先清空剩余 clip 栈，避免 Surface::drop 断言失败。
    while let Some(count) = clip_stack.pop() {
        for _ in 0..count {
            surface.pop();
        }
    }
    surface.finish();
    page.finish();
    render_result
}
