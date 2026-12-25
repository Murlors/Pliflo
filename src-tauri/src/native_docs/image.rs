//! 原生 Rust 图片直出 PDF（PNG/JPEG/GIF/WebP 零重编码 + 无压缩 24/32 位 BMP）。
use std::{fs, path::Path};

use anyhow::{bail, ensure, Context, Result};
use canvas_pdf_replay::krilla::{
    color::rgb,
    geom::{PathBuilder, Rect, Size, Transform},
    image::Image as KrillaImage,
    num::NormalizedF32,
    page::PageSettings,
    paint::{Fill, FillRule},
    Data, Document,
};

use super::{write_pdf_artifact, NativePdfResult, A4_HEIGHT_PT, A4_WIDTH_PT, MAX_IMAGE_BYTES};

/// 解码常见图片格式（PNG / JPEG / GIF / WebP 原生零转码嵌入；BMP 解码为 RGBA8）。
pub(super) fn decode_image_bytes(bytes: Vec<u8>, ext_hint: Option<&str>) -> Result<KrillaImage> {
    ensure!(
        !bytes.is_empty() && bytes.len() as u64 <= MAX_IMAGE_BYTES,
        "Image file is empty or exceeds 128 MiB limit"
    );
    let ext = ext_hint.unwrap_or("").to_ascii_lowercase();
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") || ext == "png" {
        return KrillaImage::from_png(Data::from(bytes), true)
            .map_err(|e| anyhow::anyhow!("Invalid PNG image: {e}"));
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) || matches!(ext.as_str(), "jpg" | "jpeg") {
        return KrillaImage::from_jpeg(Data::from(bytes), true)
            .map_err(|e| anyhow::anyhow!("Invalid JPEG image: {e}"));
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") || ext == "gif" {
        return KrillaImage::from_gif(Data::from(bytes), true)
            .map_err(|e| anyhow::anyhow!("Invalid GIF image: {e}"));
    }
    if (bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP") || ext == "webp" {
        return KrillaImage::from_webp(Data::from(bytes), true)
            .map_err(|e| anyhow::anyhow!("Invalid WebP image: {e}"));
    }
    if bytes.starts_with(b"BM") || ext == "bmp" {
        return decode_uncompressed_bmp(&bytes);
    }
    bail!("Unsupported image format")
}

/// 精简无压缩 24/32 位 BMP 解码器，免去引入大型图像编解码依赖。
fn decode_uncompressed_bmp(bytes: &[u8]) -> Result<KrillaImage> {
    ensure!(
        bytes.len() >= 54 && &bytes[..2] == b"BM",
        "Invalid BMP header"
    );
    let data_offset = u32::from_le_bytes(bytes[10..14].try_into()?) as usize;
    let dib_size = u32::from_le_bytes(bytes[14..18].try_into()?);
    ensure!(dib_size >= 40, "Unsupported BMP DIB header");
    let width = i32::from_le_bytes(bytes[18..22].try_into()?);
    let raw_height = i32::from_le_bytes(bytes[22..26].try_into()?);
    let planes = u16::from_le_bytes(bytes[26..28].try_into()?);
    let bpp = u16::from_le_bytes(bytes[28..30].try_into()?);
    let compression = u32::from_le_bytes(bytes[30..34].try_into()?);
    ensure!(
        width > 0 && raw_height != 0 && planes == 1 && (bpp == 24 || bpp == 32),
        "Only 24-bit and 32-bit BMP images are supported"
    );
    ensure!(
        compression == 0 || (compression == 3 && bpp == 32),
        "Compressed BMP images are not supported"
    );
    let w = width as u32;
    let h = raw_height.unsigned_abs();
    ensure!(
        u64::from(w) * u64::from(h) <= 64_000_000,
        "BMP exceeds 64 million pixel limit"
    );
    let bytes_per_pixel = usize::from(bpp / 8);
    let row_stride = ((w as usize) * bytes_per_pixel).div_ceil(4) * 4;
    ensure!(
        data_offset.saturating_add(row_stride.saturating_mul(h as usize)) <= bytes.len(),
        "Truncated BMP pixel data"
    );
    let top_down = raw_height < 0;
    let mut rgba = vec![0u8; (w as usize) * (h as usize) * 4];
    for row in 0..(h as usize) {
        let src_row = if top_down {
            row
        } else {
            (h as usize) - 1 - row
        };
        let src_start = data_offset + src_row * row_stride;
        let dst_start = row * (w as usize) * 4;
        for col in 0..(w as usize) {
            let s = src_start + col * bytes_per_pixel;
            let d = dst_start + col * 4;
            rgba[d] = bytes[s + 2];
            rgba[d + 1] = bytes[s + 1];
            rgba[d + 2] = bytes[s];
            rgba[d + 3] = if bytes_per_pixel == 4 {
                bytes[s + 3]
            } else {
                255
            };
        }
    }
    Ok(KrillaImage::from_rgba8(rgba, w, h))
}

