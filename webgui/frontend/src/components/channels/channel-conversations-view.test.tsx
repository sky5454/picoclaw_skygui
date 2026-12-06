import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ChannelConversationsView } from "@/components/channels/channel-conversations-view"
import i18n from "@/i18n"

const { getList, getHistory } = vi.hoisted(() => ({
  getList: vi.fn(),
  getHistory: vi.fn(),
}))

vi.mock("@/api/channel-conversations", () => ({
  getChannelConversations: getList,
  getChannelConversation: getHistory,
}))

const conversations = [
  { id: "first", peer: "First test peer", updated: "2026-12-06T08:00:00Z" },
  { id: "second", peer: "Second test peer", updated: "2026-12-06T07:00:00Z" },
]

function renderHistory(channel: "weixin" | "feishu") {
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined)
  const root = createRootRoute()
  const route = createRoute({
    getParentRoute: () => root,
    path: "/conversations/$channel",
    validateSearch: (search: Record<string, unknown>) => ({
      conversation:
        typeof search.conversation === "string"
          ? search.conversation
          : undefined,
    }),
    component: () => (
      <ChannelConversationsView
        channel={route.useParams().channel}
        selection={route.useSearch().conversation}
      />
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({
      initialEntries: [`/conversations/${channel}`],
    }),
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

beforeEach(async () => {
  getList.mockReset()
  getHistory.mockReset()
  await i18n.changeLanguage("en")
})

describe("channel conversations", () => {
  it("opens the only saved conversation and makes read-only behavior explicit", async () => {
    getList.mockResolvedValue({
      enabled: true,
      conversations: [conversations[0]],
    })
    getHistory.mockResolvedValue({
      messages: [{ line: 2, role: "assistant", content: "Saved WeChat reply" }],
    })
    renderHistory("weixin")
    expect(await screen.findByText("Saved WeChat reply")).toBeVisible()
    expect(screen.getByText(/To reply, use the original app/)).toBeVisible()
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(getHistory).toHaveBeenCalledWith(
      "weixin",
      "first",
      undefined,
      expect.any(AbortSignal),
    )
  })

  it("lets the reader choose a peer and loads earlier history for the selected conversation", async () => {
    getList.mockResolvedValue({ enabled: true, conversations })
    getHistory
      .mockResolvedValueOnce({
        messages: [
          { line: 50, role: "user", content: "Recent Feishu message" },
        ],
        next_before: 50,
      })
      .mockResolvedValueOnce({
        messages: [
          { line: 1, role: "user", content: "Earlier Feishu message" },
        ],
      })
    renderHistory("feishu")
    expect(
      await screen.findByText("Choose a conversation to read its messages."),
    ).toBeVisible()
    expect(getHistory).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("link", { name: /Second test peer/ }))
    expect(await screen.findByText("Recent Feishu message")).toBeVisible()
    fireEvent.click(
      screen.getByRole("button", { name: "Load Earlier Messages" }),
    )
    expect(await screen.findByText("Earlier Feishu message")).toBeVisible()
    expect(getHistory).toHaveBeenLastCalledWith(
      "feishu",
      "second",
      50,
      expect.any(AbortSignal),
    )
    expect(
      screen.getByRole("link", { name: /Second test peer/ }),
    ).toHaveAttribute("aria-current", "page")
  })

  it("distinguishes a disabled channel from empty history", async () => {
    getList.mockResolvedValue({ enabled: false, conversations: [] })
    renderHistory("weixin")
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "This channel is disabled.",
      ),
    )
    expect(
      screen.getByText("No saved conversations for this channel."),
    ).toBeVisible()
  })
})
