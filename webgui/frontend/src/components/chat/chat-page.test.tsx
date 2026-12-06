import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { afterEach, describe, expect, it, vi } from "vitest"

import { getFilePreview } from "@/api/files"
import {
  clearConversationWork,
  hasConversationWork,
} from "@/features/chat/conversation-work"
import { desktop } from "@/lib/desktop"
import { clearStoredSessionId } from "@/features/chat/state"
import { type ChatMessage, updateChatStore } from "@/store/chat"

import { ChatPage } from "./chat-page"
import { contextViewsAtom, openContextSessionsAtom } from "./session-inspector-state"

const { sendMessage, usePicoChat, sessionId } = vi.hoisted(() => ({
  sendMessage: vi.fn(() => true),
  usePicoChat: vi.fn(),
  sessionId: "test-workbench",
}))

vi.mock("@/api/files", () => ({ getFilePreview: vi.fn() }))
vi.mock("@/lib/desktop", () => ({ desktop: vi.fn() }))
vi.mock("@/api/sessions", () => ({
  getSessionHistory: vi.fn(async () => ({})),
}))
vi.mock("@/hooks/use-pico-chat", () => ({
  usePicoChat,
  formatMessageTime: () => "10:24",
}))
vi.mock("@/hooks/use-gateway", () => ({
  useGateway: () => ({ state: "running" }),
}))
vi.mock("@/hooks/use-chat-models", () => ({
  useChatModels: () => ({
    defaultModelName: "test-model",
    // Keep unrelated model discovery outside this interaction.
    hasAvailableModels: false,
  }),
}))
vi.mock("@/hooks/use-session-usage", () => ({ useSessionUsage: () => ({}) }))
vi.mock("@/hooks/use-slash-commands", () => ({ useSlashCommands: () => [] }))
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) =>
      options?.defaultValue ?? key,
  }),
}))

const messages: ChatMessage[] = [
  {
    id: "user-1",
    role: "user",
    content: "Run the synthetic example",
    timestamp: "",
  },
  {
    id: "thought-1",
    role: "assistant",
    kind: "thought",
    content: "Real reasoning for this test.",
    timestamp: "",
  },
  {
    id: "tools-1",
    role: "assistant",
    kind: "tool_calls",
    content: "",
    timestamp: "",
    toolCalls: [
      {
        id: "call-1",
        function: { name: "exec", arguments: '{"command":"example"}' },
        output: "Synthetic command output.",
      },
      {
        id: "call-2",
        function: { name: "read_file", arguments: '{"path":"example.go"}' },
        output: "First read.",
      },
    ],
  },
  {
    id: "final-1",
    role: "assistant",
    kind: "normal",
    modelName: "test-model",
    content: "Synthetic final reply.",
    timestamp: "",
  },
]

afterEach(() => {
  getDefaultStore().set(openContextSessionsAtom, new Set())
  getDefaultStore().set(contextViewsAtom, {})
  clearConversationWork()
  clearStoredSessionId()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  vi.mocked(desktop).mockReset()
})

