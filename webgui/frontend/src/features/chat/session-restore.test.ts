import { getDefaultStore } from "jotai"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  connectChat,
  hydrateActiveSession,
  initializeChatStore,
  newChatSession,
  sendChatMessage,
  sendSplitChatMessage,
  splitReplySessionsAtom,
  switchChatSession,
  teardownChatStore,
} from "@/features/chat/controller"
import {
  getConversationDraft,
  updateConversationDraft,
} from "@/features/chat/conversation-work"
import {
  type SessionHistoryPage,
  loadSessionMessages,
} from "@/features/chat/history"
import {
  clearStoredSessionId,
  readStoredSessionId,
  writeStoredSessionId,
} from "@/features/chat/state"
import {
  getChatState,
  splitConversationsAtom,
  splitSessionStatesAtom,
  updateChatStore,
} from "@/store/chat"
import { gatewayAtom } from "@/store/gateway"
import { pendingSessionsAtom } from "@/features/chat/pending-sessions"
import { handlePicoMessage } from "@/features/chat/protocol"

vi.mock("@/features/chat/history", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/chat/history")>()),
  loadSessionMessages: vi.fn(),
}))

const history: SessionHistoryPage = {
  messages: [
    {
      id: "hist-0",
      role: "user",
      content: "Synthetic history",
      timestamp: "",
    },
  ],
  start: 0,
  hasMore: false,
}

beforeEach(() => {
  vi.mocked(loadSessionMessages).mockReset()
  updateChatStore({
    activeSessionId: "saved-thread",
    messages: [],
    hasHydratedActiveSession: false,
  })
  writeStoredSessionId("saved-thread")
})

