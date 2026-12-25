import { invoke } from "@tauri-apps/api/core";
import type { PageCrop } from "@pliflo/canvas-recorder";
import type { FontResource } from "@pliflo/canvas-recorder/protocol";
import type {
  DocumentFormat,
  DocumentInfo,
  DocumentRenderOptions,
  FontFallback,
} from "../app/types";
import { createRecordedCanvas, recordingPage } from "./canvas-pdf";
import { documentFonts } from "./document-fonts";

const A4 = { widthPt: 595.28, heightPt: 841.89 };
const LETTER = { widthPt: 612, heightPt: 792 };
const RENDER_DPI = 144;
const EMU_PER_POINT = 12_700;

export type FileInfo = { path: string; name: string; sizeBytes: number; inspectionError?: string };
type RenderedPage = { bytes: Uint8Array };
type PageSink = (page: RenderedPage) => Promise<void>;
type NativePdfResult = { printPath: string; pages: number };
type FinalizeVectorPdfResult = string | { printPath: string; fontFallbacks?: FontFallback[] };

export const SUPPORTED_EXTENSIONS = [
  "pdf",
  "docx",
  "doc",
  "pptx",
  "ppt",
  "xlsx",
  "xls",
  "md",
  "markdown",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
] as const;

function fileExtension(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}

