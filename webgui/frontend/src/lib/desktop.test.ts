import { afterEach, expect, it, vi } from "vitest"

import { desktop, initializeDesktop } from "./desktop"

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
  history.replaceState(null, "", "/")
})

it("leaves browser clients on their web APIs, including other embedded browsers", () => {
  const postMessage = vi.fn()
  vi.stubGlobal("chrome", { webview: { postMessage } })
  initializeDesktop()
  expect(desktop()).toBeUndefined()
  expect(postMessage).not.toHaveBeenCalled()
})

it("consumes the fragment, ignores replies for a different document and cancels without transferring a file", async () => {
  const key = "a".repeat(64)
  const postMessage = vi.fn()
  vi.stubGlobal("chrome", { webview: { postMessage } })
  history.replaceState(null, "", "/?existing=1#pc-desktop=" + key)
  initializeDesktop()
  expect(location.hash).toBe("")
  expect(location.search).toBe("?existing=1")
  expect(postMessage).toHaveBeenCalledWith("wails:runtime:ready")
  const save = desktop()!.saveFile("example.txt", new Blob(["sample"]))
  const message = postMessage.mock.calls.at(-1)?.[0] as string
  expect(message.startsWith("picoclaw.desktop:")).toBe(true)
  const request = JSON.parse(message.slice("picoclaw.desktop:".length))
  expect(request).toMatchObject({
    key,
    action: "saveFile",
    value: "example.txt",
  })
  const reply = Reflect.get(window, "__picoclawDesktopReply")
  reply(crypto.randomUUID(), request.id, null, "stale response")
  reply(request.page, request.id, null, "")
  await expect(save).resolves.toBe(false)
})
