import { convertFileSrc } from "@tauri-apps/api/core";
import { CircleAlert, Contrast, LoaderCircle, RotateCcw, Trash2, Type } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { COPY } from "../app/i18n";
import type { FontFallback, QueueItem } from "../app/types";
import { canRetryJob, isActiveJob } from "../lib/print";

type PdfPreviewPanelProps = {
  selected: QueueItem | null | undefined;
  queueRunning: boolean;
  labels: (typeof COPY)[keyof typeof COPY];
  onRemove: (id: string) => void;
  onRetry: (item: QueueItem) => void;
};

function FontFallbackNotice({
  fallbacks,
  labels,
}: {
  fallbacks: readonly FontFallback[];
  labels: (typeof COPY)[keyof typeof COPY];
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<Element | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const show = useCallback(() => {
    cancelClose();
    setPortalTarget(triggerRef.current?.closest("dialog") ?? document.body);
    setOpen(true);
  }, [cancelClose]);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 140);
  }, [cancelClose]);

  const closeNow = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const width = popoverRef.current?.offsetWidth ?? 280;
    const height = popoverRef.current?.offsetHeight ?? 96;
    const margin = 10;
    const left = Math.min(
      Math.max(margin, rect.left + rect.width / 2 - width / 2),
      window.innerWidth - width - margin,
    );
    const fitsAbove = rect.top - height - 8 >= margin;
    const top = fitsAbove ? rect.top - height - 6 : rect.bottom + 6;
    setCoords({ top, left });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeNow();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      closeNow();
    };
    const onScroll = () => closeNow();
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [closeNow, open, updatePosition]);

  const visible = fallbacks.slice(0, 6);
  const extra = fallbacks.length - visible.length;

  return (
    <span className="inline-flex shrink-0 items-center">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onMouseEnter={show}
        onMouseLeave={scheduleClose}
        onFocus={show}
        onBlur={scheduleClose}
        onClick={() => (open ? closeNow() : show())}
        className="inline-flex min-h-6 items-center gap-1 rounded px-1.5 py-0.5 text-xs text-status-warn transition-colors hover:bg-surface-hover"
      >
        <Type size={12} aria-hidden="true" />
        <span className="tabular-nums">{labels.fontFallbackBadge(fallbacks.length)}</span>
      </button>
      {open &&
        portalTarget &&
        createPortal(
          <div
            ref={popoverRef}
            id={id}
            role="tooltip"
            className="info-tip-popover font-fallback-popover"
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            style={
              coords
                ? { top: `${coords.top}px`, left: `${coords.left}px`, opacity: 1 }
                : { top: "-9999px", left: "-9999px", opacity: 0 }
            }
          >
            <p className="m-0 mb-1.5 text-muted">{labels.fontFallbackHint}</p>
            <ul role="list" className="m-0 list-none space-y-0.5 p-0">
              {visible.map((entry) => (
                <li
                  key={`${entry.requested}=>${entry.actual}`}
                  className="flex items-center gap-1.5 truncate"
                >
                  <span className="truncate font-medium text-ink">{entry.requested}</span>
                  <span className="shrink-0 text-muted" aria-hidden="true">
                    →
                  </span>
                  <span className="truncate text-muted">{entry.actual}</span>
                </li>
              ))}
            </ul>
            {extra > 0 && <p className="m-0 mt-1 text-muted">{labels.fontFallbackMore(extra)}</p>}
          </div>,
          portalTarget,
        )}
    </span>
  );
}

