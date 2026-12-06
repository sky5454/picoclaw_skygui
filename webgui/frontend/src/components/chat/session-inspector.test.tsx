import { act, render, screen, waitFor } from "@testing-library/react"
import { getDefaultStore } from "jotai"
import { expect, it, vi } from "vitest"

import {
  type SessionHistoryPage,
  loadSessionMessages,
} from "@/features/chat/history"
import { type ChatMessage, splitSessionStatesAtom } from "@/store/chat"

import { SessionInspector } from "./session-inspector"

vi.mock("@/features/chat/history", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/chat/history")>()),
  loadSessionMessages: vi.fn(),
}))

it("keeps the split socket's transcript when a stale current-page read finishes", async () => {
  const store = getDefaultStore()
  const original = store.get(splitSessionStatesAtom)
  const target = "split-race"
  let completeRead: (page: SessionHistoryPage) => void = () => {}
  vi.mocked(loadSessionMessages).mockReturnValueOnce(
    new Promise((resolve) => {
      completeRead = resolve
    }),
  )
  const stamp = 1_780_000_000_000
  const messages: ChatMessage[] = [
    {
      id: "live-user-one",
      role: "user",
      content: "Repeat this",
      timestamp: stamp,
    },
    {
      id: "live-one",
      role: "assistant",
      kind: "normal",
      content: "Repeated reply",
      timestamp: stamp + 1,
    },
    {
      id: "live-user-two",
      role: "user",
      content: "Repeat this",
      timestamp: stamp + 2,
    },
    {
      id: "live-two",
      role: "assistant",
      kind: "normal",
      content: "Repeated reply",
      timestamp: stamp + 3,
    },
  ]
  const stale: SessionHistoryPage = {
    start: 0,
    hasMore: false,
    messages: [{ ...messages[1], id: "hist-1", timestamp: stamp - 300_000 }],
  }
  const view = render(
    <SessionInspector
      view={{
        kind: "conversation",
        id: target,
        title: "Related",
        grouped: true,
      }}
      messages={[]}
      onOpenMain={() => {}}
      onJumpToActivity={() => {}}
    />,
  )
  try {
    await waitFor(() =>
      expect(loadSessionMessages).toHaveBeenCalledWith(target),
    )
    act(() =>
      store.set(splitSessionStatesAtom, {
        ...original,
        [target]: {
          messages,
          isTyping: false,
          isCompacting: false,
          compactionMarkers: [],
          historyStart: 0,
          hasMoreHistory: false,
        },
      }),
    )
    await act(async () => completeRead(stale))
    expect(screen.getAllByText("Repeated reply", { exact: true })).toHaveLength(
      2,
    )
    expect(screen.getAllByText("Repeat this", { exact: true })).toHaveLength(2)
  } finally {
    view.unmount()
    store.set(splitSessionStatesAtom, original)
  }
})
