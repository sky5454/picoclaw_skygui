import { atom } from "jotai"

import type { WebSnapshot } from "@/components/chat/session-overview-data"
import { removeSplitConversation } from "@/features/chat/split-groups"
import { splitConversationsAtom } from "@/store/chat"

export type InspectorView =
  | { kind: "conversation"; id: string; title: string; grouped: boolean }
  | { kind: "agent" }
  | { kind: "web"; snapshot: WebSnapshot }

type ContextView = InspectorView | { kind: "file"; path: string }

export const openContextSessionsAtom = atom<ReadonlySet<string>>(
  new Set<string>(),
)
export const contextViewsAtom = atom<Record<string, ContextView | undefined>>(
  {},
)
export const openCompanionAtom = atom(
  null,
  (_get, set, mainId: string, companion: { id: string; title: string }) => {
    if (mainId === companion.id) return
    set(splitConversationsAtom, (groups) => [
      ...removeSplitConversation(
        removeSplitConversation(groups, mainId),
        companion.id,
      ),
      [mainId, companion.id],
    ])
    set(contextViewsAtom, (views) => ({
      ...views,
      [mainId]: { kind: "conversation", grouped: true, ...companion },
    }))
    set(openContextSessionsAtom, (open) => new Set(open).add(mainId))
  },
)

export const removeConversationViewsAtom = atom(
  null,
  (_get, set, id: string) => {
    set(splitConversationsAtom, (groups) => removeSplitConversation(groups, id))
    set(contextViewsAtom, (views) =>
      Object.fromEntries(
        Object.entries(views).filter(
          ([mainId, view]) =>
            mainId !== id && !(view?.kind === "conversation" && view.id === id),
        ),
      ),
    )
    set(openContextSessionsAtom, (open) => {
      const next = new Set(open)
      next.delete(id)
      return next
    })
  },
)
