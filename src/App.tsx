import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CircleAlert, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BUILT_IN_PRESETS, DEFAULT_PREFERENCES, DEFAULT_SETTINGS } from "./app/constants";
import { COPY } from "./app/i18n";
import type {
  AppPreferences,
  JobState,
  Locale,
  PrinterCapabilities,
  PrintPreset,
  PrintSettings,
  PrintStatus,
  QueueFilter,
  QueueItem,
  SubmitResult,
  Theme,
} from "./app/types";
import "./styles/app.css";
import { AppSettingsPopover } from "./components/AppSettingsPopover";
import { AppTopbar } from "./components/AppTopbar";
import { HistoryPopover } from "./components/HistoryPopover";
import { PdfPreviewPanel } from "./components/PdfPreviewPanel";
import { PrintReviewDialog } from "./components/PrintReviewDialog";
import { PrintSettingsPanel } from "./components/PrintSettingsPanel";
import { QueuePanel } from "./components/QueuePanel";
import { useDocumentQueue } from "./hooks/useDocumentQueue";
import { useJobPolling } from "./hooks/useJobPolling";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { usePrinters } from "./hooks/usePrinters";
import {
  diffSettings,
  estimatePrintUsage,
  isActiveJob,
  isArchivableHistoryItem,
  isTerminalState,
  isValidPageRange,
  normalizeSettingsForCapabilities,
} from "./lib/print";
import {
  loadCustomPresets,
  loadInitialLocale,
  loadPreferences,
  loadStoredBatchSettings,
  loadStoredHistory,
  recoverStoredJobId,
  saveCustomPresets,
  saveStoredBatchSettings,
} from "./lib/storage";

