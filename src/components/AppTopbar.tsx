import { getCurrentWindow } from "@tauri-apps/api/window";
import { Archive, Printer, RefreshCw, Settings2 } from "lucide-react";
import { useId } from "react";
import type { COPY } from "../app/i18n";
import type { PrinterInfo, PrinterStatus } from "../app/types";
import { isPrinterOffline } from "../lib/printer-status";
import { Select } from "./Select";

type AppTopbarProps = {
  labels: (typeof COPY)[keyof typeof COPY];
  printers: PrinterInfo[];
  selectedPrinter: string;
  printerStatus: PrinterStatus | null;
  printerStatusUnavailable: boolean;
  locked: boolean;
  refreshingPrinters: boolean;
  historyOpen: boolean;
  settingsOpen: boolean;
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
  refreshingPrinters,
  historyOpen,
  settingsOpen,
  onPrinterChange,
  onRefreshPrinters,
  onToggleHistory,
  onToggleSettings,
  onDragError,
}: AppTopbarProps) {
  const logoGradId = useId();
  const isMac = isMacPlatform();
  const detected =
    printers.find((printer) => printer.name === selectedPrinter)?.state === "detected";
  const isOffline = isPrinterOffline(printerStatus);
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
        <svg className="size-5 shrink-0" viewBox="0 0 1024 1024" fill="none" aria-hidden="true">
          <defs>
            <linearGradient
              id={logoGradId}
              x1="512"
              y1="0"
              x2="512"
              y2="1024"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#246BE8" />
              <stop offset="100%" stopColor="#1249B0" />
            </linearGradient>
          </defs>
          <rect width="1024" height="1024" rx="240" fill={`url(#${logoGradId})`} />
          <rect
            x="208"
            y="234"
            width="122"
            height="540"
            rx="61"
            transform="rotate(-7 208 234)"
            fill="#A6CAFF"
          />
          <rect x="456" y="216" width="122" height="592" rx="61" fill="#FFFFFF" />
          <rect x="654" y="216" width="136" height="256" rx="68" fill="#FFFFFF" />
          <rect x="654" y="552" width="136" height="256" rx="68" fill="#A6CAFF" />
        </svg>
        <span className="text-sm font-semibold tracking-tight text-ink">Pliflo</span>
      </div>

      <div
        data-select-anchor
        className="printer-pill flex h-7.5 max-w-[min(420px,46vw)] items-center gap-1.5 px-2.5 text-xs"
      >
        <span className={`status-dot ${healthColorClass}`} title={healthTitle} aria-hidden="true" />
        <Printer size={13} className="shrink-0 text-muted" aria-hidden="true" />
        <Select
          className="min-w-0 flex-1 text-xs font-medium"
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
        <button
          className="grid size-5.5 shrink-0 place-items-center rounded-[5px] text-muted transition-[background-color,color,transform] duration-140 hover:bg-surface-hover hover:text-ink active:scale-90 disabled:opacity-40"
          type="button"
          disabled={locked || refreshingPrinters}
          onClick={onRefreshPrinters}
          aria-label={labels.refresh}
          title={labels.refresh}
        >
          <RefreshCw size={12} className={refreshingPrinters ? "spin" : undefined} />
        </button>
      </div>

      <div className="flex items-center justify-self-end gap-1.5">
        <button
          className="surface-button flex h-7 items-center gap-1.5 px-2.5 text-xs font-medium"
          type="button"
          data-popover-trigger="history"
          aria-expanded={historyOpen}
          onClick={onToggleHistory}
        >
          <Archive size={13} />
          <span>{labels.history}</span>
        </button>
        <button
          className="icon-button"
          type="button"
          data-popover-trigger="settings"
          aria-label={labels.settings}
          aria-expanded={settingsOpen}
          title={labels.settings}
          onClick={onToggleSettings}
        >
          <Settings2 size={14} />
        </button>
      </div>
    </header>
  );
}
