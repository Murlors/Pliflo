import { X } from "lucide-react";
import type { COPY } from "../app/i18n";
import type { PrinterCapabilities, QueueItem } from "../app/types";
import { useDialogModal } from "../hooks/useDialogModal";
import { PrintSummary } from "./PrintSummary";

export function PrintReviewDialog({
  items,
  preparingCount,
  printer,
  capabilities,
  labels,
  onClose,
  onConfirm,
}: {
  items: QueueItem[];
  preparingCount: number;
  printer: string;
  capabilities: PrinterCapabilities | null;
  labels: (typeof COPY)[keyof typeof COPY];
  onClose: () => void;
  onConfirm: () => void;
}) {
  const ref = useDialogModal(onClose);

  return (
    <dialog
      ref={ref}
      {...({ closedby: "any" } as Record<string, string>)}
      className="modal-dialog w-140 max-w-[90vw]"
      aria-labelledby="review-title"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h2 id="review-title" className="m-0 text-lg font-semibold tracking-tight text-ink">
            {labels.reviewBatch}
          </h2>
          <p className="m-0 mt-1 text-xs leading-relaxed text-muted">{labels.reviewHint}</p>
          <p className="select-text m-0 mt-1 text-xs text-ink break-words">
            {labels.printer}: <strong>{printer}</strong>
          </p>
          {preparingCount > 0 && (
            <p className="m-0 mt-1 text-xs text-status-warn">
              {labels.reviewPreparingSkipped(preparingCount)}
            </p>
          )}
          {items.some((item) => item.retryOf) && (
            <p className="m-0 mt-1 text-xs text-status-err">{labels.retryWarning}</p>
          )}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={labels.backToSettings}
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>

      <div className="scroller max-h-[46vh] divide-y divide-line overflow-auto px-5">
        {items.map((item) => (
          <div key={item.id} className="py-3">
            <strong className="mb-1 block break-words text-sm font-medium text-ink">
              {item.name}
            </strong>
            <PrintSummary settings={item.settings} labels={labels} capabilities={capabilities} />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface px-5 py-3.5">
        <span className="text-xs text-muted">{labels.submissionNoteShort}</span>
        <div className="flex gap-2">
          <button
            type="button"
            className="surface-button h-9 px-3.5 text-xs font-medium"
            onClick={onClose}
          >
            {labels.backToSettings}
          </button>
          <button
            type="button"
            className="primary-button h-9 px-4 text-xs font-semibold"
            disabled={!items.length || !capabilities}
            onClick={onConfirm}
          >
            {labels.submitBatch} · {items.length}
          </button>
        </div>
      </div>
    </dialog>
  );
}
