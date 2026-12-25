import type { Worksheet } from "@silurus/ooxml/xlsx";

export const ROW_HEADER_PX = 50;
export const COL_HEADER_PX = 22;
const PT_TO_PX = 96 / 72;

function measureMaximumDigitWidth(sheet: Worksheet): number {
  if (!sheet.defaultFontFamily || !sheet.defaultFontSize) return 8;
  const canvas =
    typeof OffscreenCanvas !== "undefined"
      ? new OffscreenCanvas(1, 1)
      : typeof document !== "undefined"
        ? document.createElement("canvas")
        : null;
  const ctx = canvas?.getContext("2d");
  if (!ctx) return 8;
  const weight = sheet.defaultFontBold ? "700" : "";
  const style = sheet.defaultFontItalic ? "italic" : "";
  const prefix = [style, weight].filter(Boolean).join(" ");
  const sizePx = sheet.defaultFontSize * PT_TO_PX;
  ctx.font = `${prefix ? `${prefix} ` : ""}${sizePx}px "${sheet.defaultFontFamily}", sans-serif`;
  let max = 0;
  for (const digit of "0123456789") {
    const width = ctx.measureText(digit).width;
    if (width > max) max = width;
  }
  return Math.round(max) || 8;
}

function excelCharsToPx(chars: number, mdw: number): number {
  return Math.trunc(((256 * chars + Math.trunc(128 / mdw)) / 256) * mdw);
}

function excelUiWidthToPx(chars: number, mdw: number): number {
  return excelCharsToPx(Math.trunc(((chars * mdw + 5) / mdw) * 256) / 256, mdw);
}

/** 根据公开 Worksheet 列宽定义按与 OOXML 渲染器一致的像素取整计算列宽数组（索引 0 对应第 1 列）。 */
export function columnBasePixels(sheet: Worksheet, columns: number): number[] {
  const mdw = measureMaximumDigitWidth(sheet);
  const defaultPx =
    sheet.baseColWidth !== undefined
      ? Math.ceil(Math.round(sheet.baseColWidth * mdw + 5) / 8) * 8
      : sheet.defaultColWidthIsUi
        ? excelUiWidthToPx(sheet.defaultColWidth, mdw)
        : excelCharsToPx(sheet.defaultColWidth, mdw);

  const chars = new Float64Array(columns + 1);
  chars.fill(Number.NaN);
  for (const range of sheet.colWidthRanges ?? []) {
    const min = Math.max(1, Math.min(columns, Math.trunc(range.min)));
    const max = Math.max(1, Math.min(columns, Math.trunc(range.max)));
    if (max < min || !Number.isFinite(range.width) || range.width < 0) continue;
    for (let col = min; col <= max; col += 1) chars[col] = range.width;
  }
  for (const [key, width] of Object.entries(sheet.colWidths)) {
    const col = Number(key);
    if (
      Number.isInteger(col) &&
      col >= 1 &&
      col <= columns &&
      Number.isFinite(width) &&
      width >= 0
    ) {
      chars[col] = width;
    }
  }

  const pixels = new Array<number>(columns);
  for (let col = 1; col <= columns; col += 1) {
    const custom = chars[col];
    pixels[col - 1] = Number.isFinite(custom) ? excelCharsToPx(custom, mdw) : defaultPx;
  }
  return pixels;
}

/** 返回 1-based 行号对应的基础像素行高数组（索引 0 对应第 1 行）。 */
export function rowBasePixels(sheet: Worksheet, totalRows: number): number[] {
  const rowsByIndex = new Map(sheet.rows.map((row) => [row.index, row]));
  const pixels = new Array<number>(totalRows);
  for (let r = 1; r <= totalRows; r += 1) {
    const row = rowsByIndex.get(r);
    if (row?.hidden) {
      pixels[r - 1] = 0;
      continue;
    }
    const rowHeightPt = row?.height ?? sheet.rowHeights[r] ?? sheet.defaultRowHeight;
    pixels[r - 1] = Math.max(12, rowHeightPt * PT_TO_PX);
  }
  return pixels;
}

export function sumScaledPixels(
  basePixels: readonly number[],
  startOneBased: number,
  count: number,
  scale: number,
): number {
  let total = 0;
  const from = Math.max(0, startOneBased - 1);
  const to = Math.min(basePixels.length, from + count);
  for (let i = from; i < to; i += 1) {
    total += Math.round(basePixels[i] * scale);
  }
  return total;
}

function worksheetRenderWidth(
  columnPixels: readonly number[],
  scale: number,
  includeRowHeader: boolean,
): number {
  let total = includeRowHeader ? Math.round(ROW_HEADER_PX * scale) : 0;
  for (const px of columnPixels) total += Math.round(px * scale);
  return total;
}

function worksheetRenderHeight(
  rowPixels: readonly number[],
  scale: number,
  includeColHeader: boolean,
): number {
  let total = includeColHeader ? Math.round(COL_HEADER_PX * scale) : 0;
  for (const px of rowPixels) total += Math.round(px * scale);
  return total;
}

/** 按完整列拆分为 1-based 视口列段，使用与渲染器一致的像素取整。 */
export function worksheetColumnPages(
  sheet: Worksheet,
  columns: number,
  available: number,
  scale = 1,
  includeRowHeader = false,
): Array<{ col: number; cols: number }> {
  const pixels = columnBasePixels(sheet, columns);
  const headerPx = includeRowHeader ? Math.round(ROW_HEADER_PX * scale) : 0;
  const pages: Array<{ col: number; cols: number }> = [];
  let start = 0;
  let width = headerPx;
  for (let index = 0; index < columns; index += 1) {
    const size = Math.round(pixels[index] * scale);
    if (size + headerPx > available) {
      throw new Error("Worksheet column exceeds printable page width");
    }
    if (width + size > available && index > start) {
      pages.push({ col: start + 1, cols: index - start });
      start = index;
      width = headerPx;
    }
    width += size;
  }
  pages.push({ col: start + 1, cols: columns - start });
  return pages;
}

/** 计算将工作表宽度缩放进可打印内容宽度的最大比例；窄表允许在 maxScale 内适度放大。 */
export function fitWorksheetWidth(
  sheet: Worksheet,
  columns: number,
  availableWidth: number,
  maxScale = 1,
  includeRowHeader = false,
): number {
  const pixels = columnBasePixels(sheet, columns);
  if (worksheetRenderWidth(pixels, maxScale, includeRowHeader) <= availableWidth) return maxScale;
  let low = 0;
  let high = maxScale;
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (worksheetRenderWidth(pixels, mid, includeRowHeader) <= availableWidth) low = mid;
    else high = mid;
  }
  return low;
}

/** 计算将整个工作表（宽与高同时约束）缩放进单页的最大比例。 */
export function fitWorksheetPage(
  sheet: Worksheet,
  rows: number,
  columns: number,
  availableWidth: number,
  availableHeight: number,
  maxScale = 1,
  includeHeaders = false,
): number {
  const colPixels = columnBasePixels(sheet, columns);
  const rPixels = rowBasePixels(sheet, rows);
  const fits = (scale: number) =>
    worksheetRenderWidth(colPixels, scale, includeHeaders) <= availableWidth &&
    worksheetRenderHeight(rPixels, scale, includeHeaders) <= availableHeight;
  if (fits(maxScale)) return maxScale;
  let low = 0;
  let high = maxScale;
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return low;
}
