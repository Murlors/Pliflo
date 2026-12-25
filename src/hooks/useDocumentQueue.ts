import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { COPY } from "../app/i18n";
import type {
  AppPreferences,
  DocumentRenderOptions,
  Locale,
  PrinterCapabilities,
  PrintSettings,
  QueueItem,
} from "../app/types";
import {
  cleanupGeneratedDocument,
  documentFormat,
  inspectSupportedFiles,
  prepareDocument,
  SUPPORTED_EXTENSIONS,
} from "../lib/documents";
import {
  applyBatchPatchToItem,
  canRetryJob,
  createQueueItem,
  diffSettings,
  formatDocumentError,
  isActiveJob,
  isEditableItem,
  isQueueSortedByNameAsc,
  normalizeSettingsForCapabilities,
  reorderItems,
  resetItemToBatch,
  retryQueueItem,
  sortQueueItemsByName,
  updateItemOverrides,
} from "../lib/print";
import { loadStoredBatch } from "../lib/storage";

type UseDocumentQueueOptions = {
  initialPreferences: AppPreferences;
  restoreBatch: boolean;
  locale: Locale;
  copy: (typeof COPY)[keyof typeof COPY];
  batchSettings: PrintSettings;
  queueRunningRef: RefObject<boolean>;
  onNotice: (message: string | null) => void;
  onArchiveRetried: (items: QueueItem[]) => void;
  onRetried: () => void;
};

