import i18n from "i18next"
import { toast } from "sonner"

import { launcherFetch } from "@/api/http"
import { MAX_SKILL_IMPORT_BYTES } from "@/api/skills"
import { checkChatFile } from "@/features/chat/image-input"

interface PickerOptions {
  title: string
  accept: string
  multiple: boolean
  purpose: "chat" | "skill"
}

interface Selection {
  id: string
  name: string
  type: string
  size: number
}

interface DesktopHost {
  pickFiles(options: PickerOptions, signal?: AbortSignal): Promise<File[]>
  pickDirectory(title: string): Promise<string | null>
  saveFile(name: string, blob: Blob): Promise<boolean>
  copyText(text: string): Promise<boolean>
  openExternal(url: string): Promise<void>
  fullscreen(toggle?: boolean): Promise<boolean>
}

interface MessagePort {
  postMessage(message: string): void
}

type Reply = (page: string, id: string, result: unknown, error: string) => void
type HostWindow = Window & {
  chrome?: { webview?: MessagePort }
  webkit?: { messageHandlers?: { external?: MessagePort } }
  __picoclawDesktopReply?: Reply
}

const credentialName = "picoclaw.desktop.window"
const validID = /^[a-f0-9]{64}$/
let host: DesktopHost | undefined

export function desktop(): DesktopHost | undefined {
  return host
}

// Only the native process supplies a per-launch credential. An ordinary browser,
// including one that embeds Chromium, uses its own file and window APIs.
export function initializeDesktop() {
  const view = window as HostWindow
  const transport =
    view.chrome?.webview ?? view.webkit?.messageHandlers?.external
  if (host || window.top !== window || !transport?.postMessage) return
  const send = transport.postMessage.bind(transport)
  const fragment = new URLSearchParams(location.hash.slice(1))
  let key = fragment.get("pc-desktop")
  if (key && validID.test(key)) {
    sessionStorage.setItem(credentialName, key)
    fragment.delete("pc-desktop")
    const remaining = fragment.toString()
    history.replaceState(
      history.state,
      "",
      location.pathname + location.search + (remaining ? "#" + remaining : ""),
    )
  } else {
    key = sessionStorage.getItem(credentialName)
  }
  if (!key || !validID.test(key)) return
  const credential = key

  const page = crypto.randomUUID()
  const pending = new Map<string, (value: unknown, problem: string) => void>()
  view.__picoclawDesktopReply = (target, id, result, error) => {
    if (target !== page) return
    pending.get(id)?.(result, error)
    pending.delete(id)
  }
  // Wails queues ExecJS replies until the hosted document reports readiness.
  send("wails:runtime:ready")

  function call<T>(action: string, args: object = {}): Promise<T> {
    const id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      pending.set(id, (value, problem) =>
        problem ? reject(new Error(problem)) : resolve(value as T),
      )
      try {
        send(
          "picoclaw.desktop:" +
            JSON.stringify({ key: credential, page, id, action, ...args }),
        )
      } catch (error) {
        pending.delete(id)
        reject(error)
      }
    })
  }

  async function transfer(id: string, init?: RequestInit) {
    if (!validID.test(id)) throw new Error("Invalid file selection")
    const response = await launcherFetch("/api/desktop/transfers/" + id, {
      ...init,
      headers: { "X-PicoClaw-Desktop": credential },
      redirect: "error",
      cache: "no-store",
    })
    if (!response.ok)
      throw new Error("File transfer failed (" + response.status + ")")
    return response
  }

  async function save(name: string, read: () => Promise<Blob>) {
    const id = await call<string | null>("saveFile", { value: name })
    if (!id) return false
    await transfer(id, { method: "PUT", body: await read() })
    return true
  }

  const native: DesktopHost = {
    async pickFiles({ title, accept, multiple, purpose }, signal) {
      const picked = await call<Selection[]>("pickFiles", {
        title,
        accept,
        multiple,
      })
      const files: File[] = []
      for (const item of picked) {
        signal?.throwIfAborted()
        // Enforce the existing upload policy before reading a large selection into the webview.
        const type = item.type.split(";")[0]
        if (purpose === "chat" && !checkChatFile({ ...item, type }, i18n.t))
          continue
        if (purpose === "skill" && item.size > MAX_SKILL_IMPORT_BYTES) {
          toast.error(i18n.t("pages.agent.skills.import_invalid_size"))
          continue
        }
        const response = await transfer(item.id, { signal })
        files.push(new File([await response.blob()], item.name, { type }))
      }
      return files
    },
    pickDirectory: (title) => call<string | null>("pickDirectory", { title }),
    saveFile: (name, blob) => save(name, () => Promise.resolve(blob)),
    copyText: (text) => call<boolean>("copyText", { value: text }),
    openExternal: (url) => call<void>("openExternal", { value: url }),
    fullscreen: (toggle = false) => call<boolean>("fullscreen", { toggle }),
  }
  host = native
  function openLink(event: MouseEvent) {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const link = event.target.closest<HTMLAnchorElement>("a[href]")
    if (!link) return
    const url = new URL(link.href)
    if (link.hasAttribute("download")) {
      event.preventDefault()
      void save(link.download || "download", async () => {
        const response = await fetch(url, { credentials: "same-origin" })
        if (!response.ok) throw new Error("Download failed")
        return response.blob()
      }).catch(() => toast.error(i18n.t("desktopActions.saveAttachmentFailed")))
    } else if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin !== location.origin
    ) {
      event.preventDefault()
      void native
        .openExternal(url.href)
        .catch(() => toast.error(i18n.t("desktopActions.openExternalFailed")))
    }
  }
  document.addEventListener("click", openLink)
  document.addEventListener("auxclick", (event) => {
    if (event.button === 1) openLink(event)
  })
}
