import { DEFAULT_PREFERENCES, DEFAULT_RENDER_OPTIONS, DEFAULT_SETTINGS } from "../app/constants";
import type { AppPreferences, Locale, PrintPreset, PrintSettings, QueueItem } from "../app/types";
import { isArchivableHistoryItem } from "./print";

function pickOne<T>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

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
    const legacyTheme = pickOne(
      localStorage.getItem("pliflo-theme"),
      ["light", "dark"] as const,
      DEFAULT_PREFERENCES.theme,
    );
    return {
      theme: pickOne(parsed.theme, ["system", "light", "dark"] as const, legacyTheme),
      printerPreference: pickOne(
        parsed.printerPreference,
        ["system", "last"] as const,
        DEFAULT_PREFERENCES.printerPreference,
      ),
      restoreBatch:
        typeof parsed.restoreBatch === "boolean"
          ? parsed.restoreBatch
          : DEFAULT_PREFERENCES.restoreBatch,
      historyRetention: pickOne(
        parsed.historyRetention,
        ["session", "30d", "forever"] as const,
        DEFAULT_PREFERENCES.historyRetention,
      ),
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
      duplex: pickOne(parsed.duplex, ["none", "long", "short"] as const, DEFAULT_SETTINGS.duplex),
      color: pickOne(parsed.color, ["auto", "color", "grayscale"] as const, DEFAULT_SETTINGS.color),
      orientation: pickOne(
        parsed.orientation,
        ["auto", "portrait", "landscape"] as const,
        DEFAULT_SETTINGS.orientation,
      ),
      media:
        typeof parsed.media === "string" && parsed.media.trim()
          ? parsed.media
          : DEFAULT_SETTINGS.media,
      scale: pickOne(parsed.scale, ["fit", "actual"] as const, DEFAULT_SETTINGS.scale),
      pagesPerSheet: pickOne(
        parsed.pagesPerSheet,
        [1, 2, 4, 6, 9, 16] as const,
        DEFAULT_SETTINGS.pagesPerSheet,
      ),
      reverse: typeof parsed.reverse === "boolean" ? parsed.reverse : DEFAULT_SETTINGS.reverse,
      collate: typeof parsed.collate === "boolean" ? parsed.collate : DEFAULT_SETTINGS.collate,
      pageSet: pickOne(parsed.pageSet, ["all", "odd", "even"] as const, DEFAULT_SETTINGS.pageSet),
      tray: typeof parsed.tray === "string" ? parsed.tray : DEFAULT_SETTINGS.tray,
      quality: pickOne(
        parsed.quality,
        ["printer", "draft", "normal", "high"] as const,
        DEFAULT_SETTINGS.quality,
      ),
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
    : parseStoredItems("pliflo-history")
        .map(normalizeStoredItem)
        .filter((item) => isArchivableHistoryItem(item) || Boolean(recoverStoredJobId(item.error)));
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