export function PdfPreviewPanel({
  selected,
  queueRunning,
  labels,
  onRemove,
  onRetry,
}: PdfPreviewPanelProps) {
  const [grayscalePreview, setGrayscalePreview] = useState(false);
  const canRemove = !!selected && !queueRunning && !isActiveJob(selected);
  const isGrayscale = grayscalePreview || selected?.settings.color === "grayscale";

  const effectiveBrief = selected
    ? [
        selected.settings.media,
        selected.settings.duplex === "none"
          ? labels.singleSided
          : selected.settings.duplex === "long"
            ? labels.longEdge
            : labels.shortEdge,
        labels.copiesSummary(selected.settings.copies),
        selected.settings.color === "auto"
          ? labels.printerDefault
          : selected.settings.color === "color"
            ? labels.color
            : labels.gray,
      ].join(" · ")
    : "";

  return (
    <main className="relative flex min-h-0 min-w-0 flex-col px-2">
      <div className="flex min-h-10 shrink-0 items-center justify-between gap-3 px-2 pb-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="m-0 truncate text-[15px] font-semibold text-ink" title={selected?.name}>
              {selected?.name ?? labels.noDocument}
            </h1>
            {selected && (
              <span className="shrink-0 text-xs uppercase text-muted">
                {selected.name.split(".").pop()?.toLowerCase() || selected.format}
              </span>
            )}
          </div>
          {effectiveBrief && (
            <p className="m-0 mt-0.5 truncate text-xs tabular-nums text-muted">{effectiveBrief}</p>
          )}
        </div>
        {canRemove && (
          <button
            className="icon-button danger-hover"
            type="button"
            title={labels.removeHint}
            aria-label={labels.removePdf}
            onClick={() => onRemove(selected.id)}
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[8px]">
        {selected?.printPath ? (
          <>
            <iframe
              className={`pdf-preview-frame h-full w-full border-0 ${
                isGrayscale ? "is-grayscale" : ""
              }`}
              title={labels.previewTitle(selected.name)}
              src={convertFileSrc(selected.printPath)}
            />
            {selected.preparing && (
              <div
                className="frosted-capsule absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 px-3 py-1.5 text-xs text-ink"
                role="status"
              >
                <LoaderCircle size={13} className="spin text-accent-text" />
                <span>{labels.preparingPreview}</span>
              </div>
            )}
          </>
        ) : selected?.preparing ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <div
              className="preview-placeholder-sheet flex flex-col justify-between"
              aria-hidden="true"
            >
              <div>
                <span className="w-4/5" />
                <span className="w-full" />
                <span className="w-3/5" />
              </div>
              <div className="flex items-center justify-center py-6">
                <LoaderCircle size={22} className="spin text-accent-text" />
              </div>
            </div>
            <div className="space-y-1">
              <p className="m-0 text-sm font-medium text-ink">{labels.preparingPreview}</p>
              <p className="m-0 text-xs text-muted">{labels.preparingPreviewHint}</p>
            </div>
          </div>
        ) : selected?.state === "failed" ? (
          <div className="field-card flex max-w-sm flex-col items-center gap-3 p-6 text-center">
            <CircleAlert size={24} className="text-status-err" aria-hidden="true" />
            <strong className="text-sm font-semibold text-ink">{labels.attention}</strong>
            {selected.error && (
              <p className="m-0 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
                {selected.error}
              </p>
            )}
            {canRetryJob(selected) && (
              <button
                type="button"
                className="surface-button inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium"
                disabled={queueRunning}
                onClick={() => onRetry(selected)}
              >
                <RotateCcw size={13} />
                <span>{labels.retry}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-4 text-center">
            <div className="preview-placeholder-sheet" aria-hidden="true">
              <span className="w-4/5" />
              <span className="w-full" />
              <span className="w-3/5" />
            </div>
            <p className="m-0 max-w-xs text-xs leading-relaxed text-muted">{labels.previewEmpty}</p>
          </div>
        )}
      </div>

      {selected && (
        <div className="flex shrink-0 items-center justify-center pt-2">
          <div className="frosted-capsule flex items-center gap-2 px-3 py-1 text-xs">
            <span className="tabular-nums text-muted">
              {selected.pages ? labels.pages(selected.pages) : labels.pdfDocument}
            </span>
            {selected.fontFallbacks && selected.fontFallbacks.length > 0 && !selected.preparing && (
              <>
                <span className="h-3 w-px bg-line-strong" aria-hidden="true" />
                <FontFallbackNotice fallbacks={selected.fontFallbacks} labels={labels} />
              </>
            )}
            <span className="h-3 w-px bg-line-strong" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={isGrayscale}
              onClick={() => setGrayscalePreview((value) => !value)}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs transition-colors ${
                isGrayscale ? "bg-accent-soft font-medium text-ink" : "text-muted hover:text-ink"
              }`}
            >
              <Contrast size={12} />
              <span>{labels.grayscalePreview}</span>
            </button>
            <span className="hidden h-3 w-px bg-line-strong xl:block" aria-hidden="true" />
            <span className="hidden text-muted xl:inline">{labels.previewNote}</span>
          </div>
        </div>
      )}
    </main>
  );
}
