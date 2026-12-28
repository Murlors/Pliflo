# Pliflo

English | [简体中文](README.zh-CN.md)

<p align="center">
  <img src="src-tauri/icons/pliflo.svg" width="112" alt="Pliflo icon" />
</p>

<p align="center">
  A lightweight desktop workspace for batch-printing local documents with clear per-file control.
</p>

Pliflo is a local-first document batch printing app built with **Tauri 2 + React + TypeScript + Vite+**. It is designed for people who regularly print groups of PDFs, Office documents, Markdown files and images and want a faster workflow than opening and configuring every document one by one.

The supported platform is **macOS**. **Windows 11 x64 preview** packages provide
MSVC native packaging, local DirectWrite fonts and PDFium/GDI submission, tracking and cancellation.
Initial Microsoft Print to PDF submission, status tracking and cancellation have been validated; physical printer output remains unverified. See [Windows development and validation](WINDOWS.md)
for build requirements and acceptance gates; Windows remains experimental.

## Download and install

Download the appropriate package from [GitHub Releases](https://github.com/Murlors/Pliflo/releases):

- Apple Silicon: choose `aarch64.dmg`.
- Intel: choose `x64.dmg`.
- Windows 11 x64 preview: choose `x64-setup.exe` to install, or `x64-portable.exe`
  to launch without installation. These packages are unsigned. The installer
  downloads WebView2 if missing; the portable app requires it to be installed.

Open the DMG and drag Pliflo into Applications. Configure your printer in macOS
before using the app. Starting with v2.0.0, release packages bundle zero
external dynamic libraries and declare macOS 11.0 as their minimum version;
consult each release for its actual requirement. Builds are ad-hoc signed and
not notarized unless release signing is configured.

If macOS blocks the first launch with _"Apple could not verify Pliflo.app"_, drag
`Pliflo.app` into `Applications` first, then do either of the following once:

1. **System Settings (recommended):** click **Done** on the alert → open **System
   Settings → Privacy & Security** → scroll to **Security** → click **Open Anyway**.
2. **Terminal:**

   ```bash
   xattr -dr com.apple.quarantine /Applications/Pliflo.app
   ```

## What Pliflo does

- Import PDF, DOCX, PPTX, XLSX, Markdown and common images by file picker or drag and drop.
- Reorder a batch before printing.
- Preview the selected document inside the app using a unified printable representation.
- Apply settings to the whole batch or override an individual file.
- Control copies, page range, paper size, orientation, duplex, color mode, scaling, pages per sheet, reverse order and odd/even pages.
- Expose tray and print-quality controls only when the selected printer reports those capabilities.
- Submit each document as its own print job, so one document does not block configuration or cancellation of the rest of the batch.
- Track queued, submitted, printing, completed, cancelled and failed states separately.
- Keep lightweight local history and optionally restore an unfinished batch.
- Review each file's sides, tray, copies and page settings before submission. Batch changes apply to unsubmitted files and subsequent imports; submitted settings stay read-only.
- Remove files directly from the queue without deleting sources, or requeue failed/cancelled attempts individually and failed files together. Requeueing rebuilds printable artifacts and never automatically submits a new print job.
- Keep printer warnings visible and expand history to inspect submitted settings and system reasons. Older entries without a submission snapshot are explicitly identified.
- Switch between Chinese and English, with system/light/dark appearance modes.

Pliflo does not upload documents or require a server. Inspection, conversion, preview state and print orchestration stay on the local machine.

## Supported document formats

| Format                              | Local preparation strategy                                                                                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PDF                                 | Used directly as the printable document (fast page count via CoreGraphics on macOS, `lopdf` elsewhere)                                                                      |
| DOCX / DOC                          | Parsed and paginated locally with `@silurus/ooxml` (plus legacy Office plugin), then rendered to a temporary vector PDF                                                     |
| PPTX / PPT                          | Slides rendered locally with `@silurus/ooxml` (plus legacy Office plugin), preserving slide page size in the temp PDF                                                       |
| XLSX / XLS                          | Worksheets rendered locally with `@silurus/ooxml`; Pliflo provides sheet selection, fit-width/fit-page/100% scaling, orientation and header toggles (`src/lib/xlsx-fit.ts`) |
| Markdown                            | Rendered natively in Rust (`pulldown-cmark` + `parley` + `krilla`) with inline styles, multi-page code blocks, tables, local images and density toggle                      |
| PNG / JPG / JPEG / WebP / GIF / BMP | Rendered natively in Rust (`krilla`: zero-reencode PNG/JPEG/GIF/WebP + 24/32-bit BMP) with fit-page or actual-size (96 DPI) behavior                                        |

Office formats use **source file → WebView layout (`@silurus/ooxml`) → Canvas recording (`@pliflo/canvas-recorder`) → pure-Rust `canvas-pdf-replay` (`krilla` + `parley`) → temporary PDF → preview/settings/queue/CUPS**. Markdown and image files bypass WebView layout entirely and render directly to temporary PDFs in Rust (`src-tauri/src/native_docs/`). Pages and embedded PNG assets travel through binary IPC and are spooled under the system-temp render directory. Documents are prepared one at a time; superseded/cancelled results are discarded and persisted batches rebuild from their original sources. Native cancellation is checked between pages. Complex drawing operations outside the renderer's supported Canvas subset fail visibly rather than silently dropping content.

XLSX printing is intentionally pragmatic rather than an Excel-compatible print engine: it uses the worksheet used range, supports visible-sheet selection, fit-width, fit-page and 100% scaling, landscape/portrait orientation, optional row/column headers, automatic repetition of frozen header rows, vertical pagination, and column splitting at 100% scale (including horizontal slicing when a single column is wider than the page). Excel-specific print areas, custom repeating print titles and every page-layout feature are not currently reproduced. Image “actual size” uses 96 DPI when reliable physical-density metadata is unavailable.

## Printing model

On macOS, Pliflo submits through CUPS commands and reads structured printer/job status through the system libcups library. Printer capabilities are discovered from the device before printer-specific controls are shown. Queue waiting, held/stopped, processing, cancelled, aborted and system-completed jobs are distinguished. System completion is not independent confirmation of physical output. Local CUPS reports may be cached; generic paper-empty reports do not identify a tray and are displayed as such. A failed status query retains the last report with a visible unavailable-state notice.

There is an intentional distinction between **job submitted** and **printing completed**. A successful submission only means macOS accepted the job; completion is shown after the operating system reports that the job has finished.

During development, do not use the print action for routine testing. The UI, build and printer-discovery paths can be validated without sending a real print job.

## Tech stack

| Area               | Choice                                              |
| ------------------ | --------------------------------------------------- |
| Desktop shell      | Tauri 2                                             |
| UI                 | React 19 + TypeScript                               |
| Frontend toolchain | Vite+                                               |
| Package manager    | Bun                                                 |
| Icons              | Lucide React                                        |
| Office rendering   | `@silurus/ooxml` (+ legacy Office plugin)           |
| PDF & text engine  | Pure-Rust `krilla` + `parley` (`crates/pdf-replay`) |
| Markdown parsing   | `pulldown-cmark` (native Rust)                      |
| Native layer       | Rust                                                |
| macOS printing     | CUPS / `lp`, `lpstat`, `lpoptions`                  |
| Persistence        | Local storage                                       |

The project intentionally avoids a backend, database, heavyweight UI framework and external C/C++ rendering libraries (no Homebrew Cairo/Pango/X11 on macOS, no gvsbuild DLL stack on Windows) to keep the app small and maintenance straightforward.

Office preparation uses public `@silurus/ooxml` entrypoints without build-time monkeypatches. Format parsers, legacy Office plugins and optional render plugins (`tiff`, `chartEx`, `threeD`, `regionMap`, `math`) load lazily only when needed.

Dependency ownership follows the rendering boundary:

- Pliflo owns OOXML, native Markdown/image PDFs, React and the Tauri bridge. The Canvas recorder has no runtime dependencies and does not install a second OOXML engine.
- `crates/pdf-replay` (`canvas-pdf-replay`) is a pure-Rust `krilla` + `parley` renderer for Canvas JSON/CCP1/CCP2 recordings. Pliflo inspects PDFs via CoreGraphics on macOS and `lopdf` on other platforms; replay tests share `lopdf` as a dev dependency.
- `vite` is an alias of the same Vite Plus core used by `vite-plus`, not another bundled engine. UnoCSS, TypeScript and browser regression tools are development dependencies; their transitive packages are not shipped as a Node runtime.
- On macOS, `vp run desktop:build` verifies via `otool -L` that `pliflo` links only Apple system libraries (`/usr/lib/` and `/System/Library/`). On Windows, only the pinned `pdfium.dll` (and VC runtime if required) is bundled alongside `pliflo.exe`.

Inspect JavaScript resolution with `bun pm ls --all`, Rust consumers with
`cargo tree --workspace --duplicates` and `cargo tree --invert <package>`, and
packaged native sizes with the generated native bundle manifest. Lockfile entry
counts and local dependency-cache sizes are not application bundle sizes.

## Development

Requirements:

- macOS for the currently supported native printing path
- Rust 1.96+ toolchain (for `parley 0.14` / `krilla 0.8`; zero external native libraries required)
- Bun 1.5.0
- Tauri 2 system prerequisites

Install dependencies:

```bash
bun install --frozen-lockfile
```

Use `vp run <task>` for the scripts in `package.json`, including desktop packaging.
If `vp` is not on PATH, use `bun x --no-install vp run <task>` with the installed
project version. Bun remains the package manager and runtime for build scripts.

Run the desktop app:

```bash
vp run desktop:dev
```

Run frontend checks and build:

```bash
vp run check
vp run build
```

Build the macOS application and DMG:

```bash
vp run desktop:build
```

Use `vp run desktop:build --app-only` for a local `.app`, or `vp run desktop:build` for an app and DMG. The build script verifies that the macOS binary links only system libraries, derives the minimum macOS version from the binary, bundles third-party notices under `Contents/Resources/third-party`, writes `src-tauri/target/native-bundle-manifest.json`, and verifies the app signature. Bun/Node are build tools, not bundled runtimes. Use this command rather than bare `tauri build` to include notices and signature checks.

Rendering checks (no printing):

The rendering command builds only the workspace renderer CLI, without compiling
the desktop shell. It requires Chromium and Poppler as shown below.

```bash
vp run test:protocol
vp run check:native
vp run test:native
vp run fmt:native
bunx --no-install playwright-core install chromium
brew install poppler
# Use synthetic or locally authorized documents.
vp run test:rendering /absolute/path/report.docx /absolute/path/slides.pptx /absolute/path/workbook.xlsx
# Optional Chromium CPU profiles, saved beside the generated PDFs:
PLIFLO_RENDER_PROFILE=1 vp run test:rendering /absolute/path/workbook.xlsx
# Optional WebKit regression (CPU profiling is Chromium-only):
bunx --no-install playwright-core install webkit
PLIFLO_RENDER_BROWSER=webkit vp run test:rendering /absolute/path/report.docx
```

The test transport sends page buffers as raw HTTP bodies intercepted by Playwright,
not arrays serialized through browser bindings. Reports separate renderer process
time (`nativeMs`) and recording payload size (`recordingBytes`) from total elapsed
time. These are local regression measurements, not packaged-app startup or native
Tauri IPC benchmarks; CPU profiling also adds measurement overhead.
Each render session saves `report.json`, `pdfinfo.txt`, `extracted.txt` and
`fonts.txt` (requested and resolved native fonts) beside the PDF. Generated PDF
page counts are checked against preparation results.
Playwright WebKit is an additional browser check, not the packaged Tauri WKWebView.

DOCX embedded OpenType fonts are transferred once per conversion as binary data (CCP2).
The renderer loads them strictly in-memory on a document-isolated `parley`/`fontique`
collection with platform system-font fallback (CoreText on macOS, DirectWrite on Windows)
and embeds subsets with ToUnicode maps via `krilla`. No document fonts are written to disk
or installed globally. Test the document-font adapter with `vp test run src/lib/document-fonts.test.ts`.

The browser regression runs the actual preparation code with an IPC test transport and the Rust renderer; it does not replace a packaged WKWebView smoke test. The Bun and Cargo workspaces share root lockfiles; protocol changes are checked with both producer and renderer tests. OOXML and format-specific layout are application dependencies, not recorder dependencies. Native binary redistribution also requires the bundled libraries' license notices and source-access obligations; the current packaging manifest is an inventory, not a completed license audit.

## Project structure

```text
src/
  App.tsx            Application orchestration and state
  app/               Shared app types, defaults and localized copy
  components/        Queue, preview, print settings, shared controls and popovers
  hooks/             Stateful queue, printer, polling, modal and shortcut hooks
  lib/               Document preparation, printing estimates and local persistence
  styles/            Tokens, globals and semantic component styles
src-tauri/
  src/lib.rs         Native file/PDF, printer and job-tracking commands
  icons/             Minimal desktop icon set + vector source
  tauri.conf.json    Window, security and bundle configuration
packages/canvas-recorder/  Dependency-free TypeScript recorder and protocol
crates/pdf-replay/         Pure-Rust krilla + parley PDF renderer and CLI
scripts/                   Build, packaging and rendering verification
Cargo.toml                Rust workspace; output remains in src-tauri/target
AGENTS.md            Maintenance rules for future agents and contributors
PRODUCT.md           Product behavior and scope
DESIGN.md            Visual direction and interaction notes
```

## Documentation

- [简体中文](README.zh-CN.md): Chinese setup and usage guide.
- [Contributing](CONTRIBUTING.md): local checks, change scope and releases.
- [Product](PRODUCT.md): product scope, behavior and constraints.
- [Design](DESIGN.md): visual system and interaction rules.
- [Agent guide](AGENTS.md): repository maintenance rules and safety boundaries.
- [Canvas recorder](packages/canvas-recorder/README.md) and [Rust renderer](crates/pdf-replay/README.md): module responsibilities, APIs and supported operations.
- [Third-party notices](THIRD_PARTY_NOTICES.md): dependency attribution and packaging materials.

## Releases

Tags matching `v*` trigger the GitHub Actions release workflow (which can also be dispatched manually on a branch to validate builds without uploading assets). Apple Silicon and Intel macOS packages are built sequentially on a `macos-26` runner alongside a `windows-2025` x64 job, uploading architecture-specific DMGs and experimental Windows x64 NSIS/portable EXEs to a draft GitHub Release. Validate all architectures and dependency licenses before tagging a release.

Only tag-triggered release CI runs automatically; ordinary branch pushes and pull
requests do not start CI. Run the development checks locally before publishing.
Release jobs run frontend checks, protocol/lifecycle/packaging tests, Rust formatting,
`clippy -D warnings`, native unit tests and signature verification before uploading,
and reuse Rust build caches within the release workflow (with no background
cache-warming workflow).

Builds use ad-hoc signing unless `APPLE_SIGNING_IDENTITY` is configured. Packaging verifies the complete app signature; ad-hoc signing is not Developer ID signing or notarization, so downloaded builds may still show Gatekeeper warnings.

## Asset policy

Pliflo keeps only assets that are used by the desktop build or act as a regeneration source. The canonical artwork is `src-tauri/icons/pliflo.svg`; platform-specific raster icons should be generated from it when a new target is actually added.

This avoids committing full iOS/Android icon matrices or duplicate template artwork to a desktop-only repository.

## Troubleshooting

| Symptom                                                       | What to check                                                                                                                                  |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser-only preview cannot open files or discover printers   | Use `vp run desktop:dev`; `vp run dev` starts only the frontend and does not provide Tauri IPC.                                                |
| Office layout or CJK text differs from the source application | Check installed fonts and the generated PDF. Fonts are not bundled; fallback can change layout. Word/WPS/Excel pixel parity is not guaranteed. |
| Unsupported drawing error                                     | The Canvas subset is deliberately validated. Report the operation and a minimal non-private sample; do not suppress the error.                 |
| Check minimum macOS version or native links                   | Inspect `src-tauri/target/native-bundle-manifest.json`; macOS builds link only Apple system libraries.                                         |
| Printer is offline or the tray is unknown                     | Check the printer and macOS queue. CUPS may provide cached or generic reasons; Pliflo does not infer a tray identity.                          |

## Current platform status

**macOS** remains the supported platform, with a native CUPS printing backend.

**Windows 11 x64** has experimental NSIS and portable EXE packages, local conversion, and a PDFium/GDI print backend. Physical printer validation, clean-machine validation and same-document macOS comparison remain acceptance gates; see [WINDOWS.md](WINDOWS.md). The portable EXE extracts app-local DLLs, runs without installation, then cleans them on normal exit. WebView2 is still required; self-extraction adds startup time.

## License

Pliflo is licensed under the [MIT License](LICENSE). Imported recorder, renderer
and OOXML adapter code retain their original module-level notices. Dependencies
and bundled native libraries retain their own licenses; see
[Third-party notices](THIRD_PARTY_NOTICES.md).
