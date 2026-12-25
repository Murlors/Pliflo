# Contributing

Start with [README.md](README.md) or [简体中文](README.zh-CN.md) for setup and
supported behavior. [AGENTS.md](AGENTS.md) contains maintenance rules;
[PRODUCT.md](PRODUCT.md) and [DESIGN.md](DESIGN.md) describe product and UI scope.

## Development

Install dependencies from the repository root with `bun install --frozen-lockfile`.
Use the root Bun/Cargo workspaces and lockfiles. Do not depend on sibling checkouts
or add a second OOXML parser to the recorder or renderer.

Windows development uses MSVC x64 throughout; see [WINDOWS.md](WINDOWS.md) for
the pinned PDFium baseline, NSIS packaging and separate acceptance
gates. Keep source files LF as specified by `.gitattributes`. Windows virtual printers require submission authorization
just like physical devices.

Keep changes focused and describe what changes for the user. Preserve source
documents, binary page transfer, bounded preparation, cancellation and observable
failures. Keep unsupported Canvas operations explicit rather than silently
discarding them.

## Checks

Run the checks relevant to your changes locally; ordinary pushes and PRs do not
run CI automatically.

| Change               | Checks                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| Frontend             | `vp run check`, `vp run build`                                                                                |
| Recorder or protocol | `vp run test:protocol`, `vp run test:native -p canvas-pdf-replay`                                             |
| Native application   | `vp run test:native`, `vp run fmt:native`                                                                     |
| Document rendering   | `vp run test:rendering <local document> [...]`; inspect output PDFs as well as extracted text and page counts |
| Packaging            | `vp run desktop:build`; inspect the app signature, bundled libraries and minimum OS requirement               |
| Documentation        | Check relative links, command names and consistency between English and Chinese README files                  |

Never submit a real print job as a smoke test. Printer discovery is read-only;
physical-device testing requires explicit authorization for that run. Do not
commit private documents or generated PDFs. Use synthetic or authorized samples.

For the larger Windows regression, generate a fresh system-temp fixture directory
with `python scripts/generate-regression-fixtures.py <new-temp-directory>`.
Development Python needs python-docx, python-pptx, openpyxl, Pillow, reportlab,
pypdf and pdfplumber; none is an application runtime dependency. Run
`bun scripts/check-windows-webview.ts <portable-exe> <fixture> [...]` with
`PLIFLO_EXPECT_FAILED=broken.pdf;encrypted.pdf`, then
`python scripts/check-regression-pdfs.py <fixture-directory> <report-directory>`.
Set `PLIFLO_XLSX_ACTUAL=1` for the worksheet's 100% pagination check.
Use `check-windows-cycles.ts` with the same inputs to measure three import/remove
cycles; optional `PLIFLO_MEMORY_PYTHON` enables the Win32 process-tree sampler.
The forced-GC snapshot is diagnostic only and must not be presented as normal
application memory usage. These checks never submit or cancel print jobs.

## Changes and releases

- Use focused Chinese Conventional Commit messages; public release notes and
  annotated tag messages are English.
- Describe behavior, validation and known limitations in a PR. Do not equate a
  successful system submission with confirmed physical output.
- Keep README setup, commands and limitations aligned in both languages. Preserve
  the original notices in imported modules and update license metadata when needed.
- A `v*` tag starts macOS (Apple Silicon & Intel) and Windows x64 release builds. Update
  `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` and the root
  Cargo lockfile consistently before tagging. Release builds run checks before
  uploading DMGs and Windows EXEs; never move a published tag to another commit.
- Use `vp run desktop:build`, not bare `tauri build`, to package native libraries
  and notices. Local builds may require a newer macOS version than release builds.
- The release workflow can also be dispatched manually on a branch to validate
  macOS and Windows builds without uploading release assets or creating a tag.
- Before choosing a release version or creating its tag, run that manual build
  and confirm all architectures pass. Fix failures on the branch first.
- Tag builds upload packages to a draft release. Publish the draft only after
  all jobs succeed, all DMGs and EXEs are uploaded and the English release notes are
  reviewed. Remove abandoned drafts without deleting tags, commits or build
  records; do not move published tags to retry a release.
- Windows builds remain experimental preview assets until physical printer
  output is validated; clearly label Windows as experimental in release notes
  and include SHA-256 checksums for the final DMG and EXE assets.

Project code uses [MIT](LICENSE); third-party notices remain in effect as described
in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
