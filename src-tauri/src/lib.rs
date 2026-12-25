#[cfg(any(target_os = "macos", test))]
mod macos_print;
mod native_docs;
mod print_status;
mod vector_pdf;
#[cfg(target_os = "windows")]
mod windows_pdf;
#[cfg(target_os = "windows")]
mod windows_print;

#[cfg(any(target_os = "macos", test))]
pub(crate) use macos_print::print_job_destination;
use print_status::{get_print_job_status, get_printer_status};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

static ARTIFACT_COUNTER: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PdfInfo {
    path: String,
    name: String,
    size_bytes: u64,
    pages: Option<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrinterInfo {
    pub name: String,
    pub is_default: bool,
    pub state: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrinterOption {
    pub value: String,
    pub label: String,
    pub is_default: bool,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrinterCapabilities {
    pub media: Vec<PrinterOption>,
    pub trays: Vec<PrinterOption>,
    pub qualities: Vec<PrinterOption>,
    pub supports_duplex: bool,
    pub supports_color: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrintSettings {
    pub copies: u32,
    #[serde(default = "default_true")]
    pub collate: bool,
    pub duplex: String,
    pub color: String,
    pub orientation: String,
    pub media: String,
    pub scale: String,
    pub page_range: String,
    pub pages_per_sheet: u8,
    pub reverse: bool,
    pub page_set: String,
    pub tray: String,
    pub quality: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SubmitResult {
    pub job_id: String,
    pub raw: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileInfo {
    path: String,
    name: String,
    size_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    inspection_error: Option<String>,
}

pub(crate) fn rendered_root() -> PathBuf {
    std::env::temp_dir().join("pliflo-rendered")
}

pub(crate) fn create_rendered_dir() -> Result<PathBuf, String> {
    let root = rendered_root();
    fs::create_dir_all(&root).map_err(|error| format!("Cannot create render cache: {error}"))?;
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let sequence = ARTIFACT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = root.join(format!("{}-{nanos}-{sequence}", std::process::id()));
    fs::create_dir(&dir).map_err(|error| format!("Cannot create render session: {error}"))?;
    Ok(dir)
}

fn inspect_files_sync(paths: Vec<String>) -> Result<Vec<FileInfo>, String> {
    paths
        .into_iter()
        .map(|path| {
            let file_path = Path::new(&path);
            let metadata = fs::metadata(file_path)
                .map_err(|error| format!("Cannot read {path}: {error}"))
                .and_then(|metadata| {
                    if metadata.is_file() {
                        Ok(metadata)
                    } else {
                        Err(format!("Not a file: {path}"))
                    }
                });
            let name = file_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Document")
                .to_string();
            Ok(FileInfo {
                path,
                name,
                size_bytes: metadata.as_ref().map_or(0, |metadata| metadata.len()),
                inspection_error: metadata.err(),
            })
        })
        .collect()
}

#[tauri::command]
async fn inspect_files(paths: Vec<String>) -> Result<Vec<FileInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_files_sync(paths))
        .await
        .map_err(|e| e.to_string())?
}

fn read_local_file_sync(path: &str) -> Result<Vec<u8>, String> {
    let file_path = Path::new(path);
    let metadata =
        fs::metadata(file_path).map_err(|error| format!("Cannot read {path}: {error}"))?;
    if !metadata.is_file() {
        return Err(format!("Not a file: {path}"));
    }
    fs::read(file_path).map_err(|error| format!("Cannot read {path}: {error}"))
}

#[tauri::command]
async fn read_local_file(path: String) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || read_local_file_sync(&path))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

pub(crate) fn checked_render_session(session: &str) -> Result<PathBuf, String> {
    let root = rendered_root();
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("Cannot access render cache: {error}"))?;
    let canonical_session = PathBuf::from(session)
        .canonicalize()
        .map_err(|error| format!("Cannot access render session: {error}"))?;
    if canonical_session.parent() != Some(canonical_root.as_path()) || !canonical_session.is_dir() {
        return Err("Invalid render session.".to_string());
    }
    Ok(canonical_session)
}

#[tauri::command]
fn begin_printable_pdf() -> Result<String, String> {
    Ok(create_rendered_dir()?.to_string_lossy().to_string())
}

pub(crate) fn request_header<'a>(
    request: &'a tauri::ipc::Request<'_>,
    name: &str,
) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .ok_or_else(|| format!("Missing render page header: {name}"))?
        .to_str()
        .map_err(|_| format!("Invalid render page header: {name}"))
}

