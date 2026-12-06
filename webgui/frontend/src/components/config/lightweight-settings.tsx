import { useId } from "react"
import { useTranslation } from "react-i18next"

import { SwitchCardField } from "@/components/shared-form"
import type { useLightweightSettings } from "@/hooks/use-lightweight-settings"

export function LightweightFields({
  settings,
  disabled,
}: {
  settings: ReturnType<typeof useLightweightSettings>
  disabled: boolean
}) {
  const { t } = useTranslation()
  const selectId = useId()
  const delays = [
    ...new Set([0, 1, 2, 5, 10, 15, 30, 60, settings.minutes]),
  ].sort((a, b) => a - b)
  return (
    <SwitchCardField
      layout="setting-row"
      label={t("pages.config.lightweight_label")}
      hint={t("pages.config.lightweight_hint")}
      error={
        settings.error ? t("pages.config.lightweight_load_error") : undefined
      }
      checked={settings.enabled}
      disabled={disabled || !settings.available}
      onCheckedChange={(enabled) => settings.change({ enabled })}
    >
      {settings.enabled && (
        <div className="flex items-center justify-end gap-3">
          <label htmlFor={selectId} className="text-sm">
            {t("pages.config.lightweight_delay")}
          </label>
          <select
            id={selectId}
            className="border-input bg-background text-foreground rounded-md border px-2 py-1 text-sm"
            value={settings.minutes}
            disabled={disabled}
            onChange={(event) =>
              settings.change({
                delay_minutes: Number(event.currentTarget.value),
              })
            }
          >
            {delays.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes === 0
                  ? t("pages.config.lightweight_now")
                  : t("pages.config.lightweight_minutes", { count: minutes })}
              </option>
            ))}
          </select>
        </div>
      )}
    </SwitchCardField>
  )
}