/** 统一管理文档队列导入、串行本地 PDF 准备、排序、重试与临时产物清理。 */
export function useDocumentQueue({
  initialPreferences,
  restoreBatch,
  locale,
  copy,
  batchSettings,
  queueRunningRef,
  onNotice,
  onArchiveRetried,
  onRetried,
}: UseDocumentQueueOptions) {
  const [items, setItems] = useState<QueueItem[]>(() => loadStoredBatch(initialPreferences));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [preparationTick, setPreparationTick] = useState(0);
  const [sortStatus, setSortStatus] = useState("");

  const lastSelectedIdRef = useRef<string | null>(null);
  const preparingIdRef = useRef<string | null>(null);
  const preparationControllerRef = useRef<AbortController | null>(null);
  const preparationVersionsRef = useRef(new Map<string, number>());
  const pendingRenderOptionsRef = useRef(new Map<string, DocumentRenderOptions>());

  const selected = useMemo(
    () => items.find((item) => item.id === selectedId) ?? null,
    [items, selectedId],
  );

  const retriedSourceIds = useMemo(
    () => new Set(items.flatMap((item) => (item.retryOf ? [item.retryOf] : []))),
    [items],
  );

  const sortedByNameAsc = useMemo(() => isQueueSortedByNameAsc(items, locale), [items, locale]);

  const { pending, preparingCount, active, counts } = useMemo(() => {
    const readyList: QueueItem[] = [];
    const activeList: QueueItem[] = [];
    let preparing = 0;
    let attention = 0;
    let completedCount = 0;
    let failedCount = 0;

    for (const item of items) {
      if (item.state === "queued") {
        if (item.preparing) {
          preparing += 1;
          attention += 1;
        } else {
          readyList.push(item);
        }
      } else if (isActiveJob(item)) {
        activeList.push(item);
        if (item.state === "blocked") attention += 1;
      } else if (item.state === "completed") {
        completedCount += 1;
      } else if (item.state === "failed") {
        failedCount += 1;
        attention += 1;
      } else if (item.state === "cancelled" || item.state === "unconfirmed") {
        attention += 1;
      }
    }

    return {
      pending: readyList,
      preparingCount: preparing,
      active: activeList,
      counts: {
        all: items.length,
        ready: readyList.length,
        active: activeList.length,
        attention,
        completed: completedCount,
        failed: failedCount,
      },
    };
  }, [items]);

  useEffect(() => {
    if (selectedId) lastSelectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    void invoke("cleanup_stale_printable_pdfs").catch(() => undefined);
  }, []);

  // 切换打印机后按新设备能力归一化可编辑队列项。
  const normalizeItemsForCapabilities = useCallback((capabilities: PrinterCapabilities) => {
    setItems((current) => {
      let changed = false;
      const next = current.map((item) => {
        if (!isEditableItem(item)) return item;
        const normalized = normalizeSettingsForCapabilities(item.settings, capabilities);
        if (normalized === item.settings) return item;
        changed = true;
        return { ...item, settings: normalized };
      });
      return changed ? next : current;
    });
  }, []);

  // 串行准备队列，按版本丢弃过期结果并回收被替代的临时 PDF。
  useEffect(() => {
    if (preparingIdRef.current) return;
    const item = items.find((candidate) => candidate.state === "queued" && candidate.preparing);
    if (!item) return;

    const version = preparationVersionsRef.current.get(item.id) ?? 0;
    const renderOptions = pendingRenderOptionsRef.current.get(item.id) ?? item.renderOptions;
    const previousArtifact = item.printPath
      ? { generated: item.generated, printPath: item.printPath }
      : null;
    const controller = new AbortController();
    preparingIdRef.current = item.id;
    preparationControllerRef.current = controller;

    void prepareDocument(
      { path: item.path, name: item.name, sizeBytes: item.sizeBytes },
      renderOptions,
      controller.signal,
    )
      .then(async (prepared) => {
        if ((preparationVersionsRef.current.get(item.id) ?? 0) !== version) {
          await cleanupGeneratedDocument(prepared);
          return;
        }
        if (previousArtifact) await cleanupGeneratedDocument(previousArtifact);
        pendingRenderOptionsRef.current.delete(item.id);
        setItems((current) =>
          current.map((candidate) =>
            candidate.id === item.id
              ? {
                  ...candidate,
                  ...prepared,
                  renderOptions,
                  preparing: false,
                  error: undefined,
                  finishedAt: undefined,
                }
              : candidate,
          ),
        );
      })
      .catch((error) => {
        if ((preparationVersionsRef.current.get(item.id) ?? 0) !== version) return;
        pendingRenderOptionsRef.current.delete(item.id);
        if (previousArtifact) {
          setItems((current) =>
            current.map((candidate) =>
              candidate.id === item.id ? { ...candidate, preparing: false } : candidate,
            ),
          );
          onNotice(copy.renderOptionsError(formatDocumentError(error, item.name, copy)));
          return;
        }
        setItems((current) =>
          current.map((candidate) =>
            candidate.id === item.id
              ? {
                  ...candidate,
                  preparing: false,
                  state: "failed",
                  error: formatDocumentError(error, item.name, copy),
                  finishedAt: Date.now(),
                }
              : candidate,
          ),
        );
      })
      .finally(() => {
        preparingIdRef.current = null;
        if (preparationControllerRef.current === controller) {
          preparationControllerRef.current = null;
        }
        setPreparationTick((value) => value + 1);
      });
  }, [copy, items, onNotice, preparationTick]);

  // 独立持久化未完成批次。
  useEffect(() => {
    if (!restoreBatch) {
      localStorage.removeItem("pliflo-batch");
      return;
    }
    const batch = items.filter((item) =>
      ["queued", "submitting", "submitted", "printing", "blocked", "failed"].includes(item.state),
    );
    localStorage.setItem("pliflo-batch", JSON.stringify(batch));
  }, [items, restoreBatch]);

  const addPaths = useCallback(
    async (paths: string[]) => {
      try {
        const files = await inspectSupportedFiles(paths);
        if (!files.length) return;
        const fresh = files.flatMap((file) => {
          const format = documentFormat(file.path);
          if (!format) return [];
          return [
            {
              ...createQueueItem({
                ...file,
                printPath: "",
                pages: null,
                format,
                generated: format !== "pdf",
              }),
              settings: { ...batchSettings },
              preparing: !file.inspectionError,
              state: file.inspectionError ? ("failed" as const) : ("queued" as const),
              error: file.inspectionError,
            },
          ];
        });
        if (fresh.length) {
          setItems((current) => [...current, ...fresh]);
          setSelectedId((current) => current ?? fresh[0]?.id ?? null);
        }
        onNotice(null);
      } catch (error) {
        onNotice(copy.addFilesError(error));
      }
    },
    [batchSettings, copy, onNotice],
  );

  // 修复 React StrictMode 下异步注册拖放监听的卸载竞态。
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebviewWindow()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") setIsDragging(true);
        if (event.payload.type === "leave") setIsDragging(false);
        if (event.payload.type === "drop") {
          setIsDragging(false);
          void addPaths(event.payload.paths);
        }
      })
      .then((cleanup) => {
        if (disposed) cleanup();
        else unlisten = cleanup;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [addPaths]);

  const chooseFiles = useCallback(async () => {
    const result = await open({
      multiple: true,
      directory: false,
      filters: [{ name: "Documents", extensions: [...SUPPORTED_EXTENSIONS] }],
    });
    if (result) await addPaths(Array.isArray(result) ? result : [result]);
  }, [addPaths]);

  const updateItemSettings = useCallback(
    (id: string, patch: Partial<PrintSettings>) => {
      if (queueRunningRef.current) return;
      setItems((current) =>
        current.map((item) =>
          item.id === id ? updateItemOverrides(item, batchSettings, patch) : item,
        ),
      );
    },
    [batchSettings, queueRunningRef],
  );

  const applyBatchToItems = useCallback((nextBatch: PrintSettings) => {
    setItems((current) => current.map((item) => applyBatchPatchToItem(item, nextBatch)));
  }, []);

  const resetSelectedOverrides = useCallback(() => {
    if (!selected || queueRunningRef.current) return;
    setItems((current) =>
      current.map((item) =>
        item.id === selected.id ? resetItemToBatch(item, batchSettings) : item,
      ),
    );
  }, [batchSettings, queueRunningRef, selected]);

  const updateRenderOptions = useCallback(
    (id: string, patch: Partial<DocumentRenderOptions>) => {
      const item = items.find((candidate) => candidate.id === id);
      if (
        queueRunningRef.current ||
        !item ||
        item.state !== "queued" ||
        !["xlsx", "image", "markdown"].includes(item.format)
      ) {
        return;
      }
      const baseOptions = pendingRenderOptionsRef.current.get(id) ?? item.renderOptions;
      const nextOptions = { ...baseOptions, ...patch };
      preparationVersionsRef.current.set(id, (preparationVersionsRef.current.get(id) ?? 0) + 1);
      pendingRenderOptionsRef.current.set(id, nextOptions);
      if (preparingIdRef.current === id) preparationControllerRef.current?.abort();
      setItems((current) =>
        current.map((candidate) =>
          candidate.id === id ? { ...candidate, preparing: true, error: undefined } : candidate,
        ),
      );
    },
    [items, queueRunningRef],
  );

  const removeItems = useCallback(
    (ids: string[]) => {
      if (!ids.length || queueRunningRef.current) return;
      const removable = new Set<string>();
      for (const id of ids) {
        const item = items.find((candidate) => candidate.id === id);
        if (!item || isActiveJob(item)) continue;
        removable.add(id);
        preparationVersionsRef.current.set(id, (preparationVersionsRef.current.get(id) ?? 0) + 1);
        if (preparingIdRef.current === id) preparationControllerRef.current?.abort();
        pendingRenderOptionsRef.current.delete(id);
        void cleanupGeneratedDocument(item);
      }
      if (!removable.size) return;

      const remaining = items.filter((candidate) => !removable.has(candidate.id));
      setItems(remaining);

      if (selectedId && removable.has(selectedId)) {
        const oldIndex = items.findIndex((candidate) => candidate.id === selectedId);
        const nextSelection = remaining[Math.min(oldIndex, remaining.length - 1)]?.id ?? null;
        setSelectedId(nextSelection);
      }
    },
    [items, queueRunningRef, selectedId],
  );

  const moveItem = useCallback(
    (id: string, delta: -1 | 1) => {
      if (queueRunningRef.current) return;
      setItems((current) => {
        const index = current.findIndex((item) => item.id === id);
        if (index < 0) return current;
        return reorderItems(current, index, index + delta);
      });
    },
    [queueRunningRef],
  );

  const sortByName = useCallback(() => {
    if (queueRunningRef.current || items.length < 2) return;
    const willBeDesc = sortedByNameAsc;
    setItems((current) => sortQueueItemsByName(current, locale));
    setSortStatus(
      willBeDesc
        ? copy.sortedByNameDescStatus(items.length)
        : copy.sortedByNameAscStatus(items.length),
    );
  }, [copy, items.length, locale, queueRunningRef, sortedByNameAsc]);

  const retryItems = useCallback(
    (candidates: QueueItem[]) => {
      if (queueRunningRef.current) return;
      const retryable = candidates.filter(
        (item) => canRetryJob(item) && !retriedSourceIds.has(item.id),
      );
      if (!retryable.length) return;

      const inQueueIds = new Set(items.map((current) => current.id));
      const submittedRetries: QueueItem[] = [];
      const replacements = new Map<string, QueueItem>();
      const appended: QueueItem[] = [];

      for (const item of retryable) {
        const isInQueue = inQueueIds.has(item.id);
        const wasSubmitted = Boolean(item.systemJobId || item.submittedAt || item.submittedPrinter);

        // 从未提交系统的本地准备失败项原地重试，保留 DOM 节点与位置，避免整个队列跳动。
        if (isInQueue && !wasSubmitted) {
          preparationVersionsRef.current.set(
            item.id,
            (preparationVersionsRef.current.get(item.id) ?? 0) + 1,
          );
          if (preparingIdRef.current === item.id) preparationControllerRef.current?.abort();
          void cleanupGeneratedDocument(item);
          replacements.set(item.id, {
            ...item,
            printPath: "",
            preparing: true,
            state: "queued",
            fontFallbacks: undefined,
            error: undefined,
            finishedAt: undefined,
          });
          continue;
        }

        submittedRetries.push(item);
        const retry = retryQueueItem(item);
        if (isInQueue) {
          retry.settings = { ...item.settings };
          const overrides = diffSettings(retry.settings, batchSettings);
          retry.overrides = Object.keys(overrides).length ? overrides : undefined;
          replacements.set(item.id, retry);
        } else {
          appended.push(retry);
        }
        void cleanupGeneratedDocument(item);
      }

      if (submittedRetries.length) onArchiveRetried(submittedRetries);

      setItems((current) => [
        ...current.map((existing) => replacements.get(existing.id) ?? existing),
        ...appended,
      ]);

      const firstTarget = replacements.get(retryable[0].id) ?? appended[0];
      if (firstTarget) setSelectedId(firstTarget.id);
      onRetried();
      onNotice(submittedRetries.length ? copy.retryHint : null);
    },
    [
      batchSettings,
      copy.retryHint,
      items,
      onArchiveRetried,
      onNotice,
      onRetried,
      queueRunningRef,
      retriedSourceIds,
    ],
  );

  const selectRememberedFile = useCallback(() => {
    const remembered = lastSelectedIdRef.current;
    const target =
      (remembered && items.find((item) => item.id === remembered)?.id) ?? items[0]?.id ?? null;
    setSelectedId(target);
  }, [items]);

  return {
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
  };
}
