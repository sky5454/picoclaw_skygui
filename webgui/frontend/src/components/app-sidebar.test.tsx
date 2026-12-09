import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { Provider, createStore } from "jotai"
import { describe, expect, it, vi } from "vitest"

import { type SessionSummary } from "@/api/sessions"
import {
  WorkbenchNavigation,
  type WorkbenchNavigationScope,
} from "@/components/app-sidebar"
import { contextViewsAtom } from "@/components/chat/session-inspector-state"
import { TooltipProvider } from "@/components/ui/tooltip"
import {
  clearConversationWork,
  hasConversationWork,
  trackAttachmentRead,
  updateConversationDraft,
} from "@/features/chat/conversation-work"
import i18n from "@/i18n"
import { pendingSessionsAtom } from "@/features/chat/pending-sessions"
import {
  pendingScrollTargetAtom,
  sessionHistoryRevisionAtom,
  splitConversationsAtom,
  unreadSessionIdsAtom,
} from "@/store/chat"

const mocks = vi.hoisted(() => ({
  getSessions: vi.fn(),
  searchSessions: vi.fn(),
  deleteSession: vi.fn(),
  getChannelsCatalog: vi.fn(),
  getChannelConfig: vi.fn(),
  switchSession: vi.fn(),
  newChat: vi.fn(),
  onOpenWorkspace: vi.fn(),
  onCollapse: vi.fn(),
  messages: [],
}))

vi.mock("@/api/sessions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/sessions")>()),
  getSessions: mocks.getSessions,
  searchSessions: mocks.searchSessions,
  deleteSession: mocks.deleteSession,
}))

vi.mock("@/api/channels", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/channels")>()),
  getChannelsCatalog: mocks.getChannelsCatalog,
  getChannelConfig: mocks.getChannelConfig,
}))

vi.mock("@/hooks/use-pico-chat", () => ({
  usePicoChat: () => ({
    activeSessionId: "pico-current",
    isTyping: false,
    messages: mocks.messages,
    newChat: mocks.newChat,
    switchSession: mocks.switchSession,
  }),
}))

const conversations: SessionSummary[] = ["pico-current", "pico-unread"].map(
  (id, index) => ({
    id,
    title: index ? "Review build results" : "Implement queue",
    preview: "",
    created: "",
    updated: "",
    message_count: 1,
  }),
)

async function renderNavigation(
  scope: WorkbenchNavigationScope = "workspace",
  sessionList = conversations,
  feishuConfig: { enabled?: boolean } = { enabled: false },
) {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)
  await i18n.changeLanguage("en")
  mocks.getSessions.mockResolvedValue(sessionList)
  mocks.getChannelsCatalog.mockResolvedValue({
    channels: [
      { name: "weixin", config_key: "weixin" },
      { name: "feishu", config_key: "feishu" },
      {
        name: "deployment_chat",
        config_key: "deployment_chat",
        display_name: "Deployment Chat",
      },
    ],
  })
  mocks.getChannelConfig.mockImplementation(async (name: string) => ({
    config:
      name === "feishu"
        ? feishuConfig
        : { enabled: true, allow_from: ["synthetic-sender"] },
  }))
  const store = createStore()
  store.set(splitConversationsAtom, [])
  store.set(unreadSessionIdsAtom, new Set(["pico-unread"]))

  const root = createRootRoute({
    component: () => (
      <>
        <WorkbenchNavigation
          scope={scope}
          onOpenWorkspace={mocks.onOpenWorkspace}
          onCollapse={mocks.onCollapse}
        />
        <Outlet />
      </>
    ),
  })
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/" }),
    createRoute({ getParentRoute: () => root, path: "/channels/$name" }),
    createRoute({ getParentRoute: () => root, path: "/conversations/$channel" }),
    createRoute({ getParentRoute: () => root, path: "/config" }),
    createRoute({ getParentRoute: () => root, path: "/config/raw" }),
    createRoute({ getParentRoute: () => root, path: "/logs" }),
  ])
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  })
  render(
    <Provider store={store}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </Provider>,
  )
  return { store }
}

