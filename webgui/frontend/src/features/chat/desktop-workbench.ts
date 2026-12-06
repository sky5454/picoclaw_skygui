import { getDefaultStore } from "jotai"

import { hasUnsentWorkbenchWorkAtom } from "@/features/chat/conversation-work"
import { desktop } from "@/lib/desktop"

// A hidden desktop may discard its webview. Keep unsent work in memory until
// the user sends or clears it; only a Boolean crosses the native bridge.
export function protectUnsentWorkbenchWork() {
  const host = desktop()
  if (!host) return
  const store = getDefaultStore()
  let timer: number | undefined
  const report = (busy: boolean) => {
    void host.setWorkbenchBusy(busy).catch(() => {})
  }
  const sync = () => {
    const busy = store.get(hasUnsentWorkbenchWorkAtom)
    window.clearInterval(timer)
    timer = busy ? window.setInterval(() => report(true), 20_000) : undefined
    report(busy)
  }
  const unsubscribe = store.sub(hasUnsentWorkbenchWorkAtom, sync)
  sync()
  const cleanup = (event: PageTransitionEvent) => {
    if (event.persisted) return
    unsubscribe()
    window.clearInterval(timer)
    window.removeEventListener("pagehide", cleanup)
  }
  window.addEventListener("pagehide", cleanup)
}
