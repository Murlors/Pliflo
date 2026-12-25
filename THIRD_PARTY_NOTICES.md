# Third-party notices

Pliflo's own code is licensed under the [MIT License](LICENSE). This does not
replace the licenses or copyright notices of third-party code and libraries.

Pliflo's PDF rendering backend (`crates/pdf-replay`) and native Markdown/image
PDF pipelines are pure Rust (`krilla`, `parley`, `pulldown-cmark`) and link zero
external C/C++ native libraries (no Cairo, Pango, FreeType, Fontconfig, or X11)
on macOS or Windows.

Windows packages include PDFium chromium/8057 (155.0.8057.0), using the
non-V8/non-XFA x64 build from bblanchon/pdfium-binaries. PDFium uses a BSD-style
license; its third-party libraries retain their own terms. The package includes
the complete archive `licenses` directory, build arguments, version, and the
binary distributor's MIT notice under `pdfium*` inside the Windows
`third-party.zip` archive. PDFium is used to read/render PDFs into Windows GDI,
not to generate Pliflo's document PDFs. Visual C++ runtime redistribution (when
required by `PLIFLO_VC_REDIST`) must follow the installed Visual Studio license.

## Source included in this repository

| Location                   | Origin                                 | Notice                                  |
| -------------------------- | -------------------------------------- | --------------------------------------- |
| `packages/canvas-recorder` | canvas-cairo-pdf recorder and protocol | [MIT](packages/canvas-recorder/LICENSE) |
| `crates/pdf-replay`        | canvas-cairo-pdf Rust renderer         | [MIT](crates/pdf-replay/LICENSE)        |

Keep these original notices when modifying or redistributing the modules.

## Installed dependencies

JavaScript and Rust dependency versions are recorded in the root `bun.lock` and
`Cargo.lock`. Their individual licenses remain applicable. The installed
`@silurus/ooxml` and `@silurus/ooxml-legacy-office` packages supply their own
`LICENSE` and `THIRD_PARTY_NOTICES.md`, which are bundled into packaged apps. No
fonts are bundled.

## Notices in macOS packages

`vp run desktop:build` verifies that the macOS binary links only Apple system
libraries (`/usr/lib/` and `/System/Library/`) and copies the Pliflo, recorder,
renderer, and `@silurus/ooxml*` notices into
`Pliflo.app/Contents/Resources/third-party`.

`src-tauri/target/native-bundle-manifest.json` records the target architecture,
derived minimum macOS version, and native library inventory (empty on macOS).
This manifest and the copied notices are an inventory, not a complete
license-compliance audit.
