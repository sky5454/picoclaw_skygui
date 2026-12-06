import { atom, getDefaultStore } from "jotai"

import type { PendingFollowUp } from "@/features/chat/follow-up"
import type { ChatAttachment } from "@/store/chat"

interface ConversationDraft {
  input: string
  attachments: ChatAttachment[]
}

export const emptyConversationDraft: ConversationDraft = {
  input: "",
  attachments: [],
}
export const conversationDraftsAtom = atom(new Map<string, ConversationDraft>())
export const conversationQueueAtom = atom<PendingFollowUp[]>([])

const store = getDefaultStore()
const attachmentReads = new Map<string, Set<AbortController>>()
const readingAttachmentsAtom = atom(false)

export const hasUnsentWorkbenchWorkAtom = atom(
  (get) =>
    get(conversationDraftsAtom).size > 0 ||
    get(conversationQueueAtom).length > 0 ||
    get(readingAttachmentsAtom),
)

export function getConversationDraft(sessionId: string) {
  return (
    store.get(conversationDraftsAtom).get(sessionId) ?? emptyConversationDraft
  )
}

export function updateConversationDraft(
  sessionId: string,
  update: (draft: ConversationDraft) => ConversationDraft,
) {
  store.set(conversationDraftsAtom, (drafts) => {
    const draft = update(drafts.get(sessionId) ?? emptyConversationDraft)
    const next = new Map(drafts)
    if (draft.input || draft.attachments.length > 0) {
      next.set(sessionId, draft)
    } else {
      next.delete(sessionId)
    }
    return next
  })
}

export function hasConversationWork(sessionId: string) {
  return (
    store.get(conversationDraftsAtom).has(sessionId) ||
    attachmentReads.has(sessionId) ||
    store
      .get(conversationQueueAtom)
      .some((item) => item.sessionId === sessionId)
  )
}

export function trackAttachmentRead(sessionId: string) {
  const controller = new AbortController()
  const reads = attachmentReads.get(sessionId) ?? new Set<AbortController>()
  reads.add(controller)
  attachmentReads.set(sessionId, reads)
  store.set(readingAttachmentsAtom, true)
  return {
    signal: controller.signal,
    finish: () => {
      reads.delete(controller)
      if (reads.size === 0 && attachmentReads.get(sessionId) === reads) {
        attachmentReads.delete(sessionId)
      }
      store.set(readingAttachmentsAtom, attachmentReads.size > 0)
    },
  }
}

export function clearConversationWork(sessionId?: string) {
  const ids = sessionId === undefined ? attachmentReads.keys() : [sessionId]
  for (const id of ids) {
    attachmentReads.get(id)?.forEach((controller) => controller.abort())
    attachmentReads.delete(id)
  }
  store.set(readingAttachmentsAtom, attachmentReads.size > 0)
  if (sessionId === undefined) {
    store.set(conversationDraftsAtom, new Map())
    store.set(conversationQueueAtom, [])
    return
  }
  updateConversationDraft(sessionId, () => emptyConversationDraft)
  store.set(conversationQueueAtom, (queue) =>
    queue.filter((item) => item.sessionId !== sessionId),
  )
}
