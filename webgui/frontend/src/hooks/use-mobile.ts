import { useSyncExternalStore } from "react"

function subscribe(notify: () => void) {
  window.addEventListener("resize", notify)
  return () => window.removeEventListener("resize", notify)
}
function inOverlayMode() {
  return (
    getComputedStyle(document.documentElement)
      .getPropertyValue("--pc-nav-mode")
      .trim() === "overlay"
  )
}
export function useIsMobile() {
  return useSyncExternalStore(subscribe, inOverlayMode, () => false)
}
