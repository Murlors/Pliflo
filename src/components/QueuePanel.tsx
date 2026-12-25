import {
  ArrowDown,
  ArrowDownAZ,
  ArrowUp,
  ArrowUpZA,
  FileCode,
  FileImage,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Plus,
  Presentation,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import type { RefObject } from "react";
import type { COPY } from "../app/i18n";
import type { DocumentFormat, JobState, QueueFilter, QueueItem } from "../app/types";
import { canRetryJob, formatBytes, isActiveJob, summarizeOverrides } from "../lib/print";
import { StatusIcon } from "./StatusIcon";

type QueuePanelProps = {
  items: QueueItem[];
  visibleItems: QueueItem[];
  selectedId: string | null;
  search: string;
  filter: QueueFilter;
  isDragging: boolean;
  counts: {
    all: number;
    ready: number;
    active: number;
    attention: number;
    completed: number;
    failed: number;
  };
  stateLabel: Record<JobState, string>;
  labels: (typeof COPY)[keyof typeof COPY];
  locked: boolean;
  sortedByNameAsc: boolean;
  sortStatus: string;
  searchInputRef: RefObject<HTMLInputElement | null>;
  onRemove: (id: string) => void;
  onRetry: (item: QueueItem) => void;
  onRetryFailed: () => void;
  onClearFinished: () => void;
  onChooseFiles: () => void;
  onSearchChange: (value: string) => void;
  onFilterChange: (filter: QueueFilter) => void;
  onSelect: (id: string) => void;
  onMove: (id: string, delta: -1 | 1) => void;
  onSortByName: () => void;
};

function FormatIcon({ format }: { format: DocumentFormat }) {
  if (format === "xlsx") return <FileSpreadsheet size={15} />;
  if (format === "pptx") return <Presentation size={15} />;
  if (format === "image") return <FileImage size={15} />;
  if (format === "markdown") return <FileCode size={15} />;
  return <FileText size={15} />;
}

export function QueuePanel({
  items,
  visibleItems,
  selectedId,
  search,
  filter,
  isDragging,
  counts,
  stateLabel,
  labels,
  locked,
  sortedByNameAsc,
  sortStatus,
  searchInputRef,
  onChooseFiles,
  onSearchChange,
  onFilterChange,
  onSelect,
  onRemove,
  onRetry,
  onRetryFailed,
  onClearFinished,
  onMove,
  onSortByName,
}: QueuePanelProps) {
  const filters: ReadonlyArray<[QueueFilter, string, number]> = [
    ["all", labels.filterAll, counts.all],
    ["ready", labels.filterReady, counts.ready],
    ["active", labels.filterActive, counts.active],
    ["attention", labels.filterAttention, counts.attention],
  ];

  const canReorder = !locked && !search.trim() && filter === "all";

  return (
    <aside
      className="workspace-island flex min-h-0 min-w-0 flex-col p-2.5"
      aria-label={labels.printQueue}
    >
      <div className="flex shrink-0 items-center gap-1.5 pb-2">
        <search className="search-field flex h-8 min-w-0 flex-1 items-center gap-1.5 px-2.5">
          <Search size={13} className="shrink-0" aria-hidden="true" />
          <input
            ref={searchInputRef}
            type="search"
            className="min-w-0 w-full text-xs"
            name="queue-search"
            autoComplete="off"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={labels.findBatch}
            aria-label={labels.searchDocuments}
          />
        </search>
        <button
          className="icon-button !h-8 !w-8"
          type="button"
          aria-pressed={sortedByNameAsc}
          disabled={locked || items.length < 2}
          onClick={onSortByName}
          title={sortedByNameAsc ? labels.sortByNameDesc : labels.sortByNameAsc}
          aria-label={sortedByNameAsc ? labels.sortByNameDesc : labels.sortByNameAsc}
        >
          {sortedByNameAsc ? <ArrowUpZA size={14} /> : <ArrowDownAZ size={14} />}
        </button>
        <button
          className="primary-button flex h-8 shrink-0 items-center gap-1 px-2.5 text-xs font-semibold"
          type="button"
          onClick={onChooseFiles}
          aria-label={labels.addFilesLabel}
        >
          <Plus size={14} />
          <span>{labels.addPdf}</span>
        </button>
      </div>

      <p className="visually-hidden" role="status">
        {sortStatus}
      </p>

      <div
        className="segmented-track mb-2 grid shrink-0 grid-cols-4 gap-0.5 text-[11px]"
        role="group"
        aria-label={labels.queueStatus}
      >
        {filters.map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            className={`h-6.5 px-1 tabular-nums ${filter === key ? "active" : ""}`}
            onClick={() => onFilterChange(key)}
          >
            {label} {count}
          </button>
        ))}
      </div>

      <div
        className={`file-list scroller min-h-0 flex-1 overflow-auto pr-0.5 ${
          isDragging ? "drag-active" : ""
        }`}
      >
        {!items.length ? (
          <button
            className="drop-zone flex min-h-56 w-full flex-col items-center justify-center gap-2 px-4 py-8 text-center"
            type="button"
            onClick={onChooseFiles}
          >
            <FilePlus2 size={22} className="text-accent-text" aria-hidden="true" />
            <strong className="text-sm font-semibold text-ink">{labels.dropPdfs}</strong>
            <span className="text-xs text-muted">{labels.chooseMac}</span>
          </button>
        ) : (
          <ol role="list" className="m-0 list-none space-y-0.5 p-0">
            {visibleItems.map((item, index) => {
              const isSelected = selectedId === item.id;
              const customSummary = summarizeOverrides(item, labels);
              const stateKey = item.preparing ? "preparing" : item.state;
              const isIdleReady = item.state === "queued" && !item.preparing;

              if (isIdleReady) {
                return (
                  <li
                    className={`file-row group relative px-2 py-1.5 ${
                      isSelected ? "selected" : ""
                    }`}
                    key={item.id}
                  >
                    <button
                      type="button"
                      className="flex w-full min-w-0 items-start gap-2 text-left"
                      aria-pressed={isSelected}
                      onClick={() => onSelect(item.id)}
                    >
                      <span
                        className={`mt-0.5 grid size-5 shrink-0 place-items-center ${
                          isSelected ? "text-accent-text" : "text-muted"
                        }`}
                        aria-hidden="true"
                      >
                        <FormatIcon format={item.format} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <strong
                          className="block truncate text-[13px] font-medium text-ink"
                          title={item.name}
                        >
                          {item.name}
                        </strong>
                        <span className="mt-0.5 flex h-5 min-w-0 items-center gap-1.5 text-xs tabular-nums text-muted">
                          <span className="shrink-0">
                            {item.pages ? labels.pages(item.pages) : labels.pagesUnknown} ·{" "}
                            {formatBytes(item.sizeBytes)}
                          </span>
                          {customSummary && (
                            <span
                              className="min-w-0 truncate font-medium text-accent-text"
                              title={customSummary}
                            >
                              · {customSummary}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>

                    <div className="row-action-rail pointer-events-none absolute right-1.5 bottom-1 flex items-center gap-0.5 pl-4 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                      {canReorder && items.length > 1 && (
                        <>
                          <button
                            type="button"
                            className="row-action-button inline-grid"
                            disabled={index === 0}
                            aria-label={`${labels.moveUp}: ${item.name}`}
                            title={labels.moveUp}
                            onClick={() => onMove(item.id, -1)}
                          >
                            <ArrowUp size={12} />
                          </button>
                          <button
                            type="button"
                            className="row-action-button inline-grid"
                            disabled={index === visibleItems.length - 1}
                            aria-label={`${labels.moveDown}: ${item.name}`}
                            title={labels.moveDown}
                            onClick={() => onMove(item.id, 1)}
                          >
                            <ArrowDown size={12} />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="row-action-button danger-hover inline-grid"
                        disabled={locked}
                        aria-label={`${labels.remove}: ${item.name}`}
                        title={labels.removeHint}
                        onClick={() => onRemove(item.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </li>
                );
              }

              const retryable = canRetryJob(item);
              const hasHoverActions = (canReorder && items.length > 1) || !isActiveJob(item);

              return (
                <li
                  className={`file-row group px-2 py-1.5 ${isSelected ? "selected" : ""}`}
                  key={item.id}
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                      aria-pressed={isSelected}
                      onClick={() => onSelect(item.id)}
                    >
                      <span
                        className={`mt-0.5 grid size-5 shrink-0 place-items-center ${
                          isSelected ? "text-accent-text" : "text-muted"
                        }`}
                        aria-hidden="true"
                      >
                        <FormatIcon format={item.format} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <strong
                          className="block truncate text-[13px] font-medium text-ink"
                          title={item.name}
                        >
                          {item.name}
                        </strong>
                        <span
                          className={`mt-0.5 block truncate text-xs tabular-nums ${
                            item.state === "failed" && item.error ? "text-status-err" : "text-muted"
                          }`}
                          title={item.state === "failed" && item.error ? item.error : undefined}
                        >
                          {item.state === "failed" && item.error
                            ? item.error
                            : `${item.pages ? labels.pages(item.pages) : labels.pagesUnknown} · ${formatBytes(item.sizeBytes)}`}
                        </span>
                        {item.statusUnavailable && (
                          <span className="mt-1 block text-[11px] text-status-err">
                            {labels.statusUnavailable}
                          </span>
                        )}
                      </div>
                    </button>
                  </div>

                  <div className="relative mt-1.5 flex h-6 items-center justify-between gap-1.5 pl-7">
                    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                      <span
                        className={`job-state inline-flex shrink-0 items-center gap-1 whitespace-nowrap px-1.5 py-0.5 text-[11px] font-medium leading-none state-${stateKey}`}
                      >
                        <StatusIcon state={item.state} preparing={item.preparing} />
                        <span>{item.preparing ? labels.preparing : stateLabel[item.state]}</span>
                      </span>
                      {customSummary && (
                        <span
                          className="min-w-0 truncate text-[11px] font-medium text-accent-text"
                          title={customSummary}
                        >
                          {customSummary}
                        </span>
                      )}
                    </div>

                    {hasHoverActions && (
                      <div
                        className={`row-action-rail pointer-events-none absolute top-0 flex items-center gap-0.5 pl-4 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 ${
                          retryable ? "right-[26px]" : "right-0"
                        }`}
                      >
                        {canReorder && items.length > 1 && (
                          <>
                            <button
                              type="button"
                              className="row-action-button inline-grid"
                              disabled={index === 0}
                              aria-label={`${labels.moveUp}: ${item.name}`}
                              title={labels.moveUp}
                              onClick={() => onMove(item.id, -1)}
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              className="row-action-button inline-grid"
                              disabled={index === visibleItems.length - 1}
                              aria-label={`${labels.moveDown}: ${item.name}`}
                              title={labels.moveDown}
                              onClick={() => onMove(item.id, 1)}
                            >
                              <ArrowDown size={12} />
                            </button>
                          </>
                        )}
                        {!isActiveJob(item) && (
                          <button
                            type="button"
                            className="row-action-button danger-hover inline-grid"
                            disabled={locked}
                            aria-label={`${labels.remove}: ${item.name}`}
                            title={labels.removeHint}
                            onClick={() => onRemove(item.id)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )}

                    {retryable && (
                      <button
                        type="button"
                        className="row-action-button relative z-[1] inline-grid"
                        disabled={locked}
                        aria-label={`${labels.retry}: ${item.name}`}
                        title={labels.retry}
                        onClick={() => onRetry(item)}
                      >
                        <RotateCcw size={12} />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {!!items.length && !visibleItems.length && (
          <p className="px-3 py-8 text-center text-xs text-muted">{labels.noSearchResults}</p>
        )}
      </div>

      {/* 批量清理/失败重试置于底部，避免数量在 0↔1 切换时顶推上方队列造成整列跳动。 */}
      {(counts.failed > 0 || counts.completed > 0) && (
        <div className="mt-2 flex shrink-0 flex-wrap gap-1.5 border-t border-line pt-2">
          {counts.failed > 0 && (
            <button
              className="surface-button h-7 px-2 text-xs font-medium"
              type="button"
              disabled={locked}
              onClick={onRetryFailed}
            >
              {labels.retryFailed}
            </button>
          )}
          {counts.completed > 0 && (
            <button
              className="surface-button h-7 px-2 text-xs font-medium"
              type="button"
              disabled={locked}
              onClick={onClearFinished}
              title={labels.removeHint}
            >
              {labels.clearFinished}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