describe("conversation workbench", () => {
  it("opens reasoning through the agent inspector, expands tools independently, and previews a file", async () => {
    vi.stubGlobal("CSS", { escape: (name: string) => name })
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: vi.fn(),
    })
    usePicoChat.mockReturnValue({
      messages,
      activeSessionId: sessionId,
      connectionState: "connected",
      isTyping: false,
      isCompacting: false,
      compactionMarkers: [],
      hasHydratedActiveSession: true,
      sendMessage,
      historyStart: 0,
    })
    vi.mocked(getFilePreview).mockResolvedValueOnce({
      path: "example.go",
      content: "package sample",
    })

    const { unmount } = render(<ChatPage />)

    try {
      expect(
        screen.getByRole("heading", { name: "Run the synthetic example" }),
      ).toBeInTheDocument()
      expect(screen.getByText("Synthetic final reply.")).toBeInTheDocument()
      expect(screen.queryByRole("complementary", { name: "chat.workspace.overview" })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "chat.workspace.openOverview" }))
      const overview = screen.getByRole("complementary", {
        name: "chat.workspace.overview",
      })

      fireEvent.click(
        within(overview).getByRole("button", { name: /test-model/ }),
      )
      expect(
        within(overview).getByRole("heading", {
          name: "sessionInspector.agent",
        }),
      ).toBeVisible()
      expect(
        screen.queryByText("Real reasoning for this test."),
      ).not.toBeInTheDocument()
      fireEvent.click(
        within(overview).getByRole("button", {
          name: "sessionInspector.openReasoning",
        }),
      )
      expect(
        await screen.findByText("Real reasoning for this test."),
      ).toBeVisible()
      expect(
        screen.getByRole("button", {
          name: "chat.reasoningLabel",
          expanded: true,
        }),
      ).toHaveFocus()
      fireEvent.click(
        within(overview).getByRole("button", {
          name: "chat.workspace.overview",
        }),
      )

      fireEvent.click(
        within(overview).getByRole("button", { name: "exec example" }),
      )
      expect(
        await screen.findByText("Synthetic command output."),
      ).toBeInTheDocument()
      expect(screen.queryByText("First read.")).not.toBeInTheDocument()
      fireEvent.click(
        screen.getByRole("button", { name: /Read file example.go/ }),
      )
      expect(screen.getByText("Synthetic command output.")).toBeInTheDocument()
      expect(screen.getByText("First read.")).toBeInTheDocument()

      expect(screen.getByText("Real reasoning for this test.")).toBeVisible()

      fireEvent.click(
        within(overview).getByRole("button", { name: "example.go" }),
      )
      expect(
        await within(overview).findByRole("region", { name: "File preview" }),
      ).toBeInTheDocument()
      expect(getFilePreview).toHaveBeenCalledWith("example.go")
      expect(within(overview).getByText(/sample/)).toBeInTheDocument()
      fireEvent.click(within(overview).getByRole("button", { name: "chat.workspace.closeOverview" }))
      expect(screen.queryByRole("complementary", { name: "chat.workspace.overview" })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "chat.workspace.openOverview" }))
      expect(within(overview).getByRole("region", { name: "File preview" })).toBeVisible()
    } finally {
      unmount()
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
    }
  })
})