afterEach(() => {
  teardownChatStore()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("restoring the active conversation", () => {
  it("reopens a newly sent conversation while the history service has no record", async () => {
    const first = { id: "first", role: "user" as const, content: "Pending", timestamp: Date.now() }
    getDefaultStore().set(pendingSessionsAtom, new Map([["pending-id", first]]))
    await switchChatSession("pending-id")
    expect(getChatState().activeSessionId).toBe("pending-id")
    expect(getChatState().messages).toEqual([first])
    expect(loadSessionMessages).not.toHaveBeenCalled()
  })

  it("restores a saved conversation after receiving its history", async () => {
    vi.mocked(loadSessionMessages).mockResolvedValueOnce(history)
    expect(getChatState().hasHydratedActiveSession).toBe(false)

    await hydrateActiveSession()

    expect(loadSessionMessages).toHaveBeenCalledWith("saved-thread")
    expect(getChatState()).toMatchObject({
      activeSessionId: "saved-thread",
      messages: history.messages,
      hasHydratedActiveSession: true,
    })
  })

  it("discards the stored ID of a missing conversation", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.mocked(loadSessionMessages).mockRejectedValueOnce(new Error("404"))

    await hydrateActiveSession()

    expect(getChatState().activeSessionId).not.toBe("saved-thread")
    expect(getChatState().messages).toEqual([])
    expect(getChatState().hasHydratedActiveSession).toBe(true)
    expect(readStoredSessionId()).toBe("")
  })

  it("starts with a clean composer when explicitly leaving a draft-only chat", async () => {
    updateChatStore({ hasHydratedActiveSession: true })
    updateConversationDraft("saved-thread", (draft) => ({
      ...draft,
      input: "Draft only",
    }))

    const id = await newChatSession()

    expect(id).toBeTruthy()
    expect(getConversationDraft(id!).input).toBe("")
    expect(getConversationDraft("saved-thread").input).toBe("Draft only")
    expect(readStoredSessionId()).toBe("")
  })

  it("keeps the new blank conversation when restoration finishes later", async () => {
    let resolveHistory: (history: SessionHistoryPage) => void = () => {}
    vi.mocked(loadSessionMessages).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveHistory = resolve
      }),
    )
    const restoring = hydrateActiveSession()

    const newId = await newChatSession()
    resolveHistory(history)
    await restoring

    expect(newId).toBeTruthy()
    expect(getChatState().activeSessionId).toBe(newId)
    expect(getChatState().messages).toEqual([])
    expect(readStoredSessionId()).toBe("")
  })

  it("keeps blank chat when a previously requested conversation finishes loading", async () => {
    let resolveHistory: (history: SessionHistoryPage) => void = () => {}
    vi.mocked(loadSessionMessages).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveHistory = resolve
      }),
    )
    const opening = switchChatSession("delayed-thread")

    const newId = await newChatSession()
    resolveHistory(history)
    await opening

    expect(getChatState().activeSessionId).toBe(newId)
    expect(getChatState().messages).toEqual([])
  })

  it("remembers an initially blank chat after the first successful send", async () => {
    class OpenSocket {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSING = 2

      readyState = OpenSocket.OPEN
      send = vi.fn()
      close = vi.fn()
    }
    vi.stubGlobal("WebSocket", OpenSocket)
    clearStoredSessionId()
    updateChatStore({ hasHydratedActiveSession: true })
    const store = getDefaultStore()
    const priorGateway = store.get(gatewayAtom)

    store.set(gatewayAtom, { ...priorGateway, status: "running" })
    try {
      await connectChat()
      expect(sendChatMessage({ content: "Synthetic first message" })).toBe(true)
      expect(readStoredSessionId()).toBe("saved-thread")
      expect(store.get(pendingSessionsAtom).get("saved-thread")?.content).toBe("Synthetic first message")
      const first = getChatState().messages[0]
      vi.spyOn(console, "error").mockImplementation(() => {})
      handlePicoMessage({ type: "error", payload: { request_id: first.id } }, "saved-thread")
      expect(store.get(pendingSessionsAtom).has("saved-thread")).toBe(false)
    } finally {
      store.set(gatewayAtom, priorGateway)
    }
  })

  it("ignores restoration after the chat connection is torn down", async () => {
    vi.mocked(loadSessionMessages).mockResolvedValueOnce(history)
    const restoring = hydrateActiveSession()

    teardownChatStore()
    await restoring

    expect(getChatState().messages).toEqual([])
  })

  it("sends a side reply only over the grouped session's open socket", async () => {
    const sockets: Socket[] = []
    class Socket {
      static OPEN = 1
      static CONNECTING = 0
      static CLOSING = 2
      readyState = Socket.OPEN
      send = vi.fn()
      close = vi.fn()
      readonly url: string

      constructor(url: string) {
        this.url = url
        sockets.push(this)
      }
    }
    vi.stubGlobal("WebSocket", Socket)
    vi.mocked(loadSessionMessages).mockResolvedValue(history)
    const store = getDefaultStore()
    const priorGateway = store.get(gatewayAtom)
    const priorGroups = store.get(splitConversationsAtom)
    const priorState = store.get(splitSessionStatesAtom)
    try {
      store.set(splitConversationsAtom, [["saved-thread", "side-thread"]])
      store.set(gatewayAtom, { ...priorGateway, status: "running" })
      initializeChatStore()
      await vi.waitFor(() =>
        expect(store.get(splitReplySessionsAtom).has("side-thread")).toBe(true),
      )

      expect(sendSplitChatMessage("saved-thread", "Wrong target")).toBe(false)
      expect(sendSplitChatMessage("unrelated-thread", "Wrong target")).toBe(
        false,
      )
      expect(sendSplitChatMessage("side-thread", "Synthetic side reply")).toBe(
        true,
      )
      expect(
        sendSplitChatMessage("side-thread", "Duplicate in-flight reply"),
      ).toBe(false)
      const side = sockets.find(({ url }) =>
        url.includes("session_id=side-thread"),
      )
      expect(side?.send).toHaveBeenCalledTimes(1)
      expect(JSON.parse(side?.send.mock.calls[0][0] as string)).toMatchObject({
        type: "message.send",
        payload: { content: "Synthetic side reply" },
      })
      expect(
        sockets
          .filter((socket) => socket !== side)
          .every(({ send }) => send.mock.calls.length === 0),
      ).toBe(true)
      expect(
        store.get(splitSessionStatesAtom)["side-thread"].messages.at(-1)
          ?.content,
      ).toBe("Synthetic side reply")
      expect(getChatState().messages).toEqual(history.messages)
      expect(readStoredSessionId()).toBe("saved-thread")
    } finally {
      teardownChatStore()
      store.set(splitConversationsAtom, priorGroups)
      store.set(splitSessionStatesAtom, priorState)
      store.set(gatewayAtom, priorGateway)
    }
  })
})
