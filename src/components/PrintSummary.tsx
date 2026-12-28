import type { COPY } from "../app/i18n";
import type { PrintSettings, PrinterCapabilities } from "../app/types";
import {
  formatColorLabel,
  formatDuplexLabel,
  formatOrientationLabel,
  formatQualityLabel,
  formatTrayLabel,
} from "../lib/print";

export function PrintSummary({
  settings,
  labels,
  capabilities,
}: {
  settings: PrintSettings;
  labels: (typeof COPY)[keyof typeof COPY];
  capabilities?: PrinterCapabilities | null;
}) {
  const duplex = formatDuplexLabel(settings.duplex, labels, true);
  const tray = formatTrayLabel(settings.tray, capabilities) || labels.printerDefault;

  return (
    <span className="block text-xs leading-relaxed text-muted break-words">
      {duplex} · {labels.paperSource}: {tray} · {labels.copiesSummary(settings.copies)}
      {settings.copies > 1 && ` (${settings.collate ? labels.collated : labels.uncollated})`}
      <br />
      {settings.media} · {labels.pageRange}: {settings.pageRange || labels.allPages}
      {` · ${labels.pagesPerSheet}: ${settings.pagesPerSheet}`}
      <br />
      {labels.color}: {formatColorLabel(settings.color, labels)}
      {` · ${formatOrientationLabel(settings.orientation, labels)}`}
      {` · ${settings.scale === "fit" ? labels.fit : labels.actualSize}`}
      {settings.pageSet !== "all" &&
        ` · ${settings.pageSet === "odd" ? labels.oddPages : labels.evenPages}`}
      {settings.reverse && ` · ${labels.reverseOrder}`}
      {settings.quality !== "printer" &&
        ` · ${labels.printQuality}: ${formatQualityLabel(settings.quality, labels)}`}
    </span>
  );
}