function App() {
  const [preferences, setPreferences] = useState<AppPreferences>(loadPreferences);
  const [systemTheme, setSystemTheme] = useState<Theme>(() =>
    window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark",
  );
  const [locale, setLocale] = useState<Locale>(loadInitialLocale);
  const [historyItems, setHistoryItems] = useState<QueueItem[]>(() =>
    loadStoredHistory(preferences),
  );
  const [customPresets, setCustomPresets] = useState<PrintPreset[]>(loadCustomPresets);
  const [batchSettings, setBatchSettings] = useState<PrintSettings>(loadStoredBatchSettings);
  const [queuePaused, setQueuePaused] = useState(false);
  const queuePausedRef = useRef(false);
  const queueRunningRef = useRef(false);
  const [queueRunning, setQueueRunning] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [notice, setNotice] = useState<string | null>(null);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [review, setReview] = useState<{ printer: string; items: QueueItem[] } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const archivedTerminalIdsRef = useRef(new Set(historyItems.map((item) => item.id)));
  const statusRequestsRef = useRef(new Set<string>());

  const theme = preferences.theme === "system" ? systemTheme : preferences.theme;
  const copy = COPY[locale];

  useEffect(() => {
    const unlisten = listen("print-spooling-close-blocked", () =>
      setNotice(copy.spoolingCloseBlocked),
    );
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [copy.spoolingCloseBlocked]);

  const archiveRetried = useCallback((retryable: QueueItem[]) => {
    setHistoryItems((current) => {
      const byId = new Map(current.map((item) => [item.id, item]));
      for (const item of retryable) if (!byId.has(item.id)) byId.set(item.id, item);
      return [...byId.values()];
    });
  }, []);

  const closeHistoryPopover = useCallback(() => setHistoryOpen(false), []);

  const {
    items,
    setItems,
    selectedId,
    setSelectedId,
    selected,
    isDragging,
    pending,
    preparingCount,
    active,
    counts,
    sortedByNameAsc,
    sortStatus,
    retriedSourceIds,
    chooseFiles,
    updateItemSettings,
    applyBatchToItems,
    normalizeItemsForCapabilities,
    resetSelectedOverrides,
    updateRenderOptions,
    removeItems,
    moveItem,
    sortByName,
    retryItems,
    selectRememberedFile,
  } = useDocumentQueue({
    initialPreferences: preferences,
    restoreBatch: preferences.restoreBatch,
    locale,
    copy,
    batchSettings,
    queueRunningRef,
    onNotice: setNotice,
    onArchiveRetried: archiveRetried,
    onRetried: closeHistoryPopover,
  });

  // 切换打印机后按新设备能力同步归一化批次默认与可编辑队列项。
  const handlePrinterCapabilities = useCallback(
    (capabilities: PrinterCapabilities) => {
      setBatchSettings((current) => normalizeSettingsForCapabilities(current, capabilities));
      normalizeItemsForCapabilities(capabilities);
    },
    [normalizeItemsForCapabilities],
  );

  const {
    printers,
    selectedPrinter,
    printerCapabilities,
    printerStatus,
    printerStatusUnavailable,
    refreshingPrinters,
    refreshPrinters,
    selectPrinter,
  } = usePrinters(preferences.printerPreference, setNotice, handlePrinterCapabilities);

  const stateLabel: Record<JobState, string> = useMemo(
    () => ({
      queued: copy.ready,
      submitting: copy.submitting,
      submitted: copy.waitingInSystem,
      printing: copy.printing,
      blocked: copy.blocked,
      completed: copy.completed,
      cancelled: copy.cancelled,
      unconfirmed: copy.completionUnconfirmed,
      failed: copy.attention,
    }),
    [copy],
  );

  const presets = useMemo(() => [...BUILT_IN_PRESETS, ...customPresets], [customPresets]);

  const history = useMemo(
    () => [...historyItems].sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0)),
    [historyItems],
  );

  const printEstimate = useMemo(
    () => estimatePrintUsage(pending, printerCapabilities),
    [pending, printerCapabilities],
  );

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items.filter((item) => {
      if (query && !item.name.toLowerCase().includes(query)) return false;
      if (filter === "all") return true;
      if (filter === "ready") return item.state === "queued" && !item.preparing;
      if (filter === "active") return isActiveJob(item);
      return (
        item.preparing ||
        item.state === "failed" ||
        item.state === "cancelled" ||
        item.state === "blocked" ||
        item.state === "unconfirmed"
      );
    });
  }, [filter, items, search]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("pliflo-preferences", JSON.stringify(preferences));
  }, [preferences]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const syncTheme = (event: MediaQueryListEvent) =>
      setSystemTheme(event.matches ? "light" : "dark");
    media.addEventListener("change", syncTheme);
    return () => media.removeEventListener("change", syncTheme);
  }, []);

  useEffect(() => {
    localStorage.setItem("pliflo-locale", locale);
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    saveCustomPresets(customPresets);
  }, [customPresets]);

  useEffect(() => {
    saveStoredBatchSettings(batchSettings);
  }, [batchSettings]);

  useEffect(() => {
    const freshTerminalItems = items.filter(
      (item) => isArchivableHistoryItem(item) && !archivedTerminalIdsRef.current.has(item.id),
    );
    if (!freshTerminalItems.length) return;
    for (const item of freshTerminalItems) archivedTerminalIdsRef.current.add(item.id);
    setHistoryItems((current) => {
      const byId = new Map(current.map((item) => [item.id, item]));
      for (const item of freshTerminalItems) byId.set(item.id, item);
      return [...byId.values()];
    });
  }, [items]);

  useEffect(() => {
    if (preferences.historyRetention === "session") {
      localStorage.removeItem("pliflo-history");
      return;
    }
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const storedHistory = history.filter(
      (item) =>
        (isArchivableHistoryItem(item) || Boolean(recoverStoredJobId(item.error))) &&
        (preferences.historyRetention === "forever" || (item.finishedAt ?? 0) >= cutoff),
    );
    localStorage.setItem("pliflo-history", JSON.stringify(storedHistory));
  }, [history, preferences.historyRetention]);

  useEffect(() => {
    const recoverable = historyItems.flatMap((item) => {
      if (item.state !== "failed" || item.systemJobId) return [];
      const jobId = recoverStoredJobId(item.error);
      return jobId ? [{ itemId: item.id, jobId }] : [];
    });

    for (const { itemId, jobId } of recoverable) {
      void invoke<PrintStatus>("get_print_job_status", { jobId })
        .then((status) => {
          if (status.state === "unknown") return;
          setHistoryItems((current) =>
            current.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    systemJobId: jobId,
                    state: status.state === "unknown" ? item.state : status.state,
                    systemReasons: status.reasons,
                    systemMessage: status.message,
                    error: undefined,
                    finishedAt: isTerminalState(status.state)
                      ? (item.finishedAt ?? Date.now())
                      : undefined,
                  }
                : item,
            ),
          );
        })
        .catch(() => undefined);
    }
    // Persisted false failures are reconciled once. Later jobs already store systemJobId directly.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useJobPolling(items, active.length > 0, statusRequestsRef, setItems);

  const applyBatchSettings = useCallback(
    (patch: Partial<PrintSettings>) => {
      if (queueRunningRef.current) return;
      setBatchSettings((currentBatch) => {
        const nextBatch = { ...currentBatch, ...patch };
        applyBatchToItems(nextBatch);
        return nextBatch;
      });
    },
    [applyBatchToItems],
  );

  const applyPreset = useCallback(
    (preset: PrintPreset) => {
      if (queueRunningRef.current) return;
      const merged = normalizeSettingsForCapabilities(
        { ...(selected?.settings ?? batchSettings), ...preset.settings },
        printerCapabilities,
      );
      const patch = diffSettings(merged, selected?.settings ?? batchSettings);
      if (selected) {
        updateItemSettings(selected.id, patch);
      } else {
        applyBatchSettings(patch);
      }
    },
    [applyBatchSettings, batchSettings, printerCapabilities, selected, updateItemSettings],
  );

  const saveCurrentPreset = useCallback(
    (customName: string) => {
      const source = selected?.settings ?? batchSettings;
      const nextIndex = customPresets.length + 1;
      const name = customName.trim() || copy.presetDefaultName(nextIndex);
      const preset: PrintPreset = {
        id: `custom-${crypto.randomUUID()}`,
        name,
        settings: {
          duplex: source.duplex,
          color: source.color,
          orientation: source.orientation,
          media: source.media,
          scale: source.scale,
          pagesPerSheet: source.pagesPerSheet,
          pageSet: source.pageSet,
          reverse: source.reverse,
          collate: source.collate,
          tray: source.tray,
          quality: source.quality,
        },
      };
      setCustomPresets((current) => [...current, preset]);
      setNotice(copy.presetSaved(name));
    },
    [batchSettings, copy, customPresets.length, selected],
  );

  const deleteCustomPreset = useCallback((id: string) => {
    setCustomPresets((current) => current.filter((preset) => preset.id !== id));
  }, []);

  async function submitOne(item: QueueItem) {
    if (!selectedPrinter) {
      setNotice(copy.selectPrinter);
      return false;
    }
    if (!printerCapabilities) {
      setNotice(copy.printerCapabilitiesUnavailable);
      return false;
    }
    if (!item.printPath || item.preparing) {
      setNotice(copy.addFilesError("The document is still being prepared."));
      return false;
    }
    setItems((current) =>
      current.map((candidate) =>
        candidate.id === item.id
          ? {
              ...candidate,
              state: "submitting",
              error: undefined,
              finishedAt: undefined,
              submittedPrinter: selectedPrinter,
              submittedSettings: { ...item.settings },
              submittedAt: Date.now(),
              systemReasons: undefined,
              systemMessage: undefined,
            }
          : candidate,
      ),
    );
    try {
      const result = await invoke<SubmitResult>("submit_print_job", {
        path: item.printPath,
        printer: selectedPrinter,
        settings: item.settings,
      });
      setItems((current) =>
        current.map((candidate) =>
          candidate.id === item.id
            ? { ...candidate, state: "submitted", systemJobId: result.jobId }
            : candidate,
        ),
      );
      return true;
    } catch (error) {
      const message = copy.submissionError(item.name, error);
      setItems((current) =>
        current.map((candidate) =>
          candidate.id === item.id
            ? { ...candidate, state: "failed", error: String(error), finishedAt: Date.now() }
            : candidate,
        ),
      );
      setNotice(message);
      return false;
    }
  }

  const openPrintReview = useCallback(() => {
    if (queueRunningRef.current || !printerCapabilities || !selectedPrinter || !pending.length) {
      return;
    }
    if (pending.some((item) => !isValidPageRange(item.settings.pageRange))) {
      setNotice(copy.invalidPageRange);
      return;
    }
    setReview({
      printer: selectedPrinter,
      items: pending.map((item) => ({
        ...item,
        settings: normalizeSettingsForCapabilities(item.settings, printerCapabilities),
      })),
    });
  }, [copy.invalidPageRange, pending, printerCapabilities, selectedPrinter]);

  async function startQueue() {
    if (!review || !printerCapabilities || queueRunningRef.current) return;
    const current = pending.map((item) => ({
      ...item,
      settings: normalizeSettingsForCapabilities(item.settings, printerCapabilities),
    }));
    if (
      review.printer !== selectedPrinter ||
      JSON.stringify(current) !== JSON.stringify(review.items)
    ) {
      setReview(null);
      setNotice(copy.batchReviewChanged);
      return;
    }
    const approved = review.items;
    setReview(null);
    queueRunningRef.current = true;
    setQueueRunning(true);
    queuePausedRef.current = false;
    if (queuePaused) setQueuePaused(false);
    try {
      for (const item of approved) {
        if (queuePausedRef.current) break;
        const submitted = await submitOne(item);
        if (!submitted) {
          queuePausedRef.current = true;
          setQueuePaused(true);
          break;
        }
      }
    } finally {
      queueRunningRef.current = false;
      setQueueRunning(false);
    }
  }

  async function cancelJob(item: QueueItem) {
    if (!item.systemJobId || !isActiveJob(item)) return;
    try {
      await invoke("cancel_print_job", { jobId: item.systemJobId });
      setNotice(copy.cancelRequested);
    } catch (error) {
      setNotice(copy.cancelError(error));
    }
  }

  async function inspectHistory(item: QueueItem) {
    if (
      !item.systemJobId ||
      item.systemReasons ||
      statusRequestsRef.current.has(item.systemJobId)
    ) {
      return;
    }
    statusRequestsRef.current.add(item.systemJobId);
    try {
      const status = await invoke<PrintStatus>("get_print_job_status", { jobId: item.systemJobId });
      setHistoryItems((current) =>
        current.map((candidate) =>
          candidate.id === item.id
            ? {
                ...candidate,
                systemReasons: status.reasons,
                systemMessage: status.message,
                statusUnavailable: false,
              }
            : candidate,
        ),
      );
    } catch {
      setHistoryItems((current) =>
        current.map((candidate) =>
          candidate.id === item.id ? { ...candidate, statusUnavailable: true } : candidate,
        ),
      );
    } finally {
      statusRequestsRef.current.delete(item.systemJobId);
    }
  }

  useKeyboardShortcuts({
    disabled: Boolean(review || historyOpen || settingsOpen),
    onAddFiles: () => void chooseFiles(),
    onFocusSearch: () => searchInputRef.current?.focus(),
    onOpenReview: openPrintReview,
    onSelectDelta: (delta) => {
      if (!visibleItems.length) return;
      const currentIndex = visibleItems.findIndex((item) => item.id === selectedId);
      const nextIndex =
        currentIndex < 0
          ? delta > 0
            ? 0
            : visibleItems.length - 1
          : Math.max(0, Math.min(visibleItems.length - 1, currentIndex + delta));
      setSelectedId(visibleItems[nextIndex]?.id ?? null);
    },
    onReorderDelta: (delta) => {
      if (!selectedId || search.trim() || filter !== "all") return;
      moveItem(selectedId, delta);
    },
    onRemoveSelected: () => {
      if (selectedId) removeItems([selectedId]);
    },
  });

  const settings = selected?.settings ?? batchSettings;
  const changeSetting = (patch: Partial<PrintSettings>) =>
    selected ? updateItemSettings(selected.id, patch) : applyBatchSettings(patch);

  return (
    <div
      className="app-shell relative flex h-screen min-h-0 flex-col overflow-hidden"
      data-theme={theme}
    >
      <AppTopbar
        labels={copy}
        printers={printers}
        selectedPrinter={selectedPrinter}
        printerStatus={printerStatus}
        printerStatusUnavailable={printerStatusUnavailable}
        locked={queueRunning}
        refreshingPrinters={refreshingPrinters}
        historyOpen={historyOpen}
        settingsOpen={settingsOpen}
        onPrinterChange={selectPrinter}
        onRefreshPrinters={() => void refreshPrinters()}
        onDragError={(error) => setNotice(copy.dragError(error))}
        onToggleHistory={() => {
          setSettingsOpen(false);
          setHistoryOpen((value) => !value);
        }}
        onToggleSettings={() => {
          setHistoryOpen(false);
          setSettingsOpen((value) => !value);
        }}
      />

      {/* 常驻 live region 容器，确保动态提示始终能被读屏播报。 */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none absolute left-1/2 top-12 z-40 -translate-x-1/2"
      >
        {notice && (
          <div className="notice-bar pointer-events-auto flex min-h-9 max-w-[min(600px,calc(100vw-32px))] items-center gap-2 px-3 py-1.5 text-xs">
            <CircleAlert size={14} className="shrink-0 text-status-warn" aria-hidden="true" />
            <span className="select-text min-w-0 [overflow-wrap:anywhere]">{notice}</span>
            <button
              className="ml-auto grid size-6 shrink-0 place-items-center rounded text-muted hover:text-ink"
              type="button"
              onClick={() => setNotice(null)}
              aria-label={copy.dismiss}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(276px,23vw)_minmax(420px,1fr)_326px] gap-2.5 px-2.5 pb-2.5 max-[1220px]:grid-cols-[276px_minmax(360px,1fr)_312px]">
        <QueuePanel
          items={items}
          visibleItems={visibleItems}
          selectedId={selected?.id ?? null}
          search={search}
          filter={filter}
          isDragging={isDragging}
          counts={counts}
          stateLabel={stateLabel}
          labels={copy}
          locked={queueRunning}
          sortedByNameAsc={sortedByNameAsc}
          sortStatus={sortStatus}
          searchInputRef={searchInputRef}
          onChooseFiles={() => void chooseFiles()}
          onSearchChange={setSearch}
          onFilterChange={setFilter}
          onSelect={setSelectedId}
          onMove={moveItem}
          onSortByName={sortByName}
          onRemove={(id) => removeItems([id])}
          onRetry={(item) => retryItems([item])}
          onRetryFailed={() => retryItems(items.filter((item) => item.state === "failed"))}
          onClearFinished={() =>
            removeItems(items.filter((item) => item.state === "completed").map((item) => item.id))
          }
        />

        <PdfPreviewPanel
          selected={selected}
          queueRunning={queueRunning}
          labels={copy}
          onRemove={(id) => removeItems([id])}
          onRetry={(item) => retryItems([item])}
        />

        <PrintSettingsPanel
          labels={copy}
          selectedPrinter={selectedPrinter}
          printerCapabilities={printerCapabilities}
          printerStatus={printerStatus}
          printerStatusUnavailable={printerStatusUnavailable}
          selected={selected}
          itemsLength={items.length}
          settings={settings}
          presets={presets}
          pendingCount={pending.length}
          activeItems={active}
          printEstimate={printEstimate}
          queueRunning={queueRunning}
          queuePaused={queuePaused}
          onReset={() => {
            changeSetting(normalizeSettingsForCapabilities(DEFAULT_SETTINGS, printerCapabilities));
          }}
          onResetFileOverrides={resetSelectedOverrides}
          onSelectBatch={() => setSelectedId(null)}
          onSelectFile={selectRememberedFile}
          onChangeSetting={changeSetting}
          onChangeRenderOptions={(patch) => {
            if (selected) updateRenderOptions(selected.id, patch);
          }}
          onApplyPreset={applyPreset}
          onSavePreset={saveCurrentPreset}
          onDeletePreset={deleteCustomPreset}
          onStartQueue={openPrintReview}
          onToggleQueuePause={() => {
            if (queuePaused) {
              openPrintReview();
              return;
            }
            queuePausedRef.current = true;
            setQueuePaused(true);
          }}
          onCancelJob={(item) => void cancelJob(item)}
        />
      </div>

      {historyOpen && (
        <HistoryPopover
          labels={copy}
          items={history}
          stateLabel={stateLabel}
          locale={locale}
          onRetry={(item) => retryItems([item])}
          canRetry={(item) => !queueRunning && !retriedSourceIds.has(item.id)}
          onInspect={(item) => void inspectHistory(item)}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {review && (
        <PrintReviewDialog
          items={review.items}
          preparingCount={preparingCount}
          printer={review.printer}
          capabilities={printerCapabilities}
          labels={copy}
          onClose={() => setReview(null)}
          onConfirm={() => void startQueue()}
        />
      )}

      {settingsOpen && (
        <AppSettingsPopover
          labels={copy}
          preferences={preferences}
          locale={locale}
          onClose={() => setSettingsOpen(false)}
          onPreferencesChange={(patch) => setPreferences((current) => ({ ...current, ...patch }))}
          onLocaleChange={setLocale}
          onClearHistory={() => {
            for (const item of items) {
              if (isArchivableHistoryItem(item)) {
                archivedTerminalIdsRef.current.add(item.id);
              }
            }
            setHistoryItems([]);
            localStorage.removeItem("pliflo-history");
          }}
          onReset={() => {
            setPreferences(DEFAULT_PREFERENCES);
            setLocale(navigator.language.startsWith("zh") ? "zh-CN" : "en");
            localStorage.removeItem("pliflo-last-printer");
          }}
        />
      )}
    </div>
  );
}

export default App;