describe("unsent conversation work", () => {
  function selectSession(id: string, isTyping = false) {
    updateChatStore({ activeSessionId: id })
    usePicoChat.mockReturnValue({
      messages,
      activeSessionId: id,
      connectionState: "connected",
      compactionMarkers: [],
      hasHydratedActiveSession: true,
      isTyping,
      sendMessage,
      historyStart: 0,
    })
  }

  function input() {
    return screen.getByRole("textbox", { name: "chat.workspace.input" })
  }

  it("opens the inspector for one conversation without opening the next new conversation", () => {
    selectSession("known-with-overview")
    const view = render(<ChatPage />)
    const aside = () => screen.queryByRole("complementary", { name: "chat.workspace.overview" })
    fireEvent.click(screen.getByRole("button", { name: "chat.workspace.openOverview" }))
    expect(aside()).toBeVisible()

    selectSession("fresh-conversation")
    view.rerender(<ChatPage />)
    expect(aside()).not.toBeInTheDocument()

    selectSession("known-with-overview")
    view.rerender(<ChatPage />)
    expect(aside()).toBeVisible()
  })

  it("keeps files from a native dialog with the conversation that opened it", async () => {
    let resolvePicker!: (files: File[]) => void
    const pickFiles = vi.fn(() => new Promise<File[]>((resolve) => {
      resolvePicker = resolve
    }))
    vi.mocked(desktop).mockReturnValue({
      pickFiles,
      pickDirectory: vi.fn(),
      saveFile: vi.fn(),
      copyText: vi.fn(),
      openExternal: vi.fn(),
      fullscreen: vi.fn(),
      setWorkbenchBusy: vi.fn(),
    })
    const browserPicker = vi.spyOn(HTMLInputElement.prototype, "click")
    selectSession("native-file-a")
    const { rerender } = render(<ChatPage />)

    try {
      fireEvent.click(screen.getByRole("button", { name: "chat.attachFiles" }))
      expect(pickFiles).toHaveBeenCalledWith(
        expect.objectContaining({ purpose: "chat", multiple: true }),
        expect.any(AbortSignal),
      )
      expect(browserPicker).not.toHaveBeenCalled()
      expect(hasConversationWork("native-file-a")).toBe(true)

      selectSession("native-file-b")
      rerender(<ChatPage />)
      await act(async () => resolvePicker([
        new File(["native attachment"], "native-a.txt", { type: "text/plain" }),
      ]))
      expect(screen.queryByText("native-a.txt")).not.toBeInTheDocument()

      selectSession("native-file-a")
      rerender(<ChatPage />)
      expect(await screen.findByText("native-a.txt")).toBeVisible()
    } finally {
      browserPicker.mockRestore()
    }
  })

  it("keeps drafts and an asynchronous upload in the conversation where they began", async () => {
    selectSession("draft-a")
    const { container, rerender, unmount } = render(<ChatPage />)
    fireEvent.change(input(), { target: { value: "Draft for A" } })
    const filePicker = container.querySelector<HTMLInputElement>('input[type="file"]')
    expect(filePicker).not.toBeNull()
    if (!filePicker) throw new Error("Browser file input is missing")
    const clickPicker = vi.spyOn(filePicker, "click")
    fireEvent.click(screen.getByRole("button", { name: "chat.attachFiles" }))
    expect(clickPicker).toHaveBeenCalledOnce()
    clickPicker.mockRestore()
    fireEvent.change(filePicker, {
      target: {
        files: [
          new File(["Synthetic file"], "draft-a.txt", { type: "text/plain" }),
        ],
      },
    })

    selectSession("draft-b")
    rerender(<ChatPage />)
    expect(input()).toHaveValue("")
    expect(screen.queryByText("draft-a.txt")).not.toBeInTheDocument()
    fireEvent.change(input(), { target: { value: "Draft for B" } })
    unmount()

    const remounted = render(<ChatPage />)
    expect(input()).toHaveValue("Draft for B")
    expect(screen.queryByText("draft-a.txt")).not.toBeInTheDocument()
    selectSession("draft-a")
    remounted.rerender(<ChatPage />)
    expect(input()).toHaveValue("Draft for A")
    expect(await screen.findByText("draft-a.txt")).toBeInTheDocument()

    act(() => clearConversationWork("draft-a"))
    expect(input()).toHaveValue("")
    expect(screen.queryByText("draft-a.txt")).not.toBeInTheDocument()
    selectSession("draft-b")
    remounted.rerender(<ChatPage />)
    expect(input()).toHaveValue("Draft for B")
  })

  it("stops an active microphone when the conversation changes", async () => {
    const stopTrack = vi.fn()
    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: stopTrack }],
    }))
    class TestRecorder {
      static isTypeSupported = () => true
      state = "inactive"
      onstop?: () => void
      start() {
        this.state = "recording"
      }
      stop() {
        this.state = "inactive"
        this.onstop?.()
      }
    }
    vi.stubGlobal("MediaRecorder", TestRecorder)
    vi.stubGlobal("isSecureContext", true)
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    })

    try {
      selectSession("recording-a")
      const { rerender } = render(<ChatPage />)
      fireEvent.click(
        screen.getByRole("button", { name: "chat.recordVoiceMessage" }),
      )
      expect(
        await screen.findByRole("button", { name: "chat.stopRecording" }),
      ).toBeInTheDocument()
      selectSession("recording-b")
      rerender(<ChatPage />)
      expect(stopTrack).toHaveBeenCalledOnce()
      expect(
        screen.queryByRole("button", { name: "chat.stopRecording" }),
      ).not.toBeInTheDocument()
      expect(sendMessage).not.toHaveBeenCalled()
    } finally {
      Reflect.deleteProperty(navigator, "mediaDevices")
    }
  })

  it("keeps queued messages through remount and sends only in the owning conversation", async () => {
    selectSession("queue-a", true)
    const { rerender, unmount } = render(<ChatPage />)
    fireEvent.change(input(), { target: { value: "Only queue this in A" } })
    fireEvent.keyDown(input(), { key: "Enter" })
    expect(screen.getByText("Only queue this in A")).toBeInTheDocument()
    expect(sendMessage).not.toHaveBeenCalled()

    selectSession("queue-b")
    rerender(<ChatPage />)
    expect(screen.queryByText("Only queue this in A")).not.toBeInTheDocument()
    unmount()
    const remounted = render(<ChatPage />)
    expect(sendMessage).not.toHaveBeenCalled()

    selectSession("queue-a", true)
    remounted.rerender(<ChatPage />)
    expect(screen.getByText("Only queue this in A")).toBeInTheDocument()
    selectSession("queue-a")
    remounted.rerender(<ChatPage />)
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
        content: "Only queue this in A",
        attachments: [],
      }),
    )
    expect(screen.queryByText("Only queue this in A")).not.toBeInTheDocument()
  })
})
