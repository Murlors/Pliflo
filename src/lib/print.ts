import { DEFAULT_RENDER_OPTIONS, DEFAULT_SETTINGS } from "../app/constants";
import type { COPY } from "../app/i18n";
import type {
  DocumentInfo,
  JobState,
  Locale,
  PrinterCapabilities,
  PrinterOption,
  PrintPreset,
  PrintSettings,
  PrintStatus,
  QueueItem,
} from "../app/types";

export const isActiveJob = (item: QueueItem) =>
  ["submitting", "submitted", "printing", "blocked"].includes(item.state);

export const canRetryJob = (item: QueueItem) => ["failed", "cancelled"].includes(item.state);

export const isEditableItem = (item: QueueItem) => item.state === "queued" || canRetryJob(item);

export const isTerminalState = (state: JobState | PrintStatus["state"]) =>
  state === "completed" || state === "cancelled" || state === "failed" || state === "unconfirmed";

/** 区分真正进入过打印提交流程的任务与仅在本地导入/解析阶段失败的文档。 */
export const hasPrintAttempt = (item: QueueItem) =>
  Boolean(item.systemJobId || item.submittedAt || item.submittedPrinter || item.submittedSettings);

/** 只有真正进入过打印提交流程的终态任务才应归入打印历史。 */
export const isArchivableHistoryItem = (item: QueueItem) =>
  isTerminalState(item.state) && hasPrintAttempt(item);

/** 解析页码区间为闭区间数组；空字符串返回空数组（全部页），语法或数值非法返回 null。 */
function parsePageRange(raw: string): Array<[number, number]> | null {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const intervals: Array<[number, number]> = [];
  for (const rawPart of trimmed.split(",")) {
    const part = rawPart.trim();
    if (!part) return null;
    const single = part.match(/^(\d+)$/);
    if (single) {
      const page = Number(single[1]);
      if (page < 1) return null;
      intervals.push([page, page]);
      continue;
    }
    const interval = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (!interval) return null;
    const start = Number(interval[1]);
    const end = Number(interval[2]);
    if (start < 1 || end < 1 || start > end) return null;
    intervals.push([start, end]);
  }
  return intervals;
}

/** 与 Rust 端 normalize_page_range 保持一致的实时页码校验。 */
export function isValidPageRange(raw: string): boolean {
  return parsePageRange(raw) !== null;
}

export function diffSettings(settings: PrintSettings, base: PrintSettings): Partial<PrintSettings> {
  const overrides: Partial<PrintSettings> = {};
  for (const key of Object.keys(base) as Array<keyof PrintSettings>) {
    if (settings[key] !== base[key]) {
      (overrides as Record<string, unknown>)[key] = settings[key];
    }
  }
  return overrides;
}

export function overrideCount(item: QueueItem): number {
  return item.overrides ? Object.keys(item.overrides).length : 0;
}

/** 仅更新未在单文件中定制的字段，避免改批次默认时静默覆盖单文件覆盖项。 */
export function applyBatchPatchToItem(item: QueueItem, nextBatch: PrintSettings): QueueItem {
  if (!isEditableItem(item)) return item;
  const overrides = item.overrides ?? {};
  const nextSettings: PrintSettings = { ...nextBatch, ...overrides };
  const prunedOverrides = diffSettings(nextSettings, nextBatch);
  return {
    ...item,
    settings: nextSettings,
    overrides: Object.keys(prunedOverrides).length ? prunedOverrides : undefined,
  };
}

export function updateItemOverrides(
  item: QueueItem,
  batch: PrintSettings,
  patch: Partial<PrintSettings>,
): QueueItem {
  if (!isEditableItem(item)) return item;
  const nextSettings: PrintSettings = { ...item.settings, ...patch };
  const nextOverrides = diffSettings(nextSettings, batch);
  return {
    ...item,
    settings: nextSettings,
    overrides: Object.keys(nextOverrides).length ? nextOverrides : undefined,
  };
}

