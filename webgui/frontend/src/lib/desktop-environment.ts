interface DesktopPort {
  postMessage(message: string): void
}

export type DesktopWindow = Window & {
  chrome?: { webview?: DesktopPort }
  webkit?: { messageHandlers?: { external?: DesktopPort } }
}

export const desktopWindowKey = "picoclaw.desktop.window"
export const validDesktopID = /^[a-f0-9]{64}$/

// Chat state can be read before the bridge consumes the launch fragment.
export function desktopLaunch() {
  if (typeof window === "undefined" || window.top !== window) return
  const view = window as DesktopWindow
  const port = view.chrome?.webview ?? view.webkit?.messageHandlers?.external
  if (typeof port?.postMessage !== "function") return
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  const launchKey = fragment.get("pc-desktop")
  if (launchKey && validDesktopID.test(launchKey))
    return { port, key: launchKey, fragment }
  const key = window.sessionStorage.getItem(desktopWindowKey)
  if (key && validDesktopID.test(key)) return { port, key }
}
