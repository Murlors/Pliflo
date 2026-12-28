//! 原生 Rust 图片直出 PDF 与 Markdown 排版 PDF（基于 pulldown-cmark + parley + krilla）。
//! 跳过 WebView/DOM/Canvas 往返，在后台线程毫秒级产出可搜索矢量 PDF。
mod image;
mod markdown;

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
};

use anyhow::{Context, Result};
use serde::Serialize;

pub(crate) const A4_WIDTH_PT: f32 = 595.28;
pub(crate) const A4_HEIGHT_PT: f32 = 841.89;
pub(crate) const MAX_IMAGE_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativePdfResult {
    pub print_path: String,
    pub pages: usize,
}

pub(crate) fn write_pdf_artifact(dir: &Path, pdf_bytes: &[u8]) -> Result<String> {
    let output = dir.join("printable.pdf");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&output)
        .with_context(|| format!("Cannot create {}", output.display()))?;
    file.write_all(pdf_bytes)
        .context("Cannot write PDF output")?;
    file.sync_all().context("Cannot flush PDF output")?;
    Ok(output.to_string_lossy().into_owned())
}

async fn render_in_session<F>(render: F) -> Result<NativePdfResult, String>
where
    F: FnOnce(&Path) -> Result<NativePdfResult> + Send + 'static,
{
    crate::run_blocking(move || {
        let dir = crate::create_rendered_dir()?;
        match render(&dir) {
            Ok(ok) => Ok(ok),
            Err(err) => {
                let _ = fs::remove_dir_all(&dir);
                Err(format!("{err:#}"))
            }
        }
    })
    .await
}

#[tauri::command]
pub(crate) async fn render_image_pdf(
    path: String,
    sizing: String,
) -> Result<NativePdfResult, String> {
    render_in_session(move |dir| image::render_image_to_session(Path::new(&path), &sizing, dir))
        .await
}

#[tauri::command]
pub(crate) async fn render_markdown_pdf(
    path: String,
    density: Option<String>,
) -> Result<NativePdfResult, String> {
    render_in_session(move |dir| {
        let compact = density.as_deref() == Some("compact");
        markdown::render_markdown_to_session(Path::new(&path), compact, dir)
    })
    .await
}
