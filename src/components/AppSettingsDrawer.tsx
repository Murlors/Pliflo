import { RotateCcw, X } from "lucide-react";
import type { COPY } from "../app/i18n";
import type { AppPreferences, Locale } from "../app/types";
import { useDialogModal } from "../hooks/useDialogModal";
import { SegmentedControl } from "./SegmentedControl";
import { Select } from "./Select";
import { Switch } from "./Switch";

type AppSettingsDrawerProps = {
  labels: (typeof COPY)[keyof typeof COPY];
  preferences: AppPreferences;
  locale: Locale;
  onClose: () => void;
  onPreferencesChange: (patch: Partial<AppPreferences>) => void;
  onLocaleChange: (locale: Locale) => void;
  onClearHistory: () => void;
  onReset: () => void;
};

export function AppSettingsDrawer({
  labels,
  preferences,
  locale,
  onClose,
  onPreferencesChange,
  onLocaleChange,
  onClearHistory,
  onReset,
}: AppSettingsDrawerProps) {
  const ref = useDialogModal(onClose);

  return (
    <dialog
      ref={ref}
      {...({ closedby: "any" } as Record<string, string>)}
      className="drawer-dialog w-92 max-w-[92vw]"
      aria-labelledby="settings-drawer-title"
    >
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3.5">
          <div>
            <h2
              id="settings-drawer-title"
              className="m-0 text-lg font-semibold tracking-tight text-ink"
            >
              {labels.settings}
            </h2>
            <span className="mt-0.5 block text-xs text-muted">{labels.settingsCaption}</span>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label={labels.closeSettings}
            onClick={onClose}
          >
            <X size={15} />
          </button>
        </div>

        <div className="scroller min-h-0 flex-1 space-y-4 overflow-auto p-4 text-xs">
          {/* Appearance */}
          <section className="space-y-2">
            <h3 className="m-0 text-xs font-semibold text-muted">{labels.appearance}</h3>
            <div className="field-card divide-y divide-line">
              <div className="flex items-center justify-between gap-3 px-3 py-2.5">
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

              <div className="flex items-center justify-between gap-3 px-3 py-2.5">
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

          {/* Printing Behavior */}
          <section className="space-y-2">
            <h3 className="m-0 text-xs font-semibold text-muted">{labels.printingBehavior}</h3>
            <div className="field-card flex items-center justify-between gap-3 px-3 py-2.5">
              <span className="font-medium text-ink">{labels.printerPreference}</span>
              <Select
                aria-label={labels.printerPreference}
                className="surface-button h-7.5 min-w-32 px-2.5 text-xs"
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

          {/* Behavior & History */}
          <section className="space-y-2">
            <h3 className="m-0 text-xs font-semibold text-muted">{labels.behavior}</h3>
            <div className="field-card divide-y divide-line">
              <label className="flex items-center justify-between gap-3 px-3 py-2.5">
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

              <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span className="font-medium text-ink">{labels.historyRetention}</span>
                <Select
                  aria-label={labels.historyRetention}
                  className="surface-button h-7.5 min-w-32 px-2.5 text-xs"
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

              <div className="p-2.5">
                <button
                  className="surface-button h-8 w-full text-xs font-medium"
                  type="button"
                  onClick={onClearHistory}
                >
                  {labels.clearHistory}
                </button>
              </div>
            </div>
          </section>
        </div>

        <div className="shrink-0 border-t border-line p-3.5">
          <button
            className="surface-button inline-flex h-8.5 w-full items-center justify-center gap-1.5 text-xs font-medium"
            type="button"
            onClick={onReset}
          >
            <RotateCcw size={13} />
            <span>{labels.resetAppSettings}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
