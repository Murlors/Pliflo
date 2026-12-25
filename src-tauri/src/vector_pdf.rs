use crate::{checked_render_session, parsed_request_header, request_header};
use canvas_pdf_replay::{
    decode_recording,
    protocol::{Input, Manifest, Page},
    render_input_cancellable, RenderOptions,
};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
};

/// 页命令通过 raw IPC 落盘；不接受前端提供的文件路径或清单。
#[tauri::command]
pub(crate) async fn append_vector_pdf_page(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let session = request_header(&request, "x-pliflo-session")?.to_owned();
    let index: usize = parsed_request_header(&request, "x-pliflo-index")?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        _ => return Err("Expected binary page IPC".into()),
    };
    if session.is_empty()
        || !session
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'-')
    {
        return Err("Invalid render session identifier".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = crate::rendered_root().join(session);
        let dir = checked_render_session(path.to_str().ok_or("Invalid render path")?)?;
        append_page(&dir, index, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn append_page(dir: &Path, index: usize, bytes: &[u8]) -> Result<(), String> {
    if index >= 100_000 || bytes.len() > 256 * 1024 * 1024 {
        return Err("Page exceeds render limits".into());
    }
    if dir.join("cancelled").exists() {
        return Err("Rendering cancelled".into());
    }
    if index > 0 && !dir.join(format!("page-{:06}.ccp", index - 1)).is_file() {
        return Err("Page out of order".into());
    }
    // decode_recording 已对 CCP1/CCP2 完成完整校验，纯 JSON 再补一次 validate。
    let page = decode_recording(bytes).map_err(|error| format!("Invalid page: {error:#}"))?;
    if !bytes.starts_with(b"CCP1") && !bytes.starts_with(b"CCP2") {
        page.validate()
            .map_err(|error| format!("Invalid page: {error:#}"))?;
    }
    let path = dir.join(format!("page-{index:06}.ccp"));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    file.write_all(bytes).map_err(|e| e.to_string())?;
    Ok(())
}

const MAX_REPORTED_FONT_FALLBACKS: usize = 16;

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FontFallback {
    pub requested: String,
    pub actual: String,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FinalizeVectorPdfResult {
    pub print_path: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub font_fallbacks: Vec<FontFallback>,
}

fn finish(dir: &Path, count: usize) -> Result<FinalizeVectorPdfResult, String> {
    if count == 0 || count > 100_000 {
        return Err("Invalid page count".into());
    }
    let pages = (0..count)
        .map(|index| {
            let path = dir.join(format!("page-{index:06}.ccp"));
            let actual = path.canonicalize().map_err(|e| e.to_string())?;
            if actual.parent() != Some(dir) {
                return Err("Page outside render session".into());
            }
            Ok(Page::Path(actual))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let output = dir.join("printable.pdf");
    let report = render_input_cancellable(
        Input::Manifest(Manifest { pages }),
        &output,
        &RenderOptions {
            font_diagnostics: true,
            ..Default::default()
        },
        || dir.join("cancelled").exists(),
    )
    .map_err(|error| format!("PDF rendering failed: {error:#}"))?;
    for index in 0..count {
        let _ = fs::remove_file(dir.join(format!("page-{index:06}.ccp")));
    }
    let font_fallbacks = report
        .font_fallbacks
        .into_iter()
        .take(MAX_REPORTED_FONT_FALLBACKS)
        .map(|entry| FontFallback {
            requested: entry.requested,
            actual: entry.actual,
        })
        .collect();
    Ok(FinalizeVectorPdfResult {
        print_path: output.to_string_lossy().into(),
        font_fallbacks,
    })
}

#[tauri::command]
pub(crate) async fn finalize_vector_pdf(
    session: String,
    count: usize,
) -> Result<FinalizeVectorPdfResult, String> {
    let dir = checked_render_session(&session)?;
    tauri::async_runtime::spawn_blocking(move || finish(&dir, count))
        .await
        .map_err(|e| e.to_string())?
}

/// 只设置取消标记；绘图线程结束后再由调用方清理，避免删除仍在使用的文件。
#[tauri::command]
pub(crate) fn cancel_vector_pdf(session: String) -> Result<(), String> {
    let dir = checked_render_session(&session)?;
    fs::write(dir.join("cancelled"), []).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn empty_page(width: u32) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({ "version": 1, "width": width * 2, "height": 1600, "size": {"widthPt":width,"heightPt":800}, "commands":[], "unsupported":[] })).unwrap()
    }
    fn text_page(font: &str, text: &str) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({
            "version": 1,
            "width": 800,
            "height": 1200,
            "size": {"widthPt": 400, "heightPt": 600},
            "commands": [{
                "op": "fillText",
                "args": [text, 24, 48],
                "state": {
                    "matrix": [1, 0, 0, 1, 0, 0],
                    "fill": "#000000",
                    "stroke": "#000000",
                    "alpha": 1,
                    "lineWidth": 1,
                    "lineCap": "butt",
                    "lineJoin": "miter",
                    "miterLimit": 10,
                    "dash": [],
                    "dashOffset": 0,
                    "font": font,
                    "baseline": "alphabetic",
                    "align": "start",
                    "composite": "source-over",
                    "shadowBlur": 0,
                    "shadowOffsetX": 0,
                    "shadowOffsetY": 0,
                    "shadowColor": "rgba(0, 0, 0, 0)"
                }
            }],
            "unsupported": []
        }))
        .unwrap()
    }
    #[test]
    fn session_order_dimensions_overwrite_and_cancellation() {
        let dir = crate::create_rendered_dir()
            .unwrap()
            .canonicalize()
            .unwrap();
        let root = super::super::rendered_root();
        assert!(crate::checked_render_session(root.to_str().unwrap()).is_err());
        assert!(append_page(&dir, 1, &empty_page(400)).is_err());
        append_page(&dir, 0, &empty_page(400)).unwrap();
        assert!(append_page(&dir, 0, &empty_page(500)).is_err());
        append_page(&dir, 1, &empty_page(600)).unwrap();
        let output = finish(&dir, 2).unwrap();
        assert!(output.font_fallbacks.is_empty());
        let pdf = lopdf::Document::load(&output.print_path).unwrap();
        assert_eq!(pdf.get_pages().len(), 2);
        for (id, expected) in pdf.get_pages().values().zip([400i64, 600]) {
            let page = pdf.get_object(*id).unwrap().as_dict().unwrap();
            let actual = match &page.get(b"MediaBox").unwrap().as_array().unwrap()[2] {
                lopdf::Object::Integer(i) => *i,
                lopdf::Object::Real(f) => f.round() as i64,
                _ => panic!("unexpected MediaBox value"),
            };
            assert_eq!(actual, expected);
        }
        assert!(!dir.join("page-000000.ccp").exists());
        assert!(finish(&dir, 2).is_err());
        fs::remove_dir_all(&dir).unwrap();
        let dir = crate::create_rendered_dir()
            .unwrap()
            .canonicalize()
            .unwrap();
        append_page(&dir, 0, &empty_page(400)).unwrap();
        fs::write(dir.join("cancelled"), []).unwrap();
        assert!(append_page(&dir, 1, &empty_page(400)).is_err());
        assert!(finish(&dir, 1).is_err());
        assert!(!dir.join("printable.pdf").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn reports_missing_font_fallbacks_and_skips_generic_families() {
        let dir = crate::create_rendered_dir()
            .unwrap()
            .canonicalize()
            .unwrap();
        append_page(
            &dir,
            0,
            &text_page(
                "14px \"Pliflo Nonexistent Corporate Sans\", sans-serif",
                "Hello 123",
            ),
        )
        .unwrap();
        append_page(&dir, 1, &text_page("14px sans-serif", "Generic text")).unwrap();
        let result = finish(&dir, 2).unwrap();
        assert_eq!(result.font_fallbacks.len(), 1);
        assert_eq!(
            result.font_fallbacks[0].requested,
            "Pliflo Nonexistent Corporate Sans"
        );
        assert!(!result.font_fallbacks[0].actual.is_empty());
        assert_ne!(
            result.font_fallbacks[0].actual,
            "Pliflo Nonexistent Corporate Sans"
        );
        fs::remove_dir_all(&dir).unwrap();
    }
}