pub(crate) fn parsed_request_header<T>(
    request: &tauri::ipc::Request<'_>,
    name: &str,
) -> Result<T, String>
where
    T: std::str::FromStr,
{
    request_header(request, name)?
        .parse()
        .map_err(|_| format!("Invalid render page header: {name}"))
}

#[tauri::command]
fn cleanup_render_session(session: String) -> Result<(), String> {
    let dir = checked_render_session(&session)?;
    fs::remove_dir_all(dir).map_err(|error| format!("Cannot remove render session: {error}"))
}

#[tauri::command]
fn cleanup_printable_pdf(path: String) -> Result<(), String> {
    let candidate = PathBuf::from(path);
    if candidate.file_name().and_then(|name| name.to_str()) != Some("printable.pdf") {
        return Err("Not a generated printable artifact".into());
    }
    let parent = candidate.parent().ok_or("Invalid artifact path")?;
    if !parent.exists() {
        return Ok(());
    }
    let session = checked_render_session(parent.to_str().ok_or("Invalid artifact path")?)?;
    // Windows 下预览占用文件时会拒绝删除，直接返回错误以便上层有限次重试。
    fs::remove_dir_all(session).map_err(|error| format!("Cannot remove render session: {error}"))
}

#[tauri::command]
fn cleanup_stale_printable_pdfs() -> Result<(), String> {
    let root = rendered_root();
    let Ok(entries) = fs::read_dir(&root) else {
        return Ok(());
    };
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(48 * 60 * 60))
        .unwrap_or(UNIX_EPOCH);
    for entry in entries.flatten() {
        let path = entry.path();
        let modified = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .unwrap_or(SystemTime::now());
        if modified < cutoff {
            let _ = fs::remove_dir_all(path);
        }
    }
    Ok(())
}

pub(crate) fn normalize_page_range(raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }

    let mut normalized = Vec::new();
    for part in trimmed.split(',') {
        let part = part.trim();
        if part.is_empty() {
            return Err("Page range contains an empty segment.".to_string());
        }

        if let Some((start, end)) = part.split_once('-') {
            if end.contains('-') {
                return Err("Page range contains an invalid interval.".to_string());
            }
            let start = start
                .trim()
                .parse::<u32>()
                .map_err(|_| "Page range must use page numbers such as 1-3,5.".to_string())?;
            let end = end
                .trim()
                .parse::<u32>()
                .map_err(|_| "Page range must use page numbers such as 1-3,5.".to_string())?;
            if start == 0 || end == 0 || start > end {
                return Err("Page range must contain positive, ascending page numbers.".to_string());
            }
            normalized.push(format!("{start}-{end}"));
        } else {
            let page = part
                .parse::<u32>()
                .map_err(|_| "Page range must use page numbers such as 1-3,5.".to_string())?;
            if page == 0 {
                return Err("Page numbers start at 1.".to_string());
            }
            normalized.push(page.to_string());
        }
    }

    Ok(Some(normalized.join(",")))
}

/// macOS 上直接通过 CoreGraphics 读取 PDF 页数与加密状态，避免将整份大 PDF 载入内存。
#[cfg(target_os = "macos")]
fn count_pdf_pages(file_path: &Path) -> Result<usize, String> {
    use std::ffi::c_void;
    use std::os::unix::ffi::OsStrExt;

    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFURLCreateFromFileSystemRepresentation(
            allocator: *const c_void,
            buffer: *const u8,
            buf_len: isize,
            is_directory: u8,
        ) -> *const c_void;
        fn CFRelease(cf: *const c_void);
    }
    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGPDFDocumentCreateWithURL(url: *const c_void) -> *const c_void;
        fn CGPDFDocumentRelease(doc: *const c_void);
        fn CGPDFDocumentIsEncrypted(doc: *const c_void) -> u8;
        fn CGPDFDocumentIsUnlocked(doc: *const c_void) -> u8;
        fn CGPDFDocumentGetNumberOfPages(doc: *const c_void) -> usize;
    }

    let path_bytes = file_path.as_os_str().as_bytes();
    let url = unsafe {
        CFURLCreateFromFileSystemRepresentation(
            std::ptr::null(),
            path_bytes.as_ptr(),
            path_bytes.len() as isize,
            0,
        )
    };
    if url.is_null() {
        return Err(format!("Cannot parse PDF {}", file_path.display()));
    }
    let doc = unsafe { CGPDFDocumentCreateWithURL(url) };
    unsafe { CFRelease(url) };
    if doc.is_null() {
        return Err(format!("Cannot parse PDF {}", file_path.display()));
    }
    let encrypted = unsafe { CGPDFDocumentIsEncrypted(doc) != 0 };
    let unlocked = unsafe { CGPDFDocumentIsUnlocked(doc) != 0 };
    let count = unsafe { CGPDFDocumentGetNumberOfPages(doc) };
    unsafe { CGPDFDocumentRelease(doc) };
    if encrypted && !unlocked {
        return Err(format!(
            "Password-protected PDF is not supported: {}",
            file_path.display()
        ));
    }
    if count == 0 {
        return Err(format!(
            "PDF has no readable pages: {}",
            file_path.display()
        ));
    }
    Ok(count)
}

