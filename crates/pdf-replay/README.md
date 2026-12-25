# Pure-Rust PDF renderer (`canvas-pdf-replay`)

`canvas-pdf-replay` exposes a Rust library (`canvas_pdf_replay`) and the
`canvas-pdf-replay` binary. It renders Canvas recording v1 (JSON, CCP1, CCP2)
directly to searchable vector PDF using pure-Rust `krilla` (PDF writer) and
`parley` (text layout, shaping, system & in-memory font loading). It requires
**zero native C/C++ dynamic libraries** (no Cairo, Pango, FreeType, Fontconfig,
or X11) and does not lay out Office documents or submit print jobs.

## Build and run

Requires only Rust 1.96+ (for `parley 0.14` / `krilla 0.8`). No `brew install`,
`pkg-config`, `apt-get`, or `gvsbuild` native stack is needed.

```sh
cargo build --release --locked -p canvas-pdf-replay
src-tauri/target/release/canvas-pdf-replay commands.json new-output.pdf
```

The renderer is independent of Tauri and can be tested directly with
`cargo test -p canvas-pdf-replay --locked`.

## Rust API

```rust,no_run
use canvas_pdf_replay::{render_file, RenderOptions};

let report = render_file("commands.json", "new-output.pdf", &RenderOptions::default())?;
assert!(report.pages > 0);
# Ok::<(), anyhow::Error>(())
```

`render_input(protocol::Input, output, &options)` accepts decoded/constructed
recordings or manifests and revalidates them. Both entrypoints exclusively
create a new `.pdf` file (case-insensitive extension) via `create_new`; they
never overwrite an existing path, including dangling symlinks. On failure, the
partial PDF is removed before returning the original error.

### Font resolution and isolation

- System fonts are discovered once per process via `parley`/`fontique` (CoreText
  on macOS, DirectWrite on Windows, Fontconfig on Linux) and cloned in O(1) per
  document.
- Document-embedded OpenType fonts (CCP2) are registered strictly in-memory on
  the document's private font collection using `FontInfoOverride` — no temp font
  files, no global installation, and full isolation between concurrent or
  sequential documents.
- `krilla` embeds font subsets with ToUnicode maps, handles variable fonts,
  synthetic bold (`TextRenderingMode::FillStroke`), and synthetic italic.
- Options are explicit and do not read the process environment. The CLI supports:
  - `PLIFLO_FONT_ALIASES`: path to a JSON object mapping family names to
    non-empty replacement family names.
  - `PLIFLO_FONT_DIAGNOSTICS`: presence enables deduplicated
    `FONT requested => actual` stderr lines, without document text.

CLI exit codes: `0` success, `2` usage/invalid or existing output path, `1`
protocol, input, rendering or I/O failure.

## Recording v1 contract

Input is either one recording or `{ "pages": [recording-or-path, ...] }`.
Manifest paths are relative to the process working directory. Each page has its
own `size.widthPt`/`size.heightPt`; the scale is `widthPt / width`.

Binary pages use CCP1 (JSON + PNG payloads) or CCP2 (JSON + PNG payloads +
OpenType font payloads). Limits: 64 font faces and 64 MiB of font bytes per
document, within the 256 MiB binary-page limit. Unknown fields and unsupported
operations are rejected explicitly.

Supported Canvas 2D operations:

- State & clipping: `save`, `restore`, `clip` (nonzero/evenodd), transforms,
  `globalAlpha`, standard PDF blend modes (`source-over`, `multiply`, `screen`,
  `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`, `hard-light`,
  `soft-light`, `difference`, `exclusion`, `hue`, `saturation`, `color`,
  `luminosity`).
- Paths & shapes: `beginPath`, `closePath`, `moveTo`, `lineTo`, `bezierCurveTo`,
  `quadraticCurveTo`, `arc`, `arcTo`, `ellipse`, `rect`, `roundRect`, `fill`,
  `stroke`, `fillRect`, `strokeRect`, `clearRect`.
- Paint: CSS colors (`#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgb()`, `rgba()`,
  `transparent`), linear gradients, and radial gradients.
- Text: `fillText` (including `maxWidth`), `strokeText`, `letterSpacing`,
  absolute `px` sizes, weights 1–1000, normal/italic/oblique styles, family
  fallback, alphabetic/top/middle/bottom baselines, `ltr`/`rtl` direction, and
  left/start/end/right/center alignment.
- Images: 5-argument and 9-argument (source-cropped) PNG `drawImage`.

## Verification

```sh
cargo test -p canvas-pdf-replay --locked
cargo clippy -p canvas-pdf-replay --all-targets --locked -- -D warnings
cargo fmt --all -- --check
```
