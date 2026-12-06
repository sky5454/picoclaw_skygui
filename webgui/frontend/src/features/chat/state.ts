import { desktopLaunch } from "@/lib/desktop-environment"

const LAST_SESSION_STORAGE_KEY = "picoclaw:last-session-id"
const DESKTOP_LAST_SESSION_KEY = "picoclaw:desktop-last-session"
const UNIX_MS_THRESHOLD = 1e12

export function readStoredSessionId(): string {
  try {
    return (
      globalThis.sessionStorage?.getItem(LAST_SESSION_STORAGE_KEY)?.trim() ||
      (desktopLaunch() &&
        globalThis.localStorage?.getItem(DESKTOP_LAST_SESSION_KEY)?.trim()) ||
      ""
    )
  } catch {
    return ""
  }
}

export function writeStoredSessionId(sessionId: string) {
  try {
    if (sessionId) {
      globalThis.sessionStorage?.setItem(LAST_SESSION_STORAGE_KEY, sessionId)
      if (desktopLaunch())
        globalThis.localStorage?.setItem(DESKTOP_LAST_SESSION_KEY, sessionId)
    } else {
      globalThis.sessionStorage?.removeItem(LAST_SESSION_STORAGE_KEY)
      if (desktopLaunch())
        globalThis.localStorage?.removeItem(DESKTOP_LAST_SESSION_KEY)
    }
  } catch {
    // Chat remains available if the browser blocks storage.
  }
}

export function clearStoredSessionId() {
  writeStoredSessionId("")
}

export function generateSessionId(): string {
  const webCrypto = globalThis.crypto
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID()
  }

  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16)
    webCrypto.getRandomValues(bytes)

    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80

    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    return (
      `${hex[0]}${hex[1]}${hex[2]}${hex[3]}-` +
      `${hex[4]}${hex[5]}-` +
      `${hex[6]}${hex[7]}-` +
      `${hex[8]}${hex[9]}-` +
      `${hex[10]}${hex[11]}${hex[12]}${hex[13]}${hex[14]}${hex[15]}`
    )
  }

  return `session-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`
}

export function getInitialActiveSessionId(): string {
  return readStoredSessionId() || generateSessionId()
}

export function normalizeUnixTimestamp(timestamp: number): number {
  return timestamp < UNIX_MS_THRESHOLD ? timestamp * 1000 : timestamp
}
