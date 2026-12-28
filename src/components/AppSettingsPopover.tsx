import { RotateCcw } from "lucide-react";
import type { COPY } from "../app/i18n";
import type { AppPreferences, Locale } from "../app/types";
import { SegmentedControl } from "./SegmentedControl";
import { Select } from "./Select";
import { Switch } from "./Switch";
import { ToolbarPopover } from "./ToolbarPopover";

type AppSettingsPopoverProps = {
  labels: (typeof COPY)[keyof typeof COPY];
  preferences: AppPreferences;
  locale: Locale;
  onClose: () => void;
  onPreferencesChange: (patch: Partial<AppPreferences>) => void;
  onLocaleChange: (locale: Locale) => void;
  onClearHistory: () => void;
  onReset: () => void;
};

export function AppSettingsPopover({
  labels,
  preferences,
  locale,
  onClose,
  onPreferencesChange,
  onLocaleChange,
  onClearHistory,
  onReset,
}: AppSettingsPopoverProps) {
  return (
    <ToolbarPopover
      title={labels.settings}
      caption={labels.settingsCaption}
      onClose={onClose}
      className="right-3.5 max-h-[calc(100vh-56px)] w-86"
      footer={
        <button
          className="surface-button inline-flex h-8 w-full items-center justify-center gap-1.5 text-xs font-medium"
          type="button"
          onClick={onReset}
        >
          <RotateCcw size={13} />
          <span>{labels.resetAppSettings}</span>
        </button>
      }
    >
      <div className="space-y-3 p-3 text-xs">
        <section className="space-y-1.5">
          <h3 className="m-0 px-0.5 text-[11px] font-semibold text-muted">{labels.appearance}</h3>
          <div className="field-card divide-y divide-line">
            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="font-medium text-ink">{labels.theme}</span>
              <SegmentedControl
                aria-label={labels.theme}
                itemClassName="h-6.5 px-2"
                value={preferences.theme}
                options={[
                  { value: "system", label: labels.themeSystem },
                  { value: "light", label: labels.themeLightLabel },
                  { value: "dark", label: labels.themeDarkLabel },
                ]}
                onChange={(theme) => onPreferencesChange({ theme })}
              />
            </div>

            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="font-medium text-ink">{labels.languageLabel}</span>
              <SegmentedControl
                aria-label={labels.languageLabel}
                itemClassName="h-6.5 px-2.5"
                value={locale}
                options={[
                  { value: "zh-CN", label: labels.chinese },
                  { value: "en", label: labels.english },
                ]}
                onChange={onLocaleChange}
              />
            </div>
          </div>
        </section>

        <section className="space-y-1.5">
          <h3 className="m-0 px-0.5 text-[11px] font-semibold text-muted">
            {labels.printingBehavior}
          </h3>
          <div className="field-card flex items-center justify-between gap-3 px-3 py-2">
            <span className="font-medium text-ink">{labels.printerPreference}</span>
            <Select
              aria-label={labels.printerPreference}
              className="surface-button h-7 min-w-30 px-2.5 text-xs"
              value={preferences.printerPreference}
              onValueChange={(value) =>
                onPreferencesChange({
                  printerPreference: value as AppPreferences["printerPreference"],
                })
              }
            >
              <option value="system">{labels.useSystemPrinter}</option>
              <option value="last">{labels.useLastPrinter}</option>
            </Select>
          </div>
        </section>

        <section className="space-y-1.5">
          <h3 className="m-0 px-0.5 text-[11px] font-semibold text-muted">{labels.behavior}</h3>
          <div className="field-card divide-y divide-line">
            <label className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <strong className="block font-medium text-ink">{labels.restoreBatch}</strong>
                <small className="mt-0.5 block text-[11px] leading-snug text-muted">
                  {labels.restoreBatchHint}
                </small>
              </span>
              <Switch
                checked={preferences.restoreBatch}
                onChange={(restoreBatch) => onPreferencesChange({ restoreBatch })}
              />
            </label>

            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="font-medium text-ink">{labels.historyRetention}</span>
              <Select
                aria-label={labels.historyRetention}
                className="surface-button h-7 min-w-30 px-2.5 text-xs"
                value={preferences.historyRetention}
                onValueChange={(value) =>
                  onPreferencesChange({
                    historyRetention: value as AppPreferences["historyRetention"],
                  })
                }
              >
                <option value="session">{labels.historySession}</option>
                <option value="30d">{labels.history30d}</option>
                <option value="forever">{labels.historyForever}</option>
              </Select>
            </div>

            <div className="p-2">
              <button
                className="surface-button h-7.5 w-full text-xs font-medium"
                type="button"
                onClick={onClearHistory}
              >
                {labels.clearHistory}
              </button>
            </div>
          </div>
        </section>
      </div>
    </ToolbarPopover>
  );
}