pub(crate) fn render_image_to_session(
    source_path: &Path,
    sizing: &str,
    session_dir: &Path,
) -> Result<NativePdfResult> {
    let meta = fs::metadata(source_path)
        .with_context(|| format!("Cannot read {}", source_path.display()))?;
    ensure!(meta.is_file(), "Not a file: {}", source_path.display());
    ensure!(meta.len() <= MAX_IMAGE_BYTES, "Image exceeds 128 MiB limit");
    let bytes =
        fs::read(source_path).with_context(|| format!("Cannot read {}", source_path.display()))?;
    let ext = source_path.extension().and_then(|s| s.to_str());
    let image = decode_image_bytes(bytes, ext)?;
    let (img_w, img_h) = image.size();
    ensure!(img_w > 0 && img_h > 0, "Image has zero dimensions");

    let (page_w, page_h) = if img_w > img_h {
        (A4_HEIGHT_PT, A4_WIDTH_PT)
    } else {
        (A4_WIDTH_PT, A4_HEIGHT_PT)
    };
    let margin = 36.0_f32;
    let avail_w = page_w - margin * 2.0;
    let avail_h = page_h - margin * 2.0;
    // 与原 96 CSS DPI 实际尺寸语义一致（72 pt / 96 px = 0.75 pt/px）。
    let desired_w = (img_w as f32) * (72.0 / 96.0);
    let desired_h = (img_h as f32) * (72.0 / 96.0);
    let fit_scale = (avail_w / desired_w).min(avail_h / desired_h);
    let scale = if sizing == "actual" {
        fit_scale.min(1.0)
    } else {
        fit_scale
    };
    let draw_w = desired_w * scale;
    let draw_h = desired_h * scale;
    let x = (page_w - draw_w) * 0.5;
    let y = (page_h - draw_h) * 0.5;

    let mut document = Document::new();
    let settings = PageSettings::from_wh(page_w, page_h).context("Invalid page dimensions")?;
    let mut page = document.start_page_with(settings);
    let mut surface = page.surface();
    let mut bg = PathBuilder::new();
    bg.push_rect(Rect::from_xywh(0.0, 0.0, page_w, page_h).unwrap());
    if let Some(bg_path) = bg.finish() {
        surface.set_fill(Some(Fill {
            paint: rgb::Color::white().into(),
            opacity: NormalizedF32::ONE,
            rule: FillRule::NonZero,
        }));
        surface.set_stroke(None);
        surface.draw_path(&bg_path);
    }
    if let Some(size) = Size::from_wh(draw_w, draw_h) {
        surface.push_transform(&Transform::from_translate(x, y));
        surface.draw_image(image, size);
        surface.pop();
    }
    surface.finish();
    page.finish();

    let pdf_bytes = document
        .finish()
        .map_err(|e| anyhow::anyhow!("PDF serialization failed: {e:?}"))?;
    let print_path = write_pdf_artifact(session_dir, &pdf_bytes)?;
    Ok(NativePdfResult {
        print_path,
        pages: 1,
    })
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use tempfile::tempdir;

    pub(crate) const RED_2X2_PNG: &[u8] = &[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x02, 0x00, 0x00, 0x00, 0xfd,
        0xd4, 0x9a, 0x73, 0x00, 0x00, 0x00, 0x10, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0xf8,
        0xcf, 0xc0, 0x00, 0x44, 0x0c, 0x10, 0x0a, 0x00, 0x1f, 0xee, 0x03, 0xfd, 0x8b, 0x5f, 0x14,
        0xd4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ];

    #[test]
    fn native_image_pdf_renders_png_and_bmp() {
        let dir = tempdir().unwrap();
        let png_path = dir.path().join("sample.png");
        fs::write(&png_path, RED_2X2_PNG).unwrap();
        let out_dir = dir.path().join("out-png");
        fs::create_dir(&out_dir).unwrap();
        let res = render_image_to_session(&png_path, "fit", &out_dir).unwrap();
        assert_eq!(res.pages, 1);
        let pdf = lopdf::Document::load(&res.print_path).unwrap();
        assert_eq!(pdf.get_pages().len(), 1);

        let mut bmp = vec![0u8; 54 + 16];
        bmp[0..2].copy_from_slice(b"BM");
        bmp[2..6].copy_from_slice(&(70u32).to_le_bytes());
        bmp[10..14].copy_from_slice(&(54u32).to_le_bytes());
        bmp[14..18].copy_from_slice(&(40u32).to_le_bytes());
        bmp[18..22].copy_from_slice(&(2i32).to_le_bytes());
        bmp[22..26].copy_from_slice(&(2i32).to_le_bytes());
        bmp[26..28].copy_from_slice(&(1u16).to_le_bytes());
        bmp[28..30].copy_from_slice(&(24u16).to_le_bytes());
        let bmp_path = dir.path().join("sample.bmp");
        fs::write(&bmp_path, &bmp).unwrap();
        let out_bmp = dir.path().join("out-bmp");
        fs::create_dir(&out_bmp).unwrap();
        let bmp_res = render_image_to_session(&bmp_path, "actual", &out_bmp).unwrap();
        assert_eq!(bmp_res.pages, 1);
    }
}
