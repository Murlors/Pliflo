import { FileText } from "lucide-react";
import type { COPY } from "../app/i18n";
import type { JobState, QueueItem } from "../app/types";
import { canRetryJob } from "../lib/print";
import { describeReasons } from "../lib/printer-status";
import { PrintSummary } from "./PrintSummary";
import { StatusIcon } from "./StatusIcon";
import { ToolbarPopover } from "./ToolbarPopover";

type HistoryPopoverProps = {
  labels: (typeof COPY)[keyof typeof COPY];
  items: QueueItem[];
  stateLabel: Record<JobState, string>;
  onClose: () => void;
  locale: string;
  onRetry: (item: QueueItem) => void;
  canRetry: (item: QueueItem) => boolean;
  onInspect: (item: QueueItem) => void;
};

export function HistoryPopover({
  labels,
  items,
  stateLabel,
  onClose,
  locale,
  onRetry,
  canRetry,
  onInspect,
}: HistoryPopoverProps) {
  return (
    <ToolbarPopover
      title={labels.printHistory}
      caption={labels.historyCaption}
      onClose={onClose}
      className="right-12 max-h-[min(540px,calc(100vh-56px))] w-96"
    >
      {!items.length ? (
        <div className="px-4 py-10 text-center text-xs text-muted">{labels.historyEmpty}</div>
      ) : (
        <div className="divide-y divide-line">
          {items.map((item) => (
            <details
              className="disclosure-card px-3.5 py-2 transition-colors hover:bg-surface-hover"
              key={item.id}
              onToggle={(event) => {
                if (event.currentTarget.open) onInspect(item);
              }}
            >
              <summary className="flex min-h-9 items-center gap-2.5">
                <FileText size={15} className="shrink-0 text-muted" aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <strong className="truncate text-[13px] font-medium text-ink" title={item.name}>
                    {item.name}
                  </strong>
                  <small className="text-xs tabular-nums text-muted">
                    {stateLabel[item.state]}
                    {item.systemJobId ? ` · ${item.systemJobId}` : ""}
                  </small>
                </span>
                <span
                  className={`job-state inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-[11px] leading-none state-${item.state}`}
                >
                  <StatusIcon state={item.state} />
                  <span>{stateLabel[item.state]}</span>
                </span>
              </summary>

              <div className="field-card select-text mt-2 space-y-1.5 p-2.5 text-xs leading-relaxed break-words">
                <strong className="block text-ink">
                  {item.submittedSettings ? labels.submittedSettings : labels.legacySettings}
                </strong>
                <PrintSummary settings={item.submittedSettings ?? item.settings} labels={labels} />
                <p className="m-0 text-muted">
                  {labels.printer}:{" "}
                  <span className="text-ink">{item.submittedPrinter ?? labels.unknownPrinter}</span>
                </p>
                {item.submittedAt && (
                  <p className="m-0 tabular-nums text-muted">
                    {labels.submittedAt}:{" "}
                    <span className="text-ink">
                      {new Date(item.submittedAt).toLocaleString(locale)}
                    </span>
                  </p>
                )}
                <strong className="block pt-1 text-ink">{labels.systemReasons}</strong>
                <p className="m-0 text-muted">
                  {describeReasons(item.systemReasons ?? [], labels).join(" · ") ||
                    labels.noSystemReasons}
                </p>
                {!!item.systemReasons?.length && (
                  <p className="m-0 text-[11px] text-muted">{item.systemReasons.join(", ")}</p>
                )}
                {item.systemMessage && <p className="m-0 text-muted">{item.systemMessage}</p>}
                {item.statusUnavailable && (
                  <p className="m-0 text-status-err">{labels.statusUnavailable}</p>
                )}
                {item.error && <p className="m-0 text-status-err">{item.error}</p>}
                {canRetryJob(item) && (
                  <div className="pt-1.5">
                    <p className="m-0 mb-2 text-muted">{labels.retryWarning}</p>
                    <button
                      className="surface-button h-7.5 px-3 text-xs font-medium"
                      type="button"
                      disabled={!canRetry(item)}
                      onClick={() => onRetry(item)}
                    >
                      {labels.retry}
                    </button>
                  </div>
                )}
              </div>
            </details>
          ))}
        </div>
      )}
    </ToolbarPopover>
  );
}
