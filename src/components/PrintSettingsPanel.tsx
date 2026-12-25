import { Select } from "./Select";
import { InfoTip } from "./InfoTip";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  CircleAlert,
  File,
  FlipHorizontal2,
  FlipVertical2,
  Pause,
  Play,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { COPY } from "../app/i18n";
import type {
  DocumentRenderOptions,
  PrinterCapabilities,
  PrintPreset,
  PrintSettings,
  PrinterStatus,
  QueueItem,
} from "../app/types";
import {
  isPresetCompatible,
  isValidPageRange,
  matchPresetId,
  overrideCount,
  supportsPrinterChoice,
} from "../lib/print";
import { describeReasons } from "../lib/printer-status";
import { StatusIcon } from "./StatusIcon";

type PrintEstimate = {
  sheets: number;
  printedPages: number;
  unknownItems: number;
};

type PrintSettingsPanelProps = {
  labels: (typeof COPY)[keyof typeof COPY];
  selectedPrinter: string;
  printerCapabilities: PrinterCapabilities | null;
  printerStatus: PrinterStatus | null;
  printerStatusUnavailable: boolean;
  selected: QueueItem | null;
  itemsLength: number;
  settings: PrintSettings;
  presets: readonly PrintPreset[];
  pendingCount: number;
  activeItems: QueueItem[];
  printEstimate: PrintEstimate;
  queueRunning: boolean;
  queuePaused: boolean;
  onReset: () => void;
  onResetFileOverrides: () => void;
  onSelectBatch: () => void;
  onSelectFile: () => void;
  onChangeSetting: (patch: Partial<PrintSettings>) => void;
  onChangeRenderOptions: (patch: Partial<DocumentRenderOptions>) => void;
  onApplyPreset: (preset: PrintPreset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
  onStartQueue: () => void;
  onToggleQueuePause: () => void;
  onCancelJob: (item: QueueItem) => void;
};

export function PrintSettingsPanel({
  labels,
  selectedPrinter,
  printerCapabilities,
  printerStatus,
  printerStatusUnavailable,
  selected,
  itemsLength,
  settings,
  presets,
  pendingCount,
  activeItems,
  printEstimate,
  queueRunning,
  queuePaused,
  onReset,
  onResetFileOverrides,
  onSelectBatch,
  onSelectFile,
  onChangeSetting,
  onChangeRenderOptions,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
  onStartQueue,
  onToggleQueuePause,
  onCancelJob,
}: PrintSettingsPanelProps) {
  const idPrefix = useId();
  const locked = queueRunning;
  const settingsLocked =
    locked || (!!selected && !["queued", "failed", "cancelled"].includes(selected.state));

  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState("");
  const [copiesDraft, setCopiesDraft] = useState<string | null>(null);

  const commitCopiesDraft = () => {
    if (copiesDraft === null) return;
    const parsed = Number.parseInt(copiesDraft.trim(), 10);
    setCopiesDraft(null);
    if (Number.isFinite(parsed) && parsed >= 1) {
      const clamped = Math.min(99, Math.max(1, parsed));
      if (clamped !== settings.copies) onChangeSetting({ copies: clamped });
    }
  };

  const printerOffline = printerStatus?.reasons.some(
    (reason) => reason.replace(/-(report|warning|error)$/, "") === "offline",
  );
  // 离线时设备故障可能是缓存状态，恢复连接后再展示具体原因。
  const alerts = printerOffline
    ? [labels.offline]
    : describeReasons(printerStatus?.reasons ?? [], labels);
  if (
    !printerOffline &&
    printerStatus?.state === "stopped" &&
    !alerts.includes(labels.printerStopped)
  ) {
    alerts.push(labels.printerStopped);
  }

  const pageRangeValid = isValidPageRange(settings.pageRange);
  const customCount = selected ? overrideCount(selected) : 0;
  const duplexSupported = !!printerCapabilities?.supportsDuplex;
  const colorSupported = !!printerCapabilities?.supportsColor;
  const effectiveDuplex = duplexSupported ? settings.duplex : "none";
  const effectiveColor = colorSupported ? settings.color : "auto";

  const matchedPresetId = useMemo(
    () => matchPresetId(presets, settings, printerCapabilities),
    [presets, settings, printerCapabilities],
  );
  const matchedPreset = useMemo(
    () => presets.find((preset) => preset.id === matchedPresetId) ?? null,
    [presets, matchedPresetId],
  );

  const presetLabel = (preset: PrintPreset) => {
    if (preset.id === "office") return labels.presetOffice;
    if (preset.id === "color-deck") return labels.presetColor;
    if (preset.id === "draft-2up") return labels.presetDraft;
    return preset.name;
  };

  const advancedSummary = useMemo(() => {
    const parts: string[] = [];
    if (settings.pagesPerSheet > 1) parts.push(`${settings.pagesPerSheet}-up`);
    if (settings.pageSet === "odd") parts.push(labels.oddPages);
    if (settings.pageSet === "even") parts.push(labels.evenPages);
    if (settings.reverse) parts.push(labels.reverseOrder);
    if (settings.tray) {
      const trayLabel =
        printerCapabilities?.trays.find((t) => t.value === settings.tray)?.label ?? settings.tray;
      parts.push(trayLabel);
    }
    if (settings.quality !== "printer") {
      parts.push(
        settings.quality === "draft"
          ? labels.qualityDraft
          : settings.quality === "high"
            ? labels.qualityHigh
            : labels.qualityNormal,
      );
    }
    return parts.join(" · ");
  }, [labels, printerCapabilities, settings]);

  const submitPresetSave = () => {
    onSavePreset(presetNameDraft.trim());
    setPresetNameDraft("");
    setSavingPreset(false);
  };

  return (
    <aside
      className="workspace-island flex min-h-0 min-w-0 flex-col p-3"
      aria-label={labels.printSetup}
    >
      {(alerts.length > 0 || printerStatusUnavailable || printerStatus?.message) && (
        <div
          className="mb-2.5 flex max-h-18 shrink-0 items-start gap-2 overflow-auto rounded-[8px] border border-[var(--status-warn-line)] bg-[var(--status-warn-bg)] px-2.5 py-2 text-xs leading-snug text-status-warn"
          role="status"
          aria-label={labels.printerAlerts}
        >
          <CircleAlert size={14} className="mt-0.5 shrink-0" />
          <div className="min-w-0 break-words">
            {alerts.length > 0 && <p className="m-0 font-medium">{alerts.join(" · ")}</p>}
            {!printerOffline && printerStatus?.message && (
              <p className="m-0 mt-0.5">{printerStatus.message}</p>
            )}
            {printerStatusUnavailable && <p className="m-0 mt-0.5">{labels.statusUnavailable}</p>}
          </div>
        </div>
      )}

      {/* Scope Switch + Explicit Override State (Top hierarchy: target first, then parameters) */}
      <div className="mb-2 shrink-0">
        <div
          className="segmented-track grid grid-cols-2 gap-0.5 text-xs"
          role="group"
          aria-label={labels.scopeDetails}
        >
          <button
            className={`h-7 font-medium ${!selected ? "active" : ""}`}
            type="button"
            aria-pressed={!selected}
            disabled={locked}
            onClick={onSelectBatch}
          >
            {labels.batch}
          </button>
          <button
            className={`h-7 font-medium ${selected ? "active" : ""}`}
            type="button"
            aria-pressed={!!selected}
            disabled={!itemsLength || locked}
            onClick={onSelectFile}
          >
            {labels.file}
          </button>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5 text-xs">
          <span className="min-w-0 truncate text-muted" title={selected?.name}>
            {settingsLocked && !locked
              ? labels.settingsLocked
              : !selected
                ? labels.batchScopeCompact
                : customCount > 0
                  ? labels.fileCustomized(customCount)
                  : labels.fileInheritsBatch}
          </span>
          {selected && customCount > 0 && !settingsLocked && (
            <button
              type="button"
              onClick={onResetFileOverrides}
              className="shrink-0 text-xs font-medium text-accent-text hover:underline"
            >
              {labels.resetToBatch}
            </button>
          )}
        </div>
      </div>

      {/* Compact Presets Dropdown Row (macOS-style, real-time match, capability-aware) */}
      <div className="mb-2.5 shrink-0">
        {savingPreset ? (
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              submitPresetSave();
            }}
          >
            <input
              autoFocus
              type="text"
              maxLength={32}
              value={presetNameDraft}
              onChange={(event) => setPresetNameDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Escape") {
                  setSavingPreset(false);
                  setPresetNameDraft("");
                }
              }}
              placeholder={labels.savePresetPlaceholder}
              aria-label={labels.savePresetPlaceholder}
              className="surface-button h-7.5 min-w-0 flex-1 px-2 text-xs text-ink outline-none"
            />
            <button
              type="submit"
              className="icon-button"
              title={labels.confirmSave}
              aria-label={labels.confirmSave}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className="icon-button"
              title={labels.cancel}
              aria-label={labels.cancel}
              onClick={() => {
                setSavingPreset(false);
                setPresetNameDraft("");
              }}
            >
              <X size={13} />
            </button>
          </form>
        ) : (
          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <Select
                aria-label={labels.presets}
                disabled={settingsLocked}
                className="surface-button h-7.5 w-full pl-2.5 pr-7 text-xs"
                value={matchedPresetId ?? "__custom__"}
                onValueChange={(value) => {
                  const found = presets.find((preset) => preset.id === value);
                  if (found) onApplyPreset(found);
                }}
              >
                <option value="__custom__" disabled>
                  {labels.presets}: {labels.presetCustom}
                </option>
                {presets.map((preset) => (
                  <option
                    key={preset.id}
                    value={preset.id}
                    disabled={!isPresetCompatible(preset, printerCapabilities)}
                  >
                    {labels.presets}: {presetLabel(preset)}
                  </option>
                ))}
              </Select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
            </div>
            <button
              type="button"
              disabled={settingsLocked}
              onClick={() => {
                setPresetNameDraft("");
                setSavingPreset(true);
              }}
              className="icon-button"
              title={labels.savePreset}
              aria-label={labels.savePreset}
            >
              <BookmarkPlus size={13} />
            </button>
            {matchedPreset && !matchedPreset.builtIn && (
              <button
                type="button"
                disabled={settingsLocked}
                onClick={() => onDeletePreset(matchedPreset.id)}
                className="icon-button hover:text-status-err"
                title={`${labels.deletePreset}: ${matchedPreset.name}`}
                aria-label={`${labels.deletePreset}: ${matchedPreset.name}`}
              >
                <Trash2 size={13} />
              </button>
            )}
            <button
              className="icon-button"
              type="button"
              disabled={settingsLocked}
              onClick={onReset}
              title={labels.reset}
              aria-label={labels.resetSettings}
            >
              <RotateCcw size={13} />
            </button>
          </div>
        )}
      </div>

      {/* Main Scrollable Inspector Body */}
      <fieldset
        className="settings-fieldset scroller m-0 min-h-0 flex-1 space-y-2.5 overflow-auto border-0 p-0 pr-0.5"
        disabled={settingsLocked}
      >
        {/* Contextual Format Options: XLSX / Markdown / Image */}
        {selected?.format === "xlsx" && (
          <div className="context-card space-y-2 p-2.5">
            <div className="flex items-center justify-between text-xs">
              <strong className="flex items-center gap-1 font-semibold text-ink">
                <span>
                  {labels.documentOptions} ·{" "}
                  {(selected.name.split(".").pop() || "XLSX").toUpperCase()}
                </span>
                <InfoTip
                  text={labels.tipXlsxScale}
                  label={labels.moreInfoAbout(labels.spreadsheetScale)}
                />
              </strong>
              <span className="text-[11px] text-muted">{labels.fileOnlyHint}</span>
            </div>
            <div className="relative">
              <Select
                aria-label={labels.sheets}
                className="surface-button h-7.5 w-full pl-2 pr-6 text-xs"
                value={selected.renderOptions.xlsxSheet}
                onValueChange={(value) =>
                  onChangeRenderOptions({
                    xlsxSheet: value === "all" ? "all" : Number(value),
                  })
                }
              >
                <option value="all">{labels.allSheets}</option>
                {selected.sheetNames?.map((name, index) => (
                  <option key={`${index}-${name}`} value={index}>
                    {name}
                  </option>
                ))}
              </Select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                aria-hidden="true"
              />
            </div>
            <div
              className="segmented-track grid grid-cols-3 text-[11px]"
              role="group"
              aria-label={labels.spreadsheetScale}
            >
              <button
                type="button"
                aria-pressed={selected.renderOptions.xlsxScale === "fit-width"}
                className={`h-6.5 ${selected.renderOptions.xlsxScale === "fit-width" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ xlsxScale: "fit-width" })}
              >
                {labels.fitWidth}
              </button>
              <button
                type="button"
                aria-pressed={selected.renderOptions.xlsxScale === "fit-page"}
                className={`h-6.5 ${selected.renderOptions.xlsxScale === "fit-page" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ xlsxScale: "fit-page" })}
              >
                {labels.fitPage}
              </button>
              <button
                type="button"
                aria-pressed={selected.renderOptions.xlsxScale === "actual"}
                className={`h-6.5 ${selected.renderOptions.xlsxScale === "actual" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ xlsxScale: "actual" })}
              >
                100%
              </button>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div
                className="segmented-track grid w-28 shrink-0 grid-cols-2 text-[11px]"
                role="group"
                aria-label={labels.sheetOrientation}
              >
                <button
                  type="button"
                  aria-pressed={selected.renderOptions.xlsxOrientation !== "portrait"}
                  className={`h-6.5 ${selected.renderOptions.xlsxOrientation !== "portrait" ? "active" : ""}`}
                  onClick={() => onChangeRenderOptions({ xlsxOrientation: "landscape" })}
                >
                  {labels.landscape}
                </button>
                <button
                  type="button"
                  aria-pressed={selected.renderOptions.xlsxOrientation === "portrait"}
                  className={`h-6.5 ${selected.renderOptions.xlsxOrientation === "portrait" ? "active" : ""}`}
                  onClick={() => onChangeRenderOptions({ xlsxOrientation: "portrait" })}
                >
                  {labels.portrait}
                </button>
              </div>
              <label className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted">
                <span className="truncate">{labels.showSheetHeaders}</span>
                <input
                  type="checkbox"
                  role="switch"
                  {...({ switch: "" } as Record<string, string>)}
                  className="switch-input"
                  checked={!!selected.renderOptions.xlsxHeaders}
                  onChange={(event) => onChangeRenderOptions({ xlsxHeaders: event.target.checked })}
                />
              </label>
            </div>
          </div>
        )}

        {selected?.format === "markdown" && (
          <div className="context-card space-y-2 p-2.5">
            <div className="flex items-center justify-between text-xs">
              <strong className="flex items-center gap-1 font-semibold text-ink">
                <span>
                  {labels.documentOptions} · {labels.markdownDensity}
                </span>
                <InfoTip
                  text={labels.tipMarkdownDensity}
                  label={labels.moreInfoAbout(labels.markdownDensity)}
                />
              </strong>
              <span className="text-[11px] text-muted">{labels.fileOnlyHint}</span>
            </div>
            <div className="segmented-track grid grid-cols-2 text-xs">
              <button
                type="button"
                aria-pressed={selected.renderOptions.markdownDensity !== "compact"}
                className={`h-7 ${selected.renderOptions.markdownDensity !== "compact" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ markdownDensity: "normal" })}
              >
                {labels.densityNormal}
              </button>
              <button
                type="button"
                aria-pressed={selected.renderOptions.markdownDensity === "compact"}
                className={`h-7 ${selected.renderOptions.markdownDensity === "compact" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ markdownDensity: "compact" })}
              >
                {labels.densityCompact}
              </button>
            </div>
          </div>
        )}

        {selected?.format === "image" && (
          <div className="context-card space-y-2 p-2.5">
            <div className="flex items-center justify-between text-xs">
              <strong className="font-semibold text-ink">{labels.documentOptions}</strong>
              <span className="text-[11px] text-muted">{labels.fileOnlyHint}</span>
            </div>
            <div className="segmented-track grid grid-cols-2 text-xs">
              <button
                type="button"
                aria-pressed={selected.renderOptions.imageSizing === "fit"}
                className={`h-7 ${selected.renderOptions.imageSizing === "fit" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ imageSizing: "fit" })}
              >
                {labels.fit}
              </button>
              <button
                type="button"
                aria-pressed={selected.renderOptions.imageSizing === "actual"}
                className={`h-7 ${selected.renderOptions.imageSizing === "actual" ? "active" : ""}`}
                onClick={() => onChangeRenderOptions({ imageSizing: "actual" })}
              >
                {labels.actualSize}
              </button>
            </div>
          </div>
        )}

        {/* Graphic Paper-Flip Duplex Selector */}
        <div>
          <span className="mb-1.5 flex items-center gap-1 text-xs text-muted">
            <span>{labels.twoSidedPrinting}</span>
            <InfoTip
              text={labels.tipTwoSided}
              label={labels.moreInfoAbout(labels.twoSidedPrinting)}
            />
          </span>
          <div
            className="grid grid-cols-3 gap-1.5"
            role="group"
            aria-label={labels.twoSidedPrinting}
          >
            {(
              [
                ["none", labels.off, File],
                ["long", labels.longEdge, FlipHorizontal2],
                ["short", labels.shortEdge, FlipVertical2],
              ] as const
            ).map(([value, text, Icon]) => (
              <button
                key={value}
                type="button"
                disabled={value !== "none" && !duplexSupported}
                aria-pressed={effectiveDuplex === value}
                onClick={() => onChangeSetting({ duplex: value })}
                className={`choice-tile flex h-8.5 items-center justify-center gap-1 px-1.5 text-xs ${
                  effectiveDuplex === value ? "active" : ""
                }`}
              >
                <Icon size={13} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{text}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Unified Parameter Panel (replaces 6 separate nested boxes with crisp hairline dividers) */}
        <div className="field-card divide-y divide-line overflow-hidden">
          <div className="grid grid-cols-2 divide-x divide-line">
            {/* Copies (click stepper or direct keyboard input 1–99) */}
            <div className="px-2.5 py-2">
              <label htmlFor={`${idPrefix}-copies`} className="block text-[11px] text-muted">
                {labels.copies}
              </label>
              <div className="mt-1 flex items-center justify-between">
                <button
                  type="button"
                  className="grid size-6 place-items-center rounded bg-island text-sm text-ink hover:bg-surface-hover"
                  aria-label={labels.decreaseCopies}
                  onClick={() => onChangeSetting({ copies: Math.max(1, settings.copies - 1) })}
                >
                  −
                </button>
                <input
                  id={`${idPrefix}-copies`}
                  type="text"
                  inputMode="numeric"
                  aria-label={labels.copiesInputLabel}
                  className="copies-input text-sm font-semibold tabular-nums"
                  value={copiesDraft ?? String(settings.copies)}
                  onChange={(event) => {
                    const digits = event.target.value.replace(/\D/g, "").slice(0, 2);
                    setCopiesDraft(digits);
                    const parsed = Number.parseInt(digits, 10);
                    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 99) {
                      onChangeSetting({ copies: parsed });
                    }
                  }}
                  onFocus={() => setCopiesDraft(String(settings.copies))}
                  onBlur={commitCopiesDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      commitCopiesDraft();
                      event.currentTarget.blur();
                    }
                  }}
                />
                <button
                  type="button"
                  className="grid size-6 place-items-center rounded bg-island text-sm text-ink hover:bg-surface-hover"
                  aria-label={labels.increaseCopies}
                  onClick={() => onChangeSetting({ copies: Math.min(99, settings.copies + 1) })}
                >
                  +
                </button>
              </div>
            </div>

            {/* Paper Size */}
            <div className="px-2.5 py-2">
              <span className="block text-[11px] text-muted">{labels.paper}</span>
              <div className="relative mt-1 flex items-center">
                <Select
                  aria-label={labels.paperSize}
                  className="field-select h-6 w-full pr-4 text-xs font-semibold"
                  value={settings.media}
                  onValueChange={(value) => onChangeSetting({ media: value })}
                >
                  {(printerCapabilities?.media.length
                    ? printerCapabilities.media
                    : [
                        { value: "A4", label: "A4", isDefault: true },
                        { value: "Letter", label: "Letter", isDefault: false },
                        { value: "Legal", label: "Legal", isDefault: false },
                      ]
                  ).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-0 text-muted"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 divide-x divide-line">
            {/* Page Range with Live Validation + Tooltip */}
            <div className={`px-2.5 py-2 ${!pageRangeValid ? "bg-[var(--status-err-bg)]" : ""}`}>
              <div className="flex items-center gap-1">
                <label htmlFor={`${idPrefix}-range`} className="block text-[11px] text-muted">
                  {settings.pagesPerSheet > 1 ? labels.outputPageRange : labels.pageRange}
                </label>
                <InfoTip
                  text={labels.tipPageRange}
                  label={labels.moreInfoAbout(labels.pageRange)}
                />
              </div>
              <input
                id={`${idPrefix}-range`}
                className="field-input mt-1 h-6 w-full text-xs"
                inputMode="numeric"
                aria-invalid={!pageRangeValid}
                value={settings.pageRange}
                placeholder={labels.pageRangePlaceholder}
                onChange={(event) => onChangeSetting({ pageRange: event.target.value })}
              />
            </div>

            {/* Color Mode */}
            <div className="px-2.5 py-2">
              <span className="block text-[11px] text-muted">{labels.colorMode}</span>
              <div className="relative mt-1 flex items-center">
                <Select
                  aria-label={labels.colorMode}
                  className="field-select h-6 w-full pr-4 text-xs font-semibold"
                  value={effectiveColor}
                  disabled={!colorSupported}
                  onValueChange={(value) =>
                    onChangeSetting({ color: value as PrintSettings["color"] })
                  }
                >
                  <option value="auto">{labels.printerDefault}</option>
                  {colorSupported && <option value="color">{labels.color}</option>}
                  {colorSupported && <option value="grayscale">{labels.gray}</option>}
                </Select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-0 text-muted"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 divide-x divide-line">
            {/* Orientation */}
            <div className="px-2.5 py-2">
              <span className="block text-[11px] text-muted">{labels.orientation}</span>
              <div className="relative mt-1 flex items-center">
                <Select
                  aria-label={labels.orientation}
                  className="field-select h-6 w-full pr-4 text-xs font-semibold"
                  value={settings.orientation}
                  onValueChange={(value) =>
                    onChangeSetting({
                      orientation: value as PrintSettings["orientation"],
                    })
                  }
                >
                  <option value="auto">{labels.auto}</option>
                  <option value="portrait">{labels.portrait}</option>
                  <option value="landscape">{labels.landscape}</option>
                </Select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-0 text-muted"
                  aria-hidden="true"
                />
              </div>
            </div>

            {/* Scale + Tooltip */}
            <div className="px-2.5 py-2">
              <div className="flex items-center gap-1">
                <span className="block text-[11px] text-muted">{labels.scale}</span>
                <InfoTip text={labels.tipScale} label={labels.moreInfoAbout(labels.scale)} />
              </div>
              <div className="relative mt-1 flex items-center">
                <Select
                  aria-label={labels.scale}
                  className="field-select h-6 w-full pr-4 text-xs font-semibold"
                  value={settings.scale}
                  onValueChange={(value) =>
                    onChangeSetting({ scale: value as PrintSettings["scale"] })
                  }
                >
                  <option value="fit">{labels.fit}</option>
                  <option value="actual">100%</option>
                </Select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-0 text-muted"
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>

          {/* Contextual Collate Switch: only appears when printing 2+ copies */}
          {settings.copies > 1 && (
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-xs text-ink">
              <span className="flex items-center gap-1 font-medium">
                <label htmlFor={`${idPrefix}-collate`} className="cursor-pointer">
                  {labels.collate}
                </label>
                <InfoTip text={labels.tipCollate} label={labels.moreInfoAbout(labels.collate)} />
              </span>
              <input
                id={`${idPrefix}-collate`}
                type="checkbox"
                role="switch"
                {...({ switch: "" } as Record<string, string>)}
                className="switch-input"
                checked={settings.collate}
                onChange={(event) => onChangeSetting({ collate: event.target.checked })}
              />
            </div>
          )}
        </div>

        {!pageRangeValid && (
          <p className="m-0 text-xs text-status-err" role="alert">
            {labels.invalidPageRange}
          </p>
        )}

        {/* Collapsible Advanced Options with Active Summary Badge */}
        <details className="disclosure-card field-card">
          <summary className="flex h-8.5 items-center justify-between gap-2 px-2.5 text-xs font-medium text-muted hover:text-ink">
            <span className="flex shrink-0 items-center gap-1.5">
              <SlidersHorizontal size={13} />
              <span>{labels.advanced}</span>
            </span>
            <span className="flex min-w-0 items-center gap-1.5">
              {advancedSummary && (
                <span className="truncate text-[11px] font-normal text-accent-text">
                  {advancedSummary}
                </span>
              )}
              <ChevronDown size={13} className="disclosure-chevron shrink-0" />
            </span>
          </summary>
          <div className="space-y-2 border-t border-line px-2.5 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-muted">
                <span>{labels.pagesPerSheet}</span>
                <InfoTip
                  text={labels.tipPagesPerSheet}
                  label={labels.moreInfoAbout(labels.pagesPerSheet)}
                />
              </span>
              <div className="relative w-28">
                <Select
                  aria-label={labels.pagesPerSheet}
                  className="surface-button h-7 w-full pl-2 pr-6 text-xs"
                  value={settings.pagesPerSheet}
                  onValueChange={(value) =>
                    onChangeSetting({
                      pagesPerSheet: Number(value) as PrintSettings["pagesPerSheet"],
                    })
                  }
                >
                  {[1, 2, 4, 6, 9, 16].map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </Select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-muted">
                <span>{settings.pagesPerSheet > 1 ? labels.outputPageSet : labels.pageSet}</span>
                <InfoTip text={labels.tipPageSet} label={labels.moreInfoAbout(labels.pageSet)} />
              </span>
              <div className="relative w-28">
                <Select
                  aria-label={settings.pagesPerSheet > 1 ? labels.outputPageSet : labels.pageSet}
                  className="surface-button h-7 w-full pl-2 pr-6 text-xs"
                  value={settings.pageSet}
                  onValueChange={(value) =>
                    onChangeSetting({ pageSet: value as PrintSettings["pageSet"] })
                  }
                >
                  <option value="all">{labels.allPages}</option>
                  <option value="odd">{labels.oddPages}</option>
                  <option value="even">{labels.evenPages}</option>
                </Select>
                <ChevronDown
                  size={12}
                  className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 py-0.5 text-muted">
              <span className="flex items-center gap-1">
                <label htmlFor={`${idPrefix}-reverse`} className="cursor-pointer">
                  {labels.reverseOrder}
                </label>
                <InfoTip
                  text={labels.tipReverse}
                  label={labels.moreInfoAbout(labels.reverseOrder)}
                />
              </span>
              <input
                id={`${idPrefix}-reverse`}
                type="checkbox"
                role="switch"
                {...({ switch: "" } as Record<string, string>)}
                className="switch-input"
                checked={settings.reverse}
                onChange={(event) => onChangeSetting({ reverse: event.target.checked })}
              />
            </div>

            {!!printerCapabilities?.trays.length && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">{labels.paperSource}</span>
                <div className="relative w-32">
                  <Select
                    aria-label={labels.paperSource}
                    className="surface-button h-7 w-full pl-2 pr-6 text-xs"
                    value={settings.tray}
                    onValueChange={(value) => onChangeSetting({ tray: value })}
                  >
                    <option value="">{labels.printerDefault}</option>
                    {printerCapabilities.trays.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                  <ChevronDown
                    size={12}
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                </div>
              </div>
            )}

            {!!printerCapabilities?.qualities.length && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">{labels.printQuality}</span>
                <div className="relative w-32">
                  <Select
                    aria-label={labels.printQuality}
                    className="surface-button h-7 w-full pl-2 pr-6 text-xs"
                    value={settings.quality}
                    onValueChange={(value) =>
                      onChangeSetting({ quality: value as PrintSettings["quality"] })
                    }
                  >
                    <option value="printer">{labels.printerDefault}</option>
                    {supportsPrinterChoice(printerCapabilities.qualities, ["Draft", "3"]) && (
                      <option value="draft">{labels.qualityDraft}</option>
                    )}
                    {supportsPrinterChoice(printerCapabilities.qualities, ["Normal", "4"]) && (
                      <option value="normal">{labels.qualityNormal}</option>
                    )}
                    {supportsPrinterChoice(printerCapabilities.qualities, [
                      "High",
                      "Best",
                      "5",
                    ]) && <option value="high">{labels.qualityHigh}</option>}
                  </Select>
                  <ChevronDown
                    size={12}
                    className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted"
                    aria-hidden="true"
                  />
                </div>
              </div>
            )}
          </div>
        </details>
      </fieldset>

      {/* Anchored Footer: Quiet Inline Estimate + Primary CTA + Active Job Cancel */}
      <div className="mt-2.5 shrink-0 space-y-2 border-t border-line pt-2.5">
        <div className="flex flex-wrap items-baseline justify-center gap-x-2.5 gap-y-0.5 px-0.5 text-xs">
          <span className="flex items-baseline gap-1 text-muted">
            <span>{labels.estimatedSheets}</span>
            <strong className="text-sm font-semibold tabular-nums text-ink">
              {printEstimate.unknownItems === pendingCount && pendingCount > 0
                ? "—"
                : printEstimate.sheets}
            </strong>
          </span>
          <span className="text-muted/50" aria-hidden="true">
            ·
          </span>
          <span className="flex items-baseline gap-1 text-muted">
            <span>{labels.printedPages}</span>
            <strong className="text-sm font-semibold tabular-nums text-ink">
              {printEstimate.unknownItems === pendingCount && pendingCount > 0
                ? "—"
                : printEstimate.printedPages}
            </strong>
          </span>
        </div>
        {printEstimate.unknownItems > 0 && (
          <p className="m-0 px-0.5 text-center text-[11px] text-muted">
            {labels.estimatePartial} · {printEstimate.unknownItems}
          </p>
        )}

        <div className="flex gap-1.5">
          {(queueRunning || queuePaused) && pendingCount > 0 && (
            <button
              className="surface-button flex h-10 items-center gap-1.5 px-3 text-xs font-medium"
              type="button"
              onClick={onToggleQueuePause}
            >
              {queuePaused ? <Play size={14} /> : <Pause size={14} />}
              <span>{queuePaused ? labels.resumeQueue : labels.pauseQueue}</span>
            </button>
          )}
          <button
            className="primary-button flex h-10 flex-1 items-center justify-center gap-1.5 text-sm font-semibold"
            type="button"
            disabled={
              !pendingCount ||
              !selectedPrinter ||
              !printerCapabilities ||
              queueRunning ||
              !pageRangeValid
            }
            onClick={onStartQueue}
          >
            <Printer size={15} />
            <span>
              {labels.reviewBatch} · {pendingCount}
            </span>
          </button>
        </div>

        {activeItems
          .filter((item) => item.systemJobId)
          .map((item) => (
            <button
              className="flex w-full items-center justify-between gap-2 border-t border-line pt-1.5 text-xs text-muted transition-colors hover:text-ink"
              type="button"
              key={item.id}
              onClick={() => onCancelJob(item)}
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <StatusIcon state={item.state} />
                <span className="truncate" title={item.name}>
                  {item.name}
                </span>
              </span>
              <span className="shrink-0 font-medium text-status-err">{labels.cancel}</span>
            </button>
          ))}
      </div>
    </aside>
  );
}
