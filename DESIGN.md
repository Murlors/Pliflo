# Pliflo Design System

## Direction

Pliflo uses a **Cross-Platform Split-Canvas Workbench** visual system built for routine desktop batch printing across macOS and future Windows targets. Three solid regions sit over a neutral canvas: a document queue island on the left, an open paper stage in the center, and a compact output console island on the right, crowned by a single `40px` unified titlebar with the active printer selector.

The interface is an operational desktop tool first. Visual hierarchy comes from neutral surface contrast, concentric radii, clear spacing and real document previews rather than decorative chrome.

## Visual World

- **Neutral 4-step surface ladder** (zero color cast on paper previews):
  - Dark: Canvas `#101214` → Island `#17191c` → Surface/Card `#202328` → Hover `#292d34`; Text `#f1f3f5` / Muted `#9ba1ac`
  - Light: Canvas `#e7e9ec` → Island `#f7f8f9` → Surface/Card `#ffffff` → Hover `#eef0f4`; Text `#14161a` / Muted `#545a66`
- **Single accent — Process Cobalt**: `#4c8dff` (Dark, ink `#081224`) / `#175cd3` (Light, ink `#ffffff`), kept completely separate from semantic status colors so active controls never collide with completion green, printing amber, or failure red.
- **Semantic status pairs** (all text/background pairs verified ≥ 5.3:1 WCAG AA in both light and dark modes):
  - Completed: `#7cd896` on `#15291c` (Dark) / `#176134` on `#dff2e6` (Light)
  - Active / Preparing / Warning: `#f3c462` on `#2b2314` (Dark) / `#855100` on `#faecd2` (Light)
  - Failed / Error: `#ff8c82` on `#321b1b` (Dark) / `#a8221b` on `#fde4e2` (Light)
- **Concentric geometry & single-model elevation**:
  - Island `12px`, Card/Row `8px`, Control `6px`, Status/Format chip `5px`.
  - Solid islands and controls separate by crisp `1px` hairlines (no ghost shadows combining wide diffuse blurs with borders); selected queue rows use a clean surface tint and full `1px` accent border without a colored left-edge bar.
  - Floating preview-stage capsules and temporary notice bars use solid `1px`-bordered island surfaces (avoiding unnecessary glassmorphism blur), paired with a subtle scrim backdrop on modal `<dialog>` sheets.

## Styling Ownership

- `src/styles/tokens.css` is the single source of truth for light and dark semantic CSS variables and `color-scheme`.
- `uno.config.ts` binds UnoCSS color utilities directly to those semantic variables.
- UnoCSS owns layout, spacing, sizing, alignment, responsive behavior and typography.
- `src/styles/app.css` holds shared interactive surface states, native `<dialog>` styling, switch/disclosure rules, scrollbars (`scrollbar-color` with WebKit fallback) and reduced-motion/transparency rules.

## Layout

1. **Unified titlebar (`40px`)** — platform-aware window drag region (clearing macOS traffic lights on the left), centered live printer selector pill with health indicator, and History / Settings triggers on the right.
2. **Document queue island (left)** — search, primary Add action, built-in 4-state filter strip (`All`, `Ready`, `Active`, `Issues`), format-coded rows with inline per-file override summaries, reorder controls (`ArrowUp`/`ArrowDown` and `⌥↑`/`⌥↓`), requeue and remove actions.
3. **Open paper stage (center)** — document title and effective settings summary, shadow-elevated vector PDF preview with optional grayscale preview simulation, preparing skeleton and failure recovery states, and a compact frosted bottom capsule.
4. **Output console island (right)** — quick presets row (built-in + custom saved presets), explicit Batch vs Current File scope switch with inheritance/override indicator and one-click reset, contextual Document Layout card surfaced automatically for XLSX, Markdown and image files, graphic paper-flip duplex controls, compact 2-column parameter grid with live page-range validation, collapsible Advanced options, sheet/side estimate and the primary Review Batch CTA.

## Typography & Accessibility

- Native `<dialog closedby="any">` (with WebKit backdrop-click fallback) powers the Batch Review confirmation modal, while History and Settings open as lightweight topbar-anchored popovers (`ToolbarPopover`) with live workspace visibility, `Esc` dismissal and outside-click light-dismiss (including clicks over the PDF preview iframe).
- Dropdown choices use the shared `Select` component, with themed menus, selected marks, keyboard navigation, type-ahead, Escape dismissal and visible focus. Menus open outside scrolling panels (or inside the enclosing `<dialog>` top layer) and stay inside the viewport. Driver capability checks and disabled fieldsets still govern availability.
- All icon-only controls use uniform `28px` hit targets and explicit accessible labels; all form controls bind labels cleanly.
- Keyboard shortcuts: `⌘/Ctrl+O` add files, `⌘/Ctrl+F` focus search, `⌘/Ctrl+P` review batch, `↑`/`↓` step selection, `⌥↑`/`⌥↓` reorder selected file, `Backspace`/`Delete` remove selected non-active file.

## Product-State Rules

- A source document entering the batch is not yet a print job.
- Non-PDF formats prepare locally into temporary printable PDFs; preparing files stay visible without blocking already ready documents.
- Batch defaults and per-file overrides use an explicit inheritance model: editing batch defaults updates inheriting files without silently overwriting explicit per-file overrides.
- Printer capability changes normalize unsupported options before submission; printer-specific trays, qualities, duplex and color controls appear or enable only when reported by the device.
- `submitted`, `printing`, `blocked`, `completed`, `cancelled`, `unconfirmed` and `failed` remain distinct observable states, and History / Review preserve honest submission semantics.
