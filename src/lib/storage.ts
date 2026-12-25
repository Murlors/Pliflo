import { DEFAULT_PREFERENCES, DEFAULT_RENDER_OPTIONS, DEFAULT_SETTINGS } from "../app/constants";
import type { AppPreferences, Locale, PrintPreset, PrintSettings, QueueItem } from "../app/types";

export function loadInitialLocale(): Locale {
  const saved = localStorage.getItem("pliflo-locale");
  if (saved === "en" || saved === "zh-CN") return saved;
  return navigator.language.startsWith("zh") ? "zh-CN" : "en";
}

export function loadPreferences(): AppPreferences {
  try {
    const parsed = JSON.parse(
      localStorage.getItem("pliflo-preferences") ?? "{}",
    ) as Partial<AppPreferences>;
    const legacyTheme = localStorage.getItem("pliflo-theme");
    return {
      theme:
        parsed.theme === "system" || parsed.theme === "light" || parsed.theme === "dark"
          ? parsed.theme
          : legacyTheme === "light" || legacyTheme === "dark"
            ? legacyTheme
            : DEFAULT_PREFERENCES.theme,
      printerPreference:
        parsed.printerPreference === "last" ? "last" : DEFAULT_PREFERENCES.printerPreference,
      restoreBatch:
        typeof parsed.restoreBatch === "boolean"
          ? parsed.restoreBatch
          : DEFAULT_PREFERENCES.restoreBatch,
      historyRetention:
        parsed.historyRetention === "session" ||
        parsed.historyRetention === "30d" ||
        parsed.historyRetention === "forever"
          ? parsed.historyRetention
          : DEFAULT_PREFERENCES.historyRetention,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function loadCustomPresets(): PrintPreset[] {
  try {
    const parsed = JSON.parse(localStorage.getItem("pliflo-presets") ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is PrintPreset =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as PrintPreset).id === "string" &&
        typeof (entry as PrintPreset).name === "string" &&
        typeof (entry as PrintPreset).settings === "object" &&
        (entry as PrintPreset).settings !== null,
    );
  } catch {
    return [];
  }
}

export function saveCustomPresets(presets: PrintPreset[]) {
  localStorage.setItem("pliflo-presets", JSON.stringify(presets));
}

/** 记住上次的批次默认设置；单次易误印的份数和页码范围启动时重置。 */
export function loadStoredBatchSettings(): PrintSettings {
  try {
    const parsed = JSON.parse(
      localStorage.getItem("pliflo-batch-settings") ?? "{}",
    ) as Partial<PrintSettings>;
    return {
      ...DEFAULT_SETTINGS,
      duplex:
        parsed.duplex === "none" || parsed.duplex === "long" || parsed.duplex === "short"
          ? parsed.duplex
          : DEFAULT_SETTINGS.duplex,
      color:
        parsed.color === "auto" || parsed.color === "color" || parsed.color === "grayscale"
          ? parsed.color
          : DEFAULT_SETTINGS.color,
      orientation:
        parsed.orientation === "auto" ||
        parsed.orientation === "portrait" ||
        parsed.orientation === "landscape"
          ? parsed.orientation
          : DEFAULT_SETTINGS.orientation,
      media:
        typeof parsed.media === "string" && parsed.media.trim()
          ? parsed.media
          : DEFAULT_SETTINGS.media,
      scale:
        parsed.scale === "fit" || parsed.scale === "actual" ? parsed.scale : DEFAULT_SETTINGS.scale,
      pagesPerSheet:
        parsed.pagesPerSheet === 1 ||
        parsed.pagesPerSheet === 2 ||
        parsed.pagesPerSheet === 4 ||
        parsed.pagesPerSheet === 6 ||
        parsed.pagesPerSheet === 9 ||
        parsed.pagesPerSheet === 16
          ? parsed.pagesPerSheet
          : DEFAULT_SETTINGS.pagesPerSheet,
      reverse: typeof parsed.reverse === "boolean" ? parsed.reverse : DEFAULT_SETTINGS.reverse,
      collate: typeof parsed.collate === "boolean" ? parsed.collate : DEFAULT_SETTINGS.collate,
      pageSet:
        parsed.pageSet === "all" || parsed.pageSet === "odd" || parsed.pageSet === "even"
          ? parsed.pageSet
          : DEFAULT_SETTINGS.pageSet,
      tray: typeof parsed.tray === "string" ? parsed.tray : DEFAULT_SETTINGS.tray,
      quality:
        parsed.quality === "printer" ||
        parsed.quality === "draft" ||
        parsed.quality === "normal" ||
        parsed.quality === "high"
          ? parsed.quality
          : DEFAULT_SETTINGS.quality,
      copies: 1,
      pageRange: "",
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveStoredBatchSettings(settings: PrintSettings) {
  localStorage.setItem(
    "pliflo-batch-settings",
    JSON.stringify({ ...settings, copies: 1, pageRange: "" }),
  );
}

function parseStoredItems(key: string) {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "[]") as unknown;
    return Array.isArray(value) ? (value as QueueItem[]) : [];
  } catch {
    return [];
  }
}

function normalizeStoredItem(item: QueueItem): QueueItem {
  return {
    ...item,
    printPath: item.printPath || item.path,
    format: item.format || "pdf",
    generated: item.generated ?? false,
    settings: { ...DEFAULT_SETTINGS, ...item.settings },
    renderOptions: { ...DEFAULT_RENDER_OPTIONS, ...item.renderOptions },
  };
}

export function loadStoredBatch(preferences: AppPreferences): QueueItem[] {
  if (!preferences.restoreBatch) return [];

  return parseStoredItems("pliflo-batch")
    .map(normalizeStoredItem)
    .map((item) => {
      if (item.state === "failed") return { ...item, preparing: false };
      if (item.state === "submitted" || item.state === "printing" || item.state === "blocked") {
        return item.systemJobId
          ? { ...item, error: undefined, finishedAt: undefined }
          : {
              ...item,
              state: "failed" as const,
              error:
                "Submission state could not be restored because no system job ID was recorded.",
              finishedAt: Date.now(),
            };
      }
      if (item.state === "submitting") {
        return {
          ...item,
          state: "failed" as const,
          error:
            "Submission was interrupted before a system job ID was recorded. Review before retrying.",
          finishedAt: Date.now(),
        };
      }
      return {
        ...item,
        state: "queued" as const,
        printPath: item.generated ? "" : item.path,
        preparing: item.generated || undefined,
        fontFallbacks: item.generated ? undefined : item.fontFallbacks,
        systemJobId: undefined,
        error: undefined,
        finishedAt: undefined,
      };
    });
}

export function loadStoredHistory(preferences: AppPreferences): QueueItem[] {
  return preferences.historyRetention === "session"
    ? []
    : parseStoredItems("pliflo-history").map(normalizeStoredItem);
}

export function recoverStoredJobId(error?: string) {
  if (!error?.includes("unrecognized job id")) return null;
  return (
    error.match(/[A-Za-z0-9_.][A-Za-z0-9_.-]*-\d+/g)?.find((candidate) => {
      const suffix = candidate.slice(candidate.lastIndexOf("-") + 1);
      return suffix.length > 0 && /^\d+$/.test(suffix);
    }) ?? null
  );
}
