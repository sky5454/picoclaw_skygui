import { useAtomValue, useSetAtom } from "jotai"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { type SessionSummary, deleteSession, getSessions } from "@/api/sessions"
import {
  forgetPendingSessionsAtom,
  pendingSessionsAtom,
  projectSessions,
} from "@/features/chat/pending-sessions"

const LIMIT = 20

interface UseSessionHistoryOptions {
  activeSessionId: string
  onDeletedActiveSession: () => void
  archived?: boolean
}

export function useSessionHistory({
  activeSessionId,
  onDeletedActiveSession,
  archived = false,
}: UseSessionHistoryOptions) {
  const { t } = useTranslation()
  const observerRef = useRef<HTMLDivElement>(null)
  const offsetRef = useRef(0)
  const requestId = useRef(0)
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const pending = useAtomValue(pendingSessionsAtom)
  const forgetPending = useSetAtom(forgetPendingSessionsAtom)
  const visibleSessions = useMemo(
    () => (archived ? sessions : projectSessions(sessions, pending)),
    [archived, sessions, pending],
  )
  const [hasMore, setHasMore] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState(false)

  const loadSessions = useCallback(
    async (reset = true) => {
      const id = ++requestId.current
      try {
        const currentOffset = reset ? 0 : offsetRef.current
        if (reset) {
          setLoadError(false)
          setHasMore(true)
          offsetRef.current = 0
        }
        setIsLoadingMore(true)

        const data = archived
          ? await getSessions(currentOffset, LIMIT, true)
          : await getSessions(currentOffset, LIMIT)
        if (id !== requestId.current) return
        setLoadError(false)

        if (data.length < LIMIT) {
          setHasMore(false)
        }

        if (reset) {
          setSessions(data)
        } else {
          setSessions((prev) => {
            const existingIds = new Set(prev.map((s) => s.id))
            const newItems = data.filter((s) => !existingIds.has(s.id))
            return [...prev, ...newItems]
          })
        }

        offsetRef.current = currentOffset + data.length
        forgetPending(
          data
            .filter((row) => archived || row.message_count > 0)
            .map((row) => row.id),
        )
      } catch (err) {
        if (id !== requestId.current) return
        console.error("Failed to fetch session history:", err)
        setLoadError(true)
        if (!reset) {
          setHasMore(false)
        }
      } finally {
        if (id === requestId.current) setIsLoadingMore(false)
      }
    },
    [archived, forgetPending],
  )

  useEffect(() => {
    if (!observerRef.current || !hasMore || isLoadingMore || loadError) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries[0].isIntersecting &&
          hasMore &&
          !isLoadingMore &&
          !loadError
        ) {
          setIsLoadingMore(true)
          void loadSessions(false)
        }
      },
      { threshold: 0.1 },
    )

    observer.observe(observerRef.current)
    return () => observer.disconnect()
  }, [hasMore, isLoadingMore, loadError, loadSessions])

  const handleDeleteSession = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const deletedLoadedSession = sessions.some(
          (session) => session.id === id,
        )
        await deleteSession(id)
        forgetPending([id])
        ++requestId.current
        setIsLoadingMore(false)
        setSessions((prev) => prev.filter((s) => s.id !== id))
        if (deletedLoadedSession) {
          offsetRef.current = Math.max(offsetRef.current - 1, 0)
        }
        if (id === activeSessionId) {
          onDeletedActiveSession()
        }
        return true
      } catch (err) {
        console.error("Failed to delete session:", err)
        toast.error(t("chat.deleteSessionFailed"), {
          description: err instanceof Error ? err.message : undefined,
        })
        return false
      }
    },
    [activeSessionId, forgetPending, onDeletedActiveSession, sessions, t],
  )

  return {
    sessions: visibleSessions,
    hasMore,
    isLoadingMore,
    loadError,
    loadErrorMessage: t("chat.historyLoadFailed"),
    observerRef,
    loadSessions,
    handleDeleteSession,
  }
}
