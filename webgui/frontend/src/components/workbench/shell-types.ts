import type { Appearance, ThemePack } from "@/hooks/use-theme"

export type WorkbenchScope =
  "workspace" | "model" | "tools" | "channels" | "general"

export interface ToolbarPreferences {
  language: string
  appearance: Appearance
  theme: Exclude<Appearance, "system">
  themePack: ThemePack
  labels: {
    toolbar: string
    language: string
    switchToLight: string
    switchToDark: string
    followSystem: string
    dayTheme: string
    dayThemeDefault: string
    dayThemeStudio: string
    dayThemeHarbor: string
    dayThemeGlass: string
  }
  setLanguage: (language: "zh" | "en" | "cs") => void
  setAppearance: (appearance: Appearance) => void
  setThemePack: (themePack: ThemePack) => void
}

export interface ToolbarMenuItem {
  value: string
  label: string
  icon?: string
  language?: string
  checked?: boolean
  checkedRole?: "menuitemcheckbox" | "menuitemradio"
  disabled?: boolean
  description?: string
  annotation?: string
}

export interface ToolbarWorkspace {
  labels: {
    search: string
    fullscreen: string
    exitFullscreen: string
    docs: string
    github: string
    more: string
    cancel: string
    stopTitle: string
    stopDescription: string
    stopConfirm: string
    logout: string
    logoutDescription: string
    logoutConfirm: string
    logoutPending: string
    logoutFailed: string
  }
  gateway: {
    label: string
    detail: string
    stateLabel: string
    attention: boolean
    icon: "loading" | "poweroff" | "play-arrow"
    disabled: boolean
    running: boolean
    restartLabel: string
    restartDetail: string
    restartRequired: boolean
    restartDisabled: boolean
    start: () => Promise<void>
    stop: () => Promise<void>
    restart: () => Promise<void>
  }
  openSearch: () => void
  logout: () => Promise<boolean>
}

export interface ShellPortals {
  navigation: HTMLElement
  main: HTMLElement
}

export interface ShellState {
  scope: WorkbenchScope
  language: string
  open: boolean
  overlay: boolean
  labels: Record<
    WorkbenchScope | "location" | "navigation" | "toggle" | "skip",
    string
  >
  page: string
  preferences: ToolbarPreferences
  toolbar: ToolbarWorkspace
  navigate: (scope: WorkbenchScope) => void
  toggle: () => void
  dismiss: () => void
}
