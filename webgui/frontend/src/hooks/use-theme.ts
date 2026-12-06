import { useSyncExternalStore } from "react"

export type Appearance = "system" | "light" | "dark"
type Scheme = Exclude<Appearance, "system">
const key = "picoclaw.webgui.appearance"
const listeners = new Set<() => void>()
let preference: Appearance = "system"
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
function applyAppearance() {
  scheme =
    preference === "system" ? (media?.matches ? "dark" : "light") : preference
  document.documentElement.classList.toggle("dark", scheme === "dark")
  document.documentElement.style.colorScheme = scheme
  if (scheme === "dark") document.body.setAttribute("arco-theme", "dark")
  else document.body.removeAttribute("arco-theme")
  for (const notify of listeners) notify()
}
export function initializeAppearance() {
  if (initialized || typeof window === "undefined") return
  initialized = true
  preference = storedAppearance()
  media = window.matchMedia?.("(prefers-color-scheme: dark)")
  media?.addEventListener("change", applyAppearance)
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === key || event.key === "theme") {
      preference = storedAppearance()
      applyAppearance()
    }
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
  return {
    theme,
    appearance,
    setAppearance,
    toggleTheme: () => setAppearance(scheme === "dark" ? "light" : "dark"),
  }
}
