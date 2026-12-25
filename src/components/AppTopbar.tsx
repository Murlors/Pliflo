import { getCurrentWindow } from "@tauri-apps/api/window";
import { Archive, ChevronDown, Printer, RefreshCw, Settings2 } from "lucide-react";
import type { COPY } from "../app/i18n";
import type { PrinterInfo, PrinterStatus } from "../app/types";
import { Select } from "./Select";

type AppTopbarProps = {
  labels: (typeof COPY)[keyof typeof COPY];
  printers: PrinterInfo[];
  selectedPrinter: string;
  printerStatus: PrinterStatus | null;
  printerStatusUnavailable: boolean;
  locked: boolean;
  onPrinterChange: (printer: string) => void;
  onRefreshPrinters: () => void;
  onToggleHistory: () => void;
  onToggleSettings: () => void;
  onDragError: (error: unknown) => void;
};

function isMacPlatform() {
  return /mac/i.test(navigator.platform || navigator.userAgent);
}

export function AppTopbar({
  labels,
  printers,
  selectedPrinter,
  printerStatus,
  printerStatusUnavailable,
  locked,
  onPrinterChange,
  onRefreshPrinters,
  onToggleHistory,
  onToggleSettings,
  onDragError,
}: AppTopbarProps) {
  const isMac = isMacPlatform();
  const detected =
    printers.find((printer) => printer.name === selectedPrinter)?.state === "detected";
  const isOffline = printerStatus?.reasons.some(
    (reason) => reason.replace(/-(report|warning|error)$/, "") === "offline",
  );
  const hasFault =
    isOffline ||
    printerStatus?.state === "stopped" ||
    (printerStatus?.reasons.some((reason) => reason !== "none") ?? false);

  const healthColorClass =
    !detected || isOffline || printerStatus?.state === "stopped"
      ? "text-status-err"
      : hasFault || printerStatus?.state === "processing" || printerStatusUnavailable
        ? "text-status-warn"
        : "text-status-ok";

  const healthTitle = !detected
    ? labels.notConnected
    : isOffline
      ? labels.offline
      : printerStatus?.state === "stopped"
        ? labels.printerStopped
        : printerStatus?.state === "processing"
          ? labels.printerBusy
          : labels.printerReady;

  return (
    <header
      className={`grid h-10 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 px-3.5 select-none ${
        isMac ? "pl-20" : ""
      }`}
      data-tauri-drag-region
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        if ((event.target as HTMLElement).closest('button, select, input, [role="listbox"]'))
          return;
        void getCurrentWindow().startDragging().catch(onDragError);
      }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <div className="brand-mark flex items-end gap-0.5" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <span className="text-sm font-semibold tracking-tight text-ink">Pliflo</span>
      </div>

      <div className="printer-pill flex h-7.5 max-w-[min(420px,46vw)] items-center gap-1.5 px-2.5 text-xs">
        <span className={`status-dot ${healthColorClass}`} title={healthTitle} aria-hidden="true" />
        <Printer size={13} className="shrink-0 text-muted" aria-hidden="true" />
        <div className="relative flex min-w-0 flex-1 items-center">
          <Select
            className="w-full pr-4 text-xs font-medium"
            aria-label={labels.printer}
            value={selectedPrinter}
            disabled={locked}
            onValueChange={onPrinterChange}
          >
            {!printers.length && <option value="">{labels.noPrinters}</option>}
            {printers.map((printer) => (
              <option key={printer.name} value={printer.name}>
                {printer.name}
                {printer.isDefault ? ` (${labels.defaultPrinter})` : ""}
              </option>
            ))}
          </Select>
          <ChevronDown
            size={12}
            className="pointer-events-none absolute right-0 text-muted"
            aria-hidden="true"
          />
        </div>
        <button
          className="grid size-5.5 shrink-0 place-items-center rounded text-muted transition-colors hover:text-ink"
          type="button"
          disabled={locked}
          onClick={onRefreshPrinters}
          aria-label={labels.refresh}
          title={labels.refresh}
        >
          <RefreshCw size={12} />
        </button>
      </div>

      <div className="flex items-center justify-self-end gap-1.5">
        <button
          className="surface-button flex h-7 items-center gap-1.5 px-2.5 text-xs font-medium"
          type="button"
          onClick={onToggleHistory}
        >
          <Archive size={13} />
          <span>{labels.history}</span>
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label={labels.settings}
          title={labels.settings}
          onClick={onToggleSettings}
        >
          <Settings2 size={14} />
        </button>
      </div>
    </header>
  );
}