export function documentFormat(path: string): DocumentFormat | null {
  const extension = fileExtension(path);
  if (extension === "pdf") return "pdf";
  if (extension === "docx" || extension === "doc") return "docx";
  if (extension === "pptx" || extension === "ppt") return "pptx";
  if (extension === "xlsx" || extension === "xls") return "xlsx";
  if (extension === "md" || extension === "markdown") return "markdown";
  if (["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(extension)) return "image";
  return null;
}

async function canvasToPage(
  canvas: HTMLCanvasElement,
  pageWidthPt: number,
  pageHeightPt: number,
  fonts: readonly FontResource[] = [],
  marginPx = 0,
  crop?: PageCrop,
): Promise<RenderedPage> {
  return {
    bytes: await recordingPage(canvas, pageWidthPt, pageHeightPt, fonts, marginPx, crop),
  };
}

function pagePixels(widthPt: number, heightPt: number) {
  const factor = RENDER_DPI / 72;
  return { width: Math.round(widthPt * factor), height: Math.round(heightPt * factor) };
}

async function createPdfSession() {
  const session = await invoke<string>("begin_printable_pdf");
  let index = 0;
  return {
    add: async (page: RenderedPage) => {
      await invoke("append_vector_pdf_page", page.bytes, {
        headers: {
          // HTTP headers must be ASCII even when the Windows user/temp path is not.
          "x-pliflo-session": session.split(/[\\/]/).pop()!,
          "x-pliflo-index": String(index),
        },
      });
      index += 1;
    },
    finish: () => invoke<FinalizeVectorPdfResult>("finalize_vector_pdf", { session, count: index }),
    abort: () => invoke("cleanup_render_session", { session }).catch(() => undefined),
    cancel: () => invoke("cancel_vector_pdf", { session }).catch(() => undefined),
    count: () => index,
  };
}

async function readLocalFile(path: string) {
  const bytes = await invoke<ArrayBuffer>("read_local_file", { path });
  return bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes as never).buffer;
}

/** 按需加载 OOXML 扩展图形/图表/公式/TIFF 插件，不拖慢首屏启动。 */
async function loadOoxmlPlugins() {
  const [{ tiff }, { chartEx }, { threeD }, { regionMap }, { math }] = await Promise.all([
    import("@silurus/ooxml/tiff"),
    import("@silurus/ooxml/chart-ex"),
    import("@silurus/ooxml/three-d"),
    import("@silurus/ooxml/region-map"),
    import("@silurus/ooxml/math"),
  ]);
  return { tiff, chartEx, threeD, regionMap, math };
}

async function renderDocx(path: string, onPage: PageSink, signal?: AbortSignal) {
  const ext = fileExtension(path);
  const [{ DocxDocument }, plugins, legacyDoc] = await Promise.all([
    import("@silurus/ooxml/docx"),
    loadOoxmlPlugins(),
    ext === "doc" ? import("@silurus/ooxml-legacy-office/doc").then((m) => m.legacyDoc) : undefined,
  ]);
  signal?.throwIfAborted();
  const doc = await DocxDocument.load(await readLocalFile(path), {
    mode: "main",
    ...plugins,
    ...(legacyDoc ? { legacyDoc } : {}),
  });
  try {
    signal?.throwIfAborted();
    await doc.waitUntilLayoutComplete();
    signal?.throwIfAborted();
    const fonts = await documentFonts(doc.document.embeddedFonts ?? [], (part) =>
      doc.getFontBytes(part),
    );
    for (let index = 0; index < doc.pageCount; index += 1) {
      signal?.throwIfAborted();
      const size = doc.pageSize(index);
      const canvas = createRecordedCanvas();
      await doc.renderPage(canvas, index, { width: Math.round(size.widthPt * 2), dpr: 1 });
      signal?.throwIfAborted();
      await onPage(
        await canvasToPage(canvas, size.widthPt, size.heightPt, index === 0 ? fonts : []),
      );
    }
  } finally {
    doc.destroy();
  }
}

async function renderPptx(path: string, onPage: PageSink, signal?: AbortSignal) {
  const ext = fileExtension(path);
  const [{ PptxPresentation }, plugins, legacyPpt] = await Promise.all([
    import("@silurus/ooxml/pptx"),
    loadOoxmlPlugins(),
    ext === "ppt" ? import("@silurus/ooxml-legacy-office/ppt").then((m) => m.legacyPpt) : undefined,
  ]);
  signal?.throwIfAborted();
  const presentation = await PptxPresentation.load(await readLocalFile(path), {
    mode: "main",
    ...plugins,
    ...(legacyPpt ? { legacyPpt } : {}),
  });
  try {
    signal?.throwIfAborted();
    await presentation.waitUntilLayoutComplete();
    signal?.throwIfAborted();
    const widthPt = presentation.slideWidth / EMU_PER_POINT;
    const heightPt = presentation.slideHeight / EMU_PER_POINT;
    for (let index = 0; index < presentation.slideCount; index += 1) {
      signal?.throwIfAborted();
      const canvas = createRecordedCanvas();
      await presentation.renderSlide(canvas, index, { width: 1600, dpr: 1 });
      signal?.throwIfAborted();
      await onPage(await canvasToPage(canvas, widthPt, heightPt));
    }
  } finally {
    presentation.destroy();
  }
}

function xlsxUsedBounds(sheet: {
  rows: Array<{ index: number; cells: Array<{ col: number }> }>;
  mergeCells?: Array<{ bottom: number; right: number }>;
}) {
  let maxRow = 0;
  let maxCol = 0;
  for (const row of sheet.rows) {
    if (!row.cells.length) continue;
    maxRow = Math.max(maxRow, row.index);
    for (const cell of row.cells) maxCol = Math.max(maxCol, cell.col);
  }
  for (const merge of sheet.mergeCells ?? []) {
    maxRow = Math.max(maxRow, merge.bottom);
    maxCol = Math.max(maxCol, merge.right);
  }
  // @silurus/ooxml 的 row.index / cell.col / ViewportRange 均为 1-based。
  return { rows: Math.max(1, maxRow), cols: Math.max(1, maxCol) };
}

async function renderXlsx(
  path: string,
  options: DocumentRenderOptions,
  onPage: PageSink,
  signal?: AbortSignal,
) {
  const ext = fileExtension(path);
  const [
    { XlsxWorkbook },
    {
      COL_HEADER_PX,
      ROW_HEADER_PX,
      columnBasePixels,
      fitWorksheetPage,
      fitWorksheetWidth,
      rowBasePixels,
      sumScaledPixels,
      worksheetColumnPages,
    },
    plugins,
    legacyXls,
  ] = await Promise.all([
    import("@silurus/ooxml/xlsx"),
    import("./xlsx-fit"),
    loadOoxmlPlugins(),
    ext === "xls" ? import("@silurus/ooxml-legacy-office/xls").then((m) => m.legacyXls) : undefined,
  ]);
  signal?.throwIfAborted();
  const workbook = await XlsxWorkbook.load(await readLocalFile(path), {
    mode: "main",
    ...plugins,
    ...(legacyXls ? { legacyXls } : {}),
  });
  try {
    const sheetIndexes =
      options.xlsxSheet === "all"
        ? Array.from({ length: workbook.sheetCount }, (_, index) => index).filter(
            (index) => !workbook.isHidden(index),
          )
        : [options.xlsxSheet];
    const showHeaders = options.xlsxHeaders === true;
    for (const sheetIndex of sheetIndexes) {
      signal?.throwIfAborted();
      const sheet = await workbook.getWorksheet(sheetIndex);
      if (sheet.isChartSheet || sheet.isDialogSheet || sheet.parseError) continue;
      const used = xlsxUsedBounds(sheet);
      const colPixels = columnBasePixels(sheet, used.cols);
      const rPixels = rowBasePixels(sheet, used.rows);
      const page =
        options.xlsxOrientation === "portrait"
          ? A4
          : { widthPt: A4.heightPt, heightPt: A4.widthPt };
      const pixels = pagePixels(page.widthPt, page.heightPt);
      const margin = 48;
      const innerWidth = pixels.width - margin * 2;
      const innerHeight = pixels.height - margin * 2;
      // OOXML 渲染器以 96 DPI 为基准像素；144 DPI 画布下真实 100% 物理尺寸对应 1.5x。
      const nativeScale = RENDER_DPI / 96;
      const maxFitScale = nativeScale * 1.35;
      const cellScale =
        options.xlsxScale === "actual"
          ? nativeScale
          : options.xlsxScale === "fit-page"
            ? fitWorksheetPage(
                sheet,
                used.rows,
                used.cols,
                innerWidth,
                innerHeight,
                maxFitScale,
                showHeaders,
              )
            : fitWorksheetWidth(sheet, used.cols, innerWidth, maxFitScale, showHeaders);

      const headerW = Math.round(ROW_HEADER_PX * cellScale);
      const headerH = Math.round(COL_HEADER_PX * cellScale);
      const columnPages: Array<{
        col: number;
        cols: number;
        offsetPx?: number;
        sliceWidthPx?: number;
      }> =
        options.xlsxScale === "actual"
          ? worksheetColumnPages(sheet, used.cols, innerWidth, nativeScale, showHeaders)
          : [{ col: 1, cols: used.cols }];

      // 自动沿用原表冻结首行作为跨页重复表头（fit-page 本身单页全显，无需冻结分栏）。
      const candidateFreeze =
        options.xlsxScale === "fit-page" || sheet.freezeRows <= 0 || sheet.freezeRows >= used.rows
          ? 0
          : sheet.freezeRows;
      const candidateFreezePx = candidateFreeze
        ? sumScaledPixels(rPixels, 1, candidateFreeze, cellScale)
        : 0;
      const effectiveFreezeRows =
        candidateFreeze > 0 && candidateFreezePx <= innerHeight * 0.45 ? candidateFreeze : 0;
      const frozenHeightPx = effectiveFreezeRows ? candidateFreezePx : 0;

      const bodyBudgetPx = Math.max(24, innerHeight - (showHeaders ? headerH : 0) - frozenHeightPx);

      // 计算纵向分页区间（1-based 闭区间 [startRow, endRow]）。
      const rowPages: Array<{ startRow: number; rows: number }> = [];
      if (options.xlsxScale === "fit-page") {
        rowPages.push({ startRow: 1, rows: used.rows });
      } else {
        let startRow = effectiveFreezeRows + 1;
        while (startRow <= used.rows) {
          let heightPx = 0;
          let endRow = startRow;
          while (endRow <= used.rows) {
            const nextPx = Math.round(rPixels[endRow - 1] * cellScale);
            if (endRow > startRow && heightPx + nextPx > bodyBudgetPx) break;
            heightPx += nextPx;
            endRow += 1;
          }
          rowPages.push({ startRow, rows: Math.max(1, endRow - startRow) });
          startRow = Math.max(endRow, startRow + 1);
        }
      }

      for (const rowSlice of rowPages) {
        const bodyHeightPx = sumScaledPixels(rPixels, rowSlice.startRow, rowSlice.rows, cellScale);
        const contentHeightPx = Math.min(
          innerHeight - (showHeaders ? headerH : 0),
          frozenHeightPx + bodyHeightPx,
        );
        for (const columns of columnPages) {
          signal?.throwIfAborted();
          const contentWidthPx =
            columns.sliceWidthPx ??
            Math.min(
              innerWidth - (showHeaders ? headerW : 0),
              sumScaledPixels(colPixels, columns.col, columns.cols, cellScale),
            );
          const canvas = createRecordedCanvas();
          await workbook.renderViewport(
            canvas,
            sheetIndex,
            {
              row: rowSlice.startRow,
              col: columns.col,
              rows: rowSlice.rows,
              cols: columns.cols,
            },
            {
              // 紧贴实际有效行列裁定画布尺寸，不再画出数据之外的多余空白网格。
              width: headerW + contentWidthPx + 2,
              height: headerH + contentHeightPx + 2,
              dpr: 1,
              cellScale,
              freezeRows: effectiveFreezeRows,
              scrollOffsetX: (columns.offsetPx ?? 0) / cellScale,
              scrollOffsetY: 0,
            },
          );
          signal?.throwIfAborted();
          const crop = showHeaders
            ? {
                x: 0,
                y: 0,
                width: headerW + contentWidthPx + 1,
                height: headerH + contentHeightPx + 1,
                outputWidth: pixels.width,
                outputHeight: pixels.height,
              }
            : {
                x: headerW,
                y: headerH,
                width: contentWidthPx + 1,
                height: contentHeightPx + 1,
                outputWidth: pixels.width,
                outputHeight: pixels.height,
              };
          await onPage(await canvasToPage(canvas, page.widthPt, page.heightPt, [], margin, crop));
        }
      }
    }
    return { sheetNames: workbook.sheetNames };
  } finally {
    workbook.destroy();
  }
}

export async function prepareDocument(
  file: FileInfo,
  options: DocumentRenderOptions,
  signal?: AbortSignal,
): Promise<DocumentInfo> {
  signal?.throwIfAborted();
  const format = documentFormat(file.path);
  if (!format) throw new Error(`Unsupported file type: ${file.name}`);
  if (format === "pdf") {
    const [pdf] = await invoke<
      Array<{ path: string; name: string; sizeBytes: number; pages: number | null }>
    >("inspect_pdfs", { paths: [file.path] });
    signal?.throwIfAborted();
    return { ...pdf, printPath: file.path, format, generated: false };
  }

  // 图片与 Markdown 走纯 Rust 后台线程直出矢量 PDF，完全绕过 WebView/Canvas。
  if (format === "image" || format === "markdown") {
    const rendered =
      format === "image"
        ? await invoke<NativePdfResult>("render_image_pdf", {
            path: file.path,
            sizing: options.imageSizing,
          })
        : await invoke<NativePdfResult>("render_markdown_pdf", {
            path: file.path,
            density: options.markdownDensity,
          });
    if (signal?.aborted) {
      await cleanupGeneratedDocument({ generated: true, printPath: rendered.printPath });
      signal.throwIfAborted();
    }
    return {
      ...file,
      printPath: rendered.printPath,
      pages: rendered.pages,
      format,
      generated: true,
    };
  }

  const session = await createPdfSession();
  const cancel = () => {
    void session.cancel();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  const onPage: PageSink = async (page) => {
    signal?.throwIfAborted();
    await session.add(page);
    signal?.throwIfAborted();
  };
  let sheetNames: string[] | undefined;
  try {
    signal?.throwIfAborted();
    if (format === "docx") await renderDocx(file.path, onPage, signal);
    else if (format === "pptx") await renderPptx(file.path, onPage, signal);
    else {
      const rendered = await renderXlsx(file.path, options, onPage, signal);
      sheetNames = rendered.sheetNames;
    }

    signal?.throwIfAborted();
    const finalized = await session.finish();
    signal?.throwIfAborted();
    const printPath = typeof finalized === "string" ? finalized : finalized.printPath;
    const fontFallbacks =
      typeof finalized === "string" || !finalized.fontFallbacks?.length
        ? undefined
        : finalized.fontFallbacks;
    return {
      ...file,
      printPath,
      pages: session.count(),
      format,
      generated: true,
      sheetNames,
      fontFallbacks,
    };
  } catch (error) {
    await session.abort();
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export async function inspectSupportedFiles(paths: string[]) {
  const supported = paths.filter((path) => documentFormat(path));
  if (!supported.length) return [];
  return invoke<FileInfo[]>("inspect_files", { paths: supported });
}

export async function cleanupGeneratedDocument(
  item: Pick<DocumentInfo, "generated" | "printPath">,
) {
  if (!item.generated) return;
  // WebView2 may hold the PDF briefly after its preview is removed. Retry the
  // owned artifact only; persistent locks are left for the stale-cache sweep.
  for (const delay of [0, 150, 500, 1500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await invoke("cleanup_printable_pdf", { path: item.printPath });
      return;
    } catch {
      // Bounded retries keep removal responsive when a lock persists.
    }
  }
}

export function paperForMedia(media: string) {
  return media.toLowerCase().includes("letter") ? LETTER : A4;
}