export function resetItemToBatch(item: QueueItem, batch: PrintSettings): QueueItem {
  if (!isEditableItem(item)) return item;
  return {
    ...item,
    settings: { ...batch },
    overrides: undefined,
  };
}

export function reorderItems(items: QueueItem[], fromIndex: number, toIndex: number): QueueItem[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

function compareQueueItemsByName(a: QueueItem, b: QueueItem, collator: Intl.Collator): number {
  return collator.compare(a.name, b.name) || collator.compare(a.path, b.path);
}

export function isQueueSortedByNameAsc(items: readonly QueueItem[], locale: Locale): boolean {
  if (items.length < 2) return false;
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  for (let index = 1; index < items.length; index += 1) {
    if (compareQueueItemsByName(items[index - 1], items[index], collator) > 0) return false;
  }
  return true;
}

/** 按自然文件名排序队列（支持中文与数字序号）；若当前已是升序则翻转为降序，不修改原数组。 */
export function sortQueueItemsByName(items: readonly QueueItem[], locale: Locale): QueueItem[] {
  if (items.length < 2) return [...items];
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const direction = isQueueSortedByNameAsc(items, locale) ? -1 : 1;
  return [...items].sort((a, b) => direction * compareQueueItemsByName(a, b, collator));
}

/** 切换打印机时将超出新设备能力范围的选项归一化，避免 UI 显示与实际提交不一致。 */
export function normalizeSettingsForCapabilities(
  settings: PrintSettings,
  capabilities: PrinterCapabilities | null,
): PrintSettings {
  if (!capabilities) return settings;
  let next = settings;
  const ensureCopy = () => {
    if (next === settings) next = { ...settings };
  };

  if (!capabilities.supportsDuplex && next.duplex !== "none") {
    ensureCopy();
    next.duplex = "none";
  }
  if (!capabilities.supportsColor && next.color !== "auto") {
    ensureCopy();
    next.color = "auto";
  }
  if (
    capabilities.media.length > 0 &&
    !capabilities.media.some((option) => option.value.toLowerCase() === next.media.toLowerCase())
  ) {
    const fallback = capabilities.media.find((option) => option.isDefault) ?? capabilities.media[0];
    if (fallback) {
      ensureCopy();
      next.media = fallback.value;
    }
  }
  if (
    next.tray &&
    !capabilities.trays.some((option) => option.value.toLowerCase() === next.tray.toLowerCase())
  ) {
    ensureCopy();
    next.tray = "";
  }
  if (next.quality !== "printer") {
    const allowed =
      (next.quality === "draft" && supportsPrinterChoice(capabilities.qualities, ["Draft", "3"])) ||
      (next.quality === "normal" &&
        supportsPrinterChoice(capabilities.qualities, ["Normal", "4"])) ||
      (next.quality === "high" &&
        supportsPrinterChoice(capabilities.qualities, ["High", "Best", "5"]));
    if (!allowed) {
      ensureCopy();
      next.quality = "printer";
    }
  }
  return next;
}

export function formatDuplexLabel(
  duplex: PrintSettings["duplex"],
  labels: (typeof COPY)[keyof typeof COPY],
  prefixed = false,
): string {
  if (duplex === "none") return labels.singleSided;
  const edge = duplex === "long" ? labels.longEdge : labels.shortEdge;
  return prefixed ? `${labels.twoSided} · ${edge}` : edge;
}

export function formatColorLabel(
  color: PrintSettings["color"],
  labels: (typeof COPY)[keyof typeof COPY],
): string {
  if (color === "auto") return labels.printerDefault;
  return color === "color" ? labels.color : labels.gray;
}

export function formatOrientationLabel(
  orientation: PrintSettings["orientation"],
  labels: (typeof COPY)[keyof typeof COPY],
): string {
  if (orientation === "portrait") return labels.portrait;
  if (orientation === "landscape") return labels.landscape;
  return labels.auto;
}

export function formatQualityLabel(
  quality: PrintSettings["quality"],
  labels: (typeof COPY)[keyof typeof COPY],
): string {
  if (quality === "draft") return labels.qualityDraft;
  if (quality === "high") return labels.qualityHigh;
  if (quality === "normal") return labels.qualityNormal;
  return labels.printerDefault;
}

export function formatTrayLabel(tray: string, capabilities?: PrinterCapabilities | null): string {
  return capabilities?.trays.find((option) => option.value === tray)?.label ?? tray;
}

export function summarizeOverrides(
  item: QueueItem,
  labels: (typeof COPY)[keyof typeof COPY],
): string {
  const overrides = item.overrides;
  if (!overrides) return "";
  const parts: string[] = [];
  if (overrides.media !== undefined) parts.push(item.settings.media);
  if (overrides.duplex !== undefined) parts.push(formatDuplexLabel(item.settings.duplex, labels));
  if (overrides.color !== undefined) parts.push(formatColorLabel(item.settings.color, labels));
  if (overrides.copies !== undefined) parts.push(labels.copiesSummary(item.settings.copies));
  if (overrides.collate !== undefined && item.settings.copies > 1) {
    parts.push(item.settings.collate ? labels.collated : labels.uncollated);
  }
  if (overrides.pageRange !== undefined && item.settings.pageRange.trim()) {
    parts.push(item.settings.pageRange.trim());
  }
  if (overrides.pagesPerSheet !== undefined) parts.push(`${item.settings.pagesPerSheet}-up`);
  if (overrides.scale !== undefined) {
    parts.push(item.settings.scale === "fit" ? labels.fit : "100%");
  }
  if (overrides.orientation !== undefined) {
    parts.push(formatOrientationLabel(item.settings.orientation, labels));
  }
  return parts.slice(0, 3).join(" · ");
}

/** 重试创建独立尝试；保留旧历史，重新从源文件准备临时产物。 */
export function retryQueueItem(item: QueueItem): QueueItem {
  const preservedSettings = { ...(item.submittedSettings ?? item.settings) };
  return {
    ...createQueueItem(item),
    settings: preservedSettings,
    overrides: item.overrides ? { ...item.overrides } : undefined,
    renderOptions: { ...item.renderOptions },
    printPath: "",
    preparing: true,
    fontFallbacks: undefined,
    systemJobId: undefined,
    error: undefined,
    finishedAt: undefined,
    submittedAt: undefined,
    submittedPrinter: undefined,
    submittedSettings: undefined,
    systemReasons: undefined,
    systemMessage: undefined,
    statusUnavailable: undefined,
    retryOf: item.id,
  };
}

export function formatBytes(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function createQueueItem(document: DocumentInfo): QueueItem {
  return {
    ...document,
    id: crypto.randomUUID(),
    settings: { ...DEFAULT_SETTINGS },
    renderOptions: { ...DEFAULT_RENDER_OPTIONS },
    state: "queued",
  };
}

function countPrintableSides(item: QueueItem) {
  if (!item.pages) return null;

  // CUPS page ranges address output pages. number-up groups document pages first,
  // so range and odd/even filtering must use the resulting output-page indexes.
  const outputPages = Math.ceil(item.pages / item.settings.pagesPerSheet);
  const intervals = parsePageRange(item.settings.pageRange);
  if (!intervals) return null;

  const pageNumbers = new Set<number>();
  if (!intervals.length) {
    for (let page = 1; page <= outputPages; page += 1) pageNumbers.add(page);
  } else {
    for (const [start, end] of intervals) {
      for (let page = start; page <= Math.min(outputPages, end); page += 1) {
        pageNumbers.add(page);
      }
    }
  }

  return [...pageNumbers].filter((page) => {
    if (item.settings.pageSet === "odd") return page % 2 === 1;
    if (item.settings.pageSet === "even") return page % 2 === 0;
    return true;
  }).length;
}

export function estimatePrintUsage(queue: QueueItem[], capabilities: PrinterCapabilities | null) {
  let printedPages = 0;
  let sheets = 0;
  let unknownItems = 0;

  for (const item of queue) {
    const sidesPerCopy = countPrintableSides(item);
    if (sidesPerCopy === null) {
      unknownItems += 1;
      continue;
    }
    const copies = Math.max(1, item.settings.copies);
    printedPages += sidesPerCopy * copies;
    const effectiveDuplex =
      capabilities && !capabilities.supportsDuplex ? "none" : item.settings.duplex;
    const sheetsPerCopy = effectiveDuplex === "none" ? sidesPerCopy : Math.ceil(sidesPerCopy / 2);
    sheets += sheetsPerCopy * copies;
  }

  return { printedPages, sheets, unknownItems };
}

export function supportsPrinterChoice(options: PrinterOption[], candidates: string[]) {
  return options.some((option) =>
    candidates.some((candidate) => option.value.toLowerCase() === candidate.toLowerCase()),
  );
}

/** 校验预设是否与当前打印机能力兼容，避免黑白/单面机上误亮不生效的预设。 */
export function isPresetCompatible(
  preset: PrintPreset,
  capabilities: PrinterCapabilities | null,
): boolean {
  if (!capabilities) return true;
  if (preset.settings.duplex && preset.settings.duplex !== "none" && !capabilities.supportsDuplex) {
    return false;
  }
  if (preset.settings.color && preset.settings.color !== "auto" && !capabilities.supportsColor) {
    return false;
  }
  if (
    preset.settings.media &&
    capabilities.media.length > 0 &&
    !capabilities.media.some(
      (option) => option.value.toLowerCase() === preset.settings.media!.toLowerCase(),
    )
  ) {
    return false;
  }
  return true;
}

/** 按当前实际生效参数实时匹配预设，消除切换文件/批次后的假激活状态。 */
export function matchPresetId(
  presets: readonly PrintPreset[],
  settings: PrintSettings,
  capabilities: PrinterCapabilities | null,
): string | null {
  const effective = normalizeSettingsForCapabilities(settings, capabilities);
  for (const preset of presets) {
    if (!isPresetCompatible(preset, capabilities)) continue;
    const entries = Object.entries(preset.settings) as Array<
      [keyof PrintSettings, PrintSettings[keyof PrintSettings]]
    >;
    if (!entries.length) continue;
    if (entries.every(([key, value]) => value === undefined || effective[key] === value)) {
      return preset.id;
    }
  }
  return null;
}

/** 将底层 OOXML/解析异常转换为可读、可操作的本地化说明，保留未知错误原貌便于排查。 */
export function formatDocumentError(
  error: unknown,
  fileName: string,
  labels: (typeof COPY)[keyof typeof COPY],
): string {
  const record =
    typeof error === "object" && error !== null ? (error as Record<string, unknown>) : null;
  const code = typeof record?.code === "string" ? record.code : "";
  const details =
    typeof record?.details === "object" && record.details !== null
      ? (record.details as Record<string, unknown>)
      : null;
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (
    code === "unsupported-content" ||
    rawMessage.includes("supported subset") ||
    rawMessage.includes("MODEL_SOURCE_UNSUPPORTED")
  ) {
    const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
    const legacyFormat =
      details?.format === "doc" || details?.format === "ppt" || details?.format === "xls"
        ? details.format
        : ext === "doc" || ext === "ppt" || ext === "xls"
          ? ext
          : null;
    if (legacyFormat) {
      const modern = legacyFormat === "doc" ? "docx" : legacyFormat === "ppt" ? "pptx" : "xlsx";
      return labels.errorLegacyUnsupported(legacyFormat, modern);
    }
    return labels.errorUnsupportedContent;
  }

  if (code === "unsupported-encryption" || /encrypt|password/i.test(rawMessage)) {
    return labels.errorEncryptedDocument;
  }

  if (code === "not-ooxml") {
    return labels.errorInvalidOfficeDocument;
  }

  if (code === "ooxml-resource-limit" || code === "ooxml-decoded-image-limit") {
    return labels.errorResourceLimit;
  }

  return rawMessage.replace(/^Error:\s*/, "");
}