#[cfg(not(target_os = "macos"))]
fn count_pdf_pages(file_path: &Path) -> Result<usize, String> {
    let document = lopdf::Document::load(file_path)
        .map_err(|error| format!("Cannot parse PDF {}: {error}", file_path.display()))?;
    if document.is_encrypted() {
        return Err(format!(
            "Password-protected PDF is not supported: {}",
            file_path.display()
        ));
    }
    let count = document.get_pages().len();
    if count == 0 {
        return Err(format!(
            "PDF has no readable pages: {}",
            file_path.display()
        ));
    }
    Ok(count)
}

fn inspect_pdfs_sync(paths: Vec<String>) -> Result<Vec<PdfInfo>, String> {
    paths
        .into_iter()
        .map(|path| {
            let file_path = Path::new(&path);
            if file_path
                .extension()
                .and_then(|ext| ext.to_str())
                .map(|ext| ext.eq_ignore_ascii_case("pdf"))
                != Some(true)
            {
                return Err(format!("Not a PDF: {path}"));
            }
            let metadata =
                fs::metadata(file_path).map_err(|error| format!("Cannot read {path}: {error}"))?;
            let count = count_pdf_pages(file_path)?;
            let name = file_path
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Document.pdf")
                .to_string();
            Ok(PdfInfo {
                path,
                name,
                size_bytes: metadata.len(),
                pages: Some(count),
            })
        })
        .collect()
}

