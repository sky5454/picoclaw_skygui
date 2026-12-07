import { useSyncExternalStore } from "react"

export type Appearance = "system" | "light" | "dark"
export type ThemePack = "default" | "studio" | "harbor" | "glass"
type Scheme = Exclude<Appearance, "system">
const key = "picoclaw.webgui.appearance"
const themePackKey = "picoclaw.webgui.themePack"
const defaultThemePack: ThemePack = "harbor"
const listeners = new Set<() => void>()
let preference: Appearance = "system"
let themePack: ThemePack = defaultThemePack
let scheme: Scheme = "light"
let media: MediaQueryList | undefined
let initialized = false

function isAppearance(value: unknown): value is Appearance {
  return value === "system" || value === "light" || value === "dark"
}
function storedAppearance(): Appearance {
  try {
    const stored = localStorage.getItem(key) ?? localStorage.getItem("theme")
    if (isAppearance(stored)) return stored
  } catch {
    /* Storage can be unavailable on a private origin. */
  }
  return "system"
}
function storedThemePack(): ThemePack {
  try {
    const stored = localStorage.getItem(themePackKey)
    if (
      stored === "default" ||
      stored === "studio" ||
      stored === "harbor" ||
      stored === "glass"
    ) {
      return stored
    }
  } catch {
    /* Storage can be unavailable on a private origin. */
  }
  return defaultThemePack
}
function applyAppearance() {
  scheme =
    preference === "system" ? (media?.matches ? "dark" : "light") : preference
  document.documentElement.classList.toggle("dark", scheme === "dark")
  document.documentElement.style.colorScheme = scheme
  if (scheme === "dark") document.body.setAttribute("arco-theme", "dark")
  else document.body.removeAttribute("arco-theme")
  document.body.dataset.themePack = themePack
  const dayStylesheet = document.getElementById("pc-day-stylesheet")
  if (dayStylesheet instanceof HTMLLinkElement) {
    dayStylesheet.media =
      scheme === "light" && themePack === "studio" ? "all" : "not all"
  }
  for (const notify of listeners) notify()
}
export function initializeAppearance() {
  if (initialized || typeof window === "undefined") return
  initialized = true
  preference = storedAppearance()
  themePack = storedThemePack()
  media = window.matchMedia?.("(prefers-color-scheme: dark)")
  media?.addEventListener("change", applyAppearance)
  window.addEventListener("storage", (event) => {
    const appearanceChanged =
      !event.key || event.key === key || event.key === "theme"
    const themePackChanged = !event.key || event.key === themePackKey
    if (appearanceChanged) preference = storedAppearance()
    if (themePackChanged) themePack = storedThemePack()
    if (appearanceChanged || themePackChanged) applyAppearance()
  })
  applyAppearance()
}
export function setAppearance(next: Appearance) {
  preference = next
  try {
    localStorage.setItem(key, next)
  } catch {
    /* Keep the in-memory preference. */
  }
  applyAppearance()
}
export function setThemePack(next: ThemePack) {
  themePack = next
  try {
    localStorage.setItem(themePackKey, next)
  } catch {
    /* Keep the in-memory preference. */
  }
  applyAppearance()
}
function subscribe(notify: () => void) {
  initializeAppearance()
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}
export function useTheme() {
  const theme = useSyncExternalStore(
    subscribe,
    () => scheme,
    () => "light" as Scheme,
  )
  const appearance = useSyncExternalStore(
    subscribe,
    () => preference,
    () => "system" as Appearance,
  )
  const selectedThemePack = useSyncExternalStore(
    subscribe,
    () => themePack,
    () => defaultThemePack,
  )
  return {
    theme,
    appearance,
    themePack: selectedThemePack,
    setAppearance,
    setThemePack,
    toggleTheme: () => setAppearance(scheme === "dark" ? "light" : "dark"),
  }
}
