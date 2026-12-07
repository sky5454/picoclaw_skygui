import { useTranslation } from "react-i18next"

import type { ToolbarPreferences } from "@/components/workbench/shell-types"
import { useTheme } from "@/hooks/use-theme"

export function useWorkbenchPreferences(): ToolbarPreferences {
  const { i18n, t } = useTranslation()
  const { theme, appearance, themePack, setAppearance, setThemePack } =
    useTheme()

  return {
    theme,
    appearance,
    themePack,
    language: i18n.resolvedLanguage || i18n.language || "en",
    labels: {
      toolbar: t("workbenchShell.actions"),
      language: t("workbenchShell.language"),
      switchToLight: t("workbenchShell.switchToLight"),
      switchToDark: t("workbenchShell.switchToDark"),
      followSystem: t("workbenchShell.followSystem"),
      dayTheme: t("workbenchShell.dayTheme"),
      dayThemeDefault: t("workbenchShell.dayThemeDefault"),
      dayThemeStudio: __PICOCLAW_DAY_THEME_NAME__,
      dayThemeHarbor: t("workbenchShell.dayThemeHarbor"),
      dayThemeGlass: t("workbenchShell.dayThemeGlass"),
    },
    setLanguage: (language) => void i18n.changeLanguage(language),
    setAppearance,
    setThemePack,
  }
}
