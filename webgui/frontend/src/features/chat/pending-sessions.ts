import { atom } from "jotai"

import type { SessionSummary } from "@/api/sessions"
import type { ChatMessage } from "@/store/chat"

// A first send can precede the gateway's first persisted history record.
export const pendingSessionsAtom = atom(new Map<string, ChatMessage>())

export const forgetPendingSessionsAtom = atom(
  null,
  (get, set, ids: string[]) => {
    const pending = get(pendingSessionsAtom)
    if (!ids.some((id) => pending.has(id))) return
    const next = new Map(pending)
    for (const id of ids) next.delete(id)
    set(pendingSessionsAtom, next)
  },
)

export function projectSessions(
  saved: SessionSummary[],
  pending: Map<string, ChatMessage>,
) {
  if (!pending.size) return saved
  const confirmed = new Set(
    saved.filter((row) => row.message_count > 0).map((row) => row.id),
  )
  const local = new Map<string, SessionSummary>()
  for (const [id, message] of pending) {
    if (confirmed.has(id)) continue
    const attachment = message.attachments?.[0]
    const title = Array.from(
      message.content ||
        attachment?.filename ||
        (attachment?.type === "image" ? "[image]" : "[attachment]"),
    )
      .slice(0, 60)
      .join("")
    const date = new Date(message.timestamp).toISOString()
    local.set(id, {
      id,
      title,
      preview: title,
      created: date,
      updated: date,
      message_count: 1,
    })
  }
  if (!local.size) return saved
  return [...saved.filter((row) => !local.has(row.id)), ...local.values()].sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      Date.parse(b.updated) - Date.parse(a.updated),
  )
}