#[tauri::command]
async fn inspect_pdfs(paths: Vec<String>) -> Result<Vec<PdfInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_pdfs_sync(paths))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    tauri::async_runtime::spawn_blocking(macos_print::list)
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
#[tauri::command]
async fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    tauri::async_runtime::spawn_blocking(windows_print::list)
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    Err("Printer discovery is implemented for macOS in this release.".to_string())
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn get_printer_capabilities(printer: String) -> Result<PrinterCapabilities, String> {
    tauri::async_runtime::spawn_blocking(move || macos_print::capabilities(&printer))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
#[tauri::command]
async fn get_printer_capabilities(printer: String) -> Result<PrinterCapabilities, String> {
    tauri::async_runtime::spawn_blocking(move || windows_print::capabilities(&printer))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
fn get_printer_capabilities(_printer: String) -> Result<PrinterCapabilities, String> {
    Ok(PrinterCapabilities::default())
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn submit_print_job(
    path: String,
    printer: String,
    settings: PrintSettings,
) -> Result<SubmitResult, String> {
    tauri::async_runtime::spawn_blocking(move || macos_print::submit(&path, &printer, &settings))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
#[tauri::command]
async fn submit_print_job(
    path: String,
    printer: String,
    settings: PrintSettings,
) -> Result<SubmitResult, String> {
    tauri::async_runtime::spawn_blocking(move || windows_print::submit(path, printer, settings))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
fn submit_print_job(
    path: String,
    printer: String,
    settings: PrintSettings,
) -> Result<SubmitResult, String> {
    let _ = (path, printer, settings);
    Err("PDF print submission is not yet enabled on this platform.".to_string())
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn cancel_print_job(job_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || macos_print::cancel(&job_id))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(target_os = "windows")]
#[tauri::command]
async fn cancel_print_job(job_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || windows_print::cancel(&job_id))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[tauri::command]
fn cancel_print_job(job_id: String) -> Result<(), String> {
    let _ = job_id;
    Err("Job cancellation is implemented for macOS in this release.".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .on_window_event(|window, event| {
            #[cfg(target_os = "windows")]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if windows_print::is_spooling() {
                    use tauri::Emitter;
                    api.prevent_close();
                    let _ = window.emit("print-spooling-close-blocked", ());
                }
            }
            #[cfg(not(target_os = "windows"))]
            let _ = (window, event);
        })
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            inspect_files,
            read_local_file,
            inspect_pdfs,
            begin_printable_pdf,
            vector_pdf::append_vector_pdf_page,
            vector_pdf::finalize_vector_pdf,
            vector_pdf::cancel_vector_pdf,
            native_docs::render_image_pdf,
            native_docs::render_markdown_pdf,
            cleanup_render_session,
            cleanup_printable_pdf,
            cleanup_stale_printable_pdfs,
            list_printers,
            get_printer_capabilities,
            submit_print_job,
            get_print_job_status,
            get_printer_status,
            cancel_print_job
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pliflo");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn damaged_pdf_is_rejected_without_modifying_source() {
        let dir = create_rendered_dir().unwrap();
        let path = dir.join("broken.pdf");
        let bytes = b"%PDF-1.7\nsynthetic invalid PDF";
        fs::write(&path, bytes).unwrap();
        assert!(inspect_pdfs_sync(vec![path.to_string_lossy().into()]).is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        cleanup_render_session(dir.to_string_lossy().into()).unwrap();
    }

    #[test]
    fn missing_input_does_not_abort_other_files() {
        let dir = create_rendered_dir().unwrap();
        let source = dir.join("中文 source.md");
        fs::write(&source, "synthetic source").unwrap();
        let paths = [dir.join("missing.docx"), source.clone(), dir.clone()];
        let result = inspect_files_sync(
            paths
                .iter()
                .map(|path| path.to_string_lossy().into())
                .collect(),
        )
        .unwrap();
        assert_eq!(result.len(), 3);
        assert!(result[0].inspection_error.is_some());
        assert!(result[1].inspection_error.is_none());
        assert_eq!(result[1].size_bytes, 16);
        assert!(result[2].inspection_error.is_some());
        assert_eq!(fs::read_to_string(source).unwrap(), "synthetic source");
        cleanup_render_session(dir.to_string_lossy().into()).unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn windows_long_paths_locked_files_and_cleanup_retry() {
        use std::os::windows::fs::OpenOptionsExt;
        let root = create_rendered_dir().unwrap();
        let mut nested = root.clone();
        for _ in 0..12 {
            nested.push("中文 user name with spaces");
        }
        fs::create_dir_all(&nested).unwrap();
        let source = nested.join("source 原始.md");
        assert!(source.as_os_str().len() > 260);
        fs::write(&source, "unchanged source").unwrap();
        assert!(read_local_file_sync(&source.to_string_lossy()).is_ok());
        let locked = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&source)
            .unwrap();
        assert!(read_local_file_sync(&source.to_string_lossy()).is_err());
        drop(locked);
        assert_eq!(fs::read_to_string(&source).unwrap(), "unchanged source");
        assert!(cleanup_printable_pdf(source.to_string_lossy().into()).is_err());
        let generated = create_rendered_dir().unwrap();
        let pdf = generated.join("printable.pdf");
        fs::write(&pdf, "synthetic artifact").unwrap();
        let locked = fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&pdf)
            .unwrap();
        assert!(cleanup_printable_pdf(pdf.to_string_lossy().into()).is_err());
        assert!(pdf.exists());
        drop(locked);
        cleanup_printable_pdf(pdf.to_string_lossy().into()).unwrap();
        assert!(!generated.exists());
        assert_eq!(fs::read_to_string(&source).unwrap(), "unchanged source");
        cleanup_render_session(root.to_string_lossy().into()).unwrap();
    }

    #[test]
    fn validates_and_normalizes_page_ranges_before_submission() {
        assert_eq!(
            normalize_page_range(" 1 - 3, 5 ").unwrap().as_deref(),
            Some("1-3,5")
        );
        assert_eq!(normalize_page_range("   ").unwrap(), None);
        assert!(normalize_page_range("0").is_err());
        assert!(normalize_page_range("3-1").is_err());
        assert!(normalize_page_range("1,,3").is_err());
        assert!(normalize_page_range("1--3").is_err());
    }
}