describe("WorkbenchNavigation", () => {
  it("keeps a first send visible through a stale history fetch and replaces it when saved", async () => {
    const { store } = await renderNavigation()
    await screen.findByText("Review build results")
    act(() => {
      store.set(pendingSessionsAtom, new Map([["new", {
        id: "request", role: "user", content: "First send", timestamp: Date.now(),
      }]]))
      store.set(sessionHistoryRevisionAtom, (n) => n + 1)
    })
    fireEvent.click(await screen.findByRole("button", { name: "First send" }))
    expect(mocks.switchSession).toHaveBeenCalledWith("new")
    mocks.getSessions.mockResolvedValue([{ ...conversations[0], id: "new", title: "Saved title" }])
    act(() => store.set(sessionHistoryRevisionAtom, (n) => n + 1))
    await screen.findByRole("button", { name: "Saved title" })
    expect(screen.queryByText("First send")).toBeNull()
    expect(store.get(pendingSessionsAtom).size).toBe(0)
  })
  it("opens conversations and settings through separate workspace links", async () => {
    await renderNavigation()

    const wechat = await screen.findByRole("link", {
      name: "WeChat Conversations",
    })
    expect(wechat).toHaveAttribute("href", "/conversations/weixin")
    await waitFor(() =>
      expect(wechat).toHaveAccessibleDescription("Enabled in config"),
    )
    expect(wechat.querySelector("[data-channel-state]")).toHaveAttribute(
      "data-channel-state",
      "enabled",
    )
    expect(screen.getByRole("link", { name: "WeChat Settings" })).toHaveAttribute(
      "href",
      "/channels/weixin",
    )
    const feishu = screen.getByRole("link", { name: "Feishu Conversations" })
    expect(feishu).toHaveAttribute("href", "/conversations/feishu")
    expect(feishu).toHaveAccessibleDescription("Disabled in config")
    expect(feishu.querySelector("[data-channel-state]")).toHaveAttribute(
      "data-channel-state",
      "disabled",
    )
    expect(screen.getByRole("link", { name: "Feishu Settings" })).toHaveAttribute(
      "href",
      "/channels/feishu",
    )
    expect(screen.queryByRole("link", { name: "Deployment Chat" })).toBeNull()
    expect(screen.queryByText("synthetic-sender")).toBeNull()
    expect(
      screen.getByRole("button", { name: /^Review build results/ }),
    ).toHaveTextContent("Review build results")
  })

  it("describes an unknown config state and reveals it on hover or focus", async () => {
    await renderNavigation("workspace", conversations, {})
    const wechat = await screen.findByRole("link", {
      name: "WeChat Conversations",
    })
    await waitFor(() =>
      expect(wechat).toHaveAccessibleDescription("Enabled in config"),
    )
    fireEvent.pointerMove(wechat, { pointerType: "mouse" })
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Enabled in config",
    )
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())

    const feishu = screen.getByRole("link", { name: "Feishu Conversations" })
    expect(feishu).toHaveAccessibleDescription("Configuration status unknown")
    expect(feishu.querySelector("[data-channel-state]")).toHaveAttribute(
      "data-channel-state",
      "unknown",
    )
    fireEvent.focus(feishu)
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Configuration status unknown",
    )
    expect(feishu).toHaveAccessibleDescription("Configuration status unknown")
  })

  it("marks only the active session and leaves the new conversation action unselected", async () => {
    await renderNavigation()
    const active = await screen.findByRole("button", {
      name: "Implement queue",
    })
    const unread = screen.getByRole("button", { name: /^Review build results/ })
    const newChat = screen.getByRole("button", { name: "New Chat" })

    expect(active).toHaveAttribute("aria-current", "page")
    expect(unread).not.toHaveAttribute("aria-current")
    expect(newChat).not.toHaveAttribute("aria-current")
    fireEvent.click(newChat)
    expect(mocks.newChat).toHaveBeenCalledOnce()
  })

  it("uses real timestamps only to distinguish titles shared by multiple sessions", async () => {
    const day = "2026-12-06"
    const sessions = conversations.map((session, index) => ({
      ...session,
      title: "Review build results",
      updated: `${day}T0${index + 1}:00:00Z`,
    }))
    await renderNavigation("workspace", sessions)
    const rows = await screen.findAllByRole("button", {
      name: /^Review build results · Updated /,
    })
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelector("time")).toHaveAttribute(
      "datetime",
      sessions[0].updated,
    )
    expect(rows[1].querySelector("time")).toHaveAttribute(
      "datetime",
      sessions[1].updated,
    )
    expect(rows[0].getAttribute("aria-label")).not.toBe(
      rows[1].getAttribute("aria-label"),
    )
  })

  it("routes every channel settings entry directly to configuration", async () => {
    await renderNavigation("channels")
    expect(
      await screen.findByRole("link", { name: "Deployment Chat" }),
    ).toHaveAttribute("href", "/channels/deployment_chat")
    expect(screen.getByRole("link", { name: "WeChat" })).toHaveAttribute(
      "href",
      "/channels/weixin",
    )
    expect(screen.getByRole("link", { name: "Feishu" })).toHaveAttribute(
      "href",
      "/channels/feishu",
    )
    expect(
      screen.queryByRole("link", {
        name: /^(WeChat|Feishu) (Conversations|Settings)$/,
      }),
    ).toBeNull()
  })

  it("opens a detached search, keeps history visible, and jumps to the matched message", async () => {
    const { store } = await renderNavigation()
    mocks.searchSessions.mockResolvedValue({
      results: [
        {
          session_id: "pico-unread",
          message_index: 12,
          title: "Review build results",
          role: "assistant",
          snippet: "Fix queue retry condition",
          match_start: 4,
          match_end: 9,
        },
      ],
      truncated: false,
      has_more: false,
    })
    const historyRow = await screen.findByRole("button", { name: /^Implement queue/ })
    const trigger = screen.getByRole("button", { name: "Search conversation content" })
    expect(trigger).toHaveAttribute("title", "Search conversation content")
    expect(screen.queryByRole("searchbox")).toBeNull()
    fireEvent.focus(trigger)
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Search conversation content")

    fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, key: "F" })
    let search = await screen.findByRole("searchbox", { name: "Search conversation content" })
    expect(search).toHaveFocus()
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())
    expect(screen.getByRole("navigation")).not.toContainElement(search)
    expect(historyRow).toBeVisible()
    fireEvent.keyDown(search, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
    fireEvent.click(trigger)
    search = await screen.findByRole("searchbox", { name: "Search conversation content" })
    fireEvent.change(search, { target: { value: "queue" } })

    const result = await screen.findByRole("button", {
      name: /Review build results.*Fix queue retry condition/i,
    })
    expect(result.querySelector("mark")).toHaveTextContent("queue")
    expect(historyRow).toBeVisible()
    fireEvent.click(result)
    expect(mocks.switchSession).toHaveBeenCalledWith("pico-unread")
    expect(store.get(pendingScrollTargetAtom)).toEqual({
      sessionId: "pico-unread",
      messageIndex: 12,
    })
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull())
  })

  it("opens a history conversation in the right pane without switching the main chat", async () => {
    const { store } = await renderNavigation()
    const row = await screen.findByRole("button", { name: /^Implement queue/ })
    expect(row).not.toHaveAttribute("draggable")
    const actions = screen.getByRole("button", {
      name: "Actions for Review build results",
    })
    actions.focus()
    fireEvent.keyDown(actions, { key: "Enter" })
    const openIn = await screen.findByRole("menuitem", { name: "Open in" })
    openIn.focus()
    fireEvent.keyDown(openIn, { key: "ArrowRight" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Right pane" }))
    expect(store.get(contextViewsAtom)["pico-current"]).toEqual({
      kind: "conversation",
      id: "pico-unread",
      title: "Review build results",
      grouped: true,
    })
    expect(mocks.switchSession).not.toHaveBeenCalled()
  })

  it("requires confirmation before deleting a real session", async () => {
    mocks.deleteSession.mockResolvedValue(undefined)
    updateConversationDraft("pico-unread", (draft) => ({
      ...draft,
      input: "Pending review",
    }))
    updateConversationDraft("pico-current", (draft) => ({
      ...draft,
      input: "Keep this",
    }))
    const read = trackAttachmentRead("pico-unread")
    const { store } = await renderNavigation()
    const actions = await screen.findByRole("button", {
      name: "Actions for Review build results",
    })
    fireEvent.keyDown(actions, { key: "Enter" })
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete session" }),
    )
    const confirmation = await screen.findByRole("alertdialog")
    expect(confirmation).toHaveTextContent("Review build results")
    expect(mocks.deleteSession).not.toHaveBeenCalled()
    expect(hasConversationWork("pico-unread")).toBe(true)
    expect(read.signal.aborted).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Delete session" }))
    await waitFor(() =>
      expect(mocks.deleteSession).toHaveBeenCalledWith("pico-unread"),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /^Review build results/ }),
      ).toBeNull(),
    )
    expect(store.get(splitConversationsAtom)).toEqual([])
    expect(hasConversationWork("pico-unread")).toBe(false)
    expect(hasConversationWork("pico-current")).toBe(true)
    expect(read.signal.aborted).toBe(true)
    clearConversationWork("pico-current")
  })
})
