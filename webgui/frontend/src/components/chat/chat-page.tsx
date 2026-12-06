import {
  IconActivity,
  IconAlertTriangle,
  IconArrowBackUp,
  IconChevronDown,
  IconGitFork,
  IconPlus,
} from "@tabler/icons-react"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import {
  type ChangeEvent,
  Children,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  type SessionDetail,
  forkSession,
  getSessionHistory,
} from "@/api/sessions"
import { ApprovalMessage } from "@/components/chat/approval-message"
import { AssistantMessage } from "@/components/chat/assistant-message"
import {
  ChatComposer,
  type ChatInputDisabledReason,
} from "@/components/chat/chat-composer"
import { ChatEmptyState } from "@/components/chat/chat-empty-state"
import { ChatTitleActions } from "@/components/chat/chat-title-actions"
import { CompactionIndicator } from "@/components/chat/compaction-indicator"
import { ConversationNavigator } from "@/components/chat/conversation-navigator"
import { FilePreviewPanel } from "@/components/chat/file-preview-panel"
import { ModelSelector } from "@/components/chat/model-selector"
import { ScrollToBottomButton } from "@/components/chat/scroll-to-bottom-button"
import { SessionInspector } from "@/components/chat/session-inspector"
import {
  type InspectorView,
  contextViewsAtom,
  openCompanionAtom,
  openContextSessionsAtom,
} from "@/components/chat/session-inspector-state"
import { SessionOverview } from "@/components/chat/session-overview"
import { toolArgumentPath } from "@/components/chat/session-overview-data"
import { TypingIndicator } from "@/components/chat/typing-indicator"
import { UserMessage } from "@/components/chat/user-message"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { WorkbenchIcon } from "@/components/workbench-icon"
import {
  type ChatRenderItem,
  buildChatRenderItems,
} from "@/features/chat/activity-groups"
import { isExecApprovalReply } from "@/features/chat/approval"
import {
  conversationDraftsAtom,
  conversationQueueAtom,
  emptyConversationDraft,
  getConversationDraft,
  trackAttachmentRead,
  updateConversationDraft,
} from "@/features/chat/conversation-work"
import {
  enqueuePendingFollowUp,
  nextPendingFollowUp,
  pendingFollowUpsForSession,
  removePendingFollowUp,
} from "@/features/chat/follow-up"
import {
  CHAT_ATTACHMENT_ACCEPT,
  buildChatAttachments,
  getTransferredFiles,
  hasFileTransfer,
} from "@/features/chat/image-input"
import { getPromptHistory } from "@/features/chat/prompt-history"
import { generateSessionId } from "@/features/chat/state"
import {
  type ConversationUsageStats,
  lastReplyCacheHitRate,
  lastTurnWorkedMs,
  summarizeConversationUsage,
} from "@/features/chat/usage"
import { useChatModels } from "@/hooks/use-chat-models"
import { useGateway } from "@/hooks/use-gateway"
import { usePicoChat } from "@/hooks/use-pico-chat"
import { useSessionUsage } from "@/hooks/use-session-usage"
import { useSlashCommands } from "@/hooks/use-slash-commands"
import { desktop } from "@/lib/desktop"
import type {
  ChatAttachment,
  ChatMessage,
  CompactionMarker,
  ConnectionState,
} from "@/store/chat"
import {
  composerFocusSignalAtom,
  composerInsertionAtom,
  getChatState,
  initializeSplitSessionState,
  pendingScrollTargetAtom,
  sessionRunningAtom,
  sessionStartedAtAtom,
  sessionTitlesAtom,
  splitConversationsAtom,
} from "@/store/chat"
import type { GatewayState } from "@/store/gateway"

import "./chat-workspace.css"

let pendingFollowUpCounter = 0

function createPendingFollowUpId() {
  pendingFollowUpCounter += 1
  return `follow-up-${Date.now()}-${pendingFollowUpCounter}`
}

function AssistantActivityGroup({
  label,
  status,
  children,
  isActive,
  messageIds,
  hasModelFailover = false,
}: {
  label: string
  status?: ReactNode
  children: ReactNode
  isActive: boolean
  messageIds: string[]
  hasModelFailover?: boolean
}) {
  const [open, setOpen] = useState<boolean>()
  const hasDetails = Children.count(children) > 0

  return (
    <Collapsible
      open={open ?? isActive}
      onOpenChange={setOpen}
      data-chat-activity-ids={messageIds.map(encodeURIComponent).join(" ")}
      className="pc-chat-activity group/activity w-full"
    >
      {hasDetails ? (
        <CollapsibleTrigger
          data-chat-activity-group
          className="pc-chat-activity__trigger flex w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px]"
        >
          {status ?? (
            <span className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-[12px] leading-4">
              {hasModelFailover ? (
                <IconAlertTriangle
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                />
              ) : (
                <IconActivity
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
              )}
              <span className="truncate">{label}</span>
            </span>
          )}
          <IconChevronDown className="size-3.5 shrink-0 transition-transform group-data-[state=open]/activity:rotate-180" />
        </CollapsibleTrigger>
      ) : (
        <div className="flex min-w-0 flex-1 items-center px-3 py-2.5 text-[13px] leading-5">
          {status}
        </div>
      )}
      {hasDetails && (
        <CollapsibleContent>
          <div className="space-y-0.75 px-2 pb-2">{children}</div>
        </CollapsibleContent>
      )}
    </Collapsible>
  )
}

const MIN_FILE_PREVIEW_PERCENT = 28
const MAX_FILE_PREVIEW_PERCENT = 64
const DEFAULT_FILE_PREVIEW_PERCENT = 100 / 2.6

function resolveChatInputDisabledReason({
  hasDefaultModel,
  modelLoadState,
  connectionState,
  gatewayState,
}: {
  hasDefaultModel: boolean
  modelLoadState?: "loading" | "ready" | "error"
  connectionState: ConnectionState
  gatewayState: GatewayState
}): ChatInputDisabledReason | null {
  if (gatewayState === "unknown") {
    return "gatewayUnknown"
  }

  if (gatewayState === "starting") {
    return "gatewayStarting"
  }

  if (gatewayState === "restarting") {
    return "gatewayRestarting"
  }

  if (gatewayState === "stopping") {
    return "gatewayStopping"
  }

  if (gatewayState === "stopped") {
    return "gatewayStopped"
  }

  if (gatewayState === "error") {
    return "gatewayError"
  }

  if (connectionState === "connecting") {
    return "websocketConnecting"
  }

  if (connectionState === "error") {
    return "websocketError"
  }

  if (connectionState === "disconnected") {
    return "websocketDisconnected"
  }

  if (!hasDefaultModel) {
    if (modelLoadState === "loading") return "modelLoading"
    if (modelLoadState === "error") return "modelLoadError"
    return "noDefaultModel"
  }

  return null
}

export function ChatPage() {
  const { t } = useTranslation()
  const titleId = useId()
  const contextId = useId()
  const workspaceRef = useRef<HTMLDivElement>(null)
  const openContextRef = useRef<HTMLButtonElement>(null)
  const closeContextRef = useRef<HTMLButtonElement>(null)
  const fileReturnFocusRef = useRef<HTMLElement | null>(null)
  const inspectorReturnFocusRef = useRef<HTMLElement | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pickingAttachments = useRef(false)
  const dragDepthRef = useRef(0)
  const [isAtBottom, setIsAtBottom] = useState(true)
  const drafts = useAtomValue(conversationDraftsAtom)
  const [pendingFollowUps, setPendingFollowUps] = useAtom(conversationQueueAtom)
  const [openContextSessions, setOpenContextSessions] = useAtom(
    openContextSessionsAtom,
  )
  const [contextViews, setContextViews] = useAtom(contextViewsAtom)
  const [filePreviewPercent, setFilePreviewPercent] = useState(
    DEFAULT_FILE_PREVIEW_PERCENT,
  )
  const [sessionHistoryError, setSessionHistoryError] = useState<string>()
  const fileResizeRef = useRef<{
    pointerId: number
    x: number
    width: number
    percent: number
  } | null>(null)
  const [isDragActive, setIsDragActive] = useState(false)
  const [sessionDetail, setSessionDetail] = useState<SessionDetail>()
  const openCompanion = useSetAtom(openCompanionAtom)
  const pendingReturnIndexRef = useRef<number | null>(null)
  const splitGroups = useAtomValue(splitConversationsAtom)
  const [pendingScrollTarget, setPendingScrollTarget] = useAtom(
    pendingScrollTargetAtom,
  )
  const [composerInsertion, setComposerInsertion] = useAtom(
    composerInsertionAtom,
  )
  const [composerFocusSignal, setComposerFocusSignal] = useAtom(
    composerFocusSignalAtom,
  )
  const handleComposerFocusHandled = useCallback(() => {
    setComposerFocusSignal(0)
  }, [setComposerFocusSignal])
  const sessionTitles = useAtomValue(sessionTitlesAtom)
  const sessionRunning = useAtomValue(sessionRunningAtom)
  const sessionStartedAt = useAtomValue(sessionStartedAtAtom)

  const {
    messages,
    connectionState,
    isTyping,
    isCompacting,
    compactionMarkers,
    activeSessionId,
    historyStart,
    hasHydratedActiveSession,
    hasMoreHistory,
    contextUsage,
    sendMessage,
    switchSession,
    loadOlderHistory,
    newChat,
  } = usePicoChat()
  const detail =
    sessionDetail?.id === activeSessionId ? sessionDetail : undefined
  const forkedFrom = detail?.forked_from
  const forkIndex = detail?.fork_index ?? 0
  const { input, attachments } =
    drafts.get(activeSessionId) ?? emptyConversationDraft
  const setInput = useCallback(
    (nextInput: string) => {
      updateConversationDraft(activeSessionId, (draft) => ({
        ...draft,
        input: nextInput,
      }))
    },
    [activeSessionId],
  )
  const setAttachments = (
    update: (items: ChatAttachment[]) => ChatAttachment[],
  ) => {
    updateConversationDraft(activeSessionId, (draft) => ({
      ...draft,
      attachments: update(draft.attachments),
    }))
  }
  const resetDraft = () =>
    updateConversationDraft(activeSessionId, () => emptyConversationDraft)

  const contextView = contextViews[activeSessionId]
  const contextVisibility = openContextSessions.has(activeSessionId)
    ? "open"
    : "closed"
  const setContextVisibility = (
    visibility: "open" | "closed",
    sessionId = activeSessionId,
  ) => {
    setOpenContextSessions((current) => {
      const shouldOpen = visibility === "open"
      if (current.has(sessionId) === shouldOpen) return current
      const next = new Set(current)
      if (shouldOpen) next.add(sessionId)
      else next.delete(sessionId)
      return next
    })
  }
  const filePreviewPath = contextView?.kind === "file" ? contextView.path : ""
  const inspectorView = contextView?.kind === "file" ? undefined : contextView
  const promptHistory = useMemo(() => getPromptHistory(messages), [messages])
  const { summary: sessionUsage, refresh: refreshSessionUsage } =
    useSessionUsage(activeSessionId, contextUsage)
  const conversationUsage = useMemo<ConversationUsageStats>(() => {
    const fallback = summarizeConversationUsage(messages)
    const sessionCost = sessionUsage?.cost_usd
    return {
      inputTokens: sessionUsage?.input_tokens ?? fallback.inputTokens,
      outputTokens: sessionUsage?.output_tokens ?? fallback.outputTokens,
      costUsd:
        sessionCost !== undefined && sessionCost > 0
          ? sessionCost
          : fallback.costUsd,
      cacheHitPercent: lastReplyCacheHitRate(messages),
    }
  }, [messages, sessionUsage])

  // isTyping only tracks the "waiting for the model" phase, while the activity
  // stream keeps reporting the session as running until the turn is complete.
  const isAgentRunning = isTyping || Boolean(sessionRunning[activeSessionId])

  const activeSplitGroup = splitGroups.find((group) =>
    group.includes(activeSessionId),
  )
  const getActiveScroller = useCallback(() => scrollRef.current, [])

  useLayoutEffect(() => {
    const workspace = workspaceRef.current
    const scroller = getActiveScroller()
    if (!workspace || !scroller) return

    // Classic scrollbars use two real gutters. Overlay scrollbars take no
    // width. Measure the scroller's own gutter to line up the composer.
    const syncGutter = () => {
      const inlineGutter =
        Math.max(0, scroller.offsetWidth - scroller.clientWidth) / 2
      workspace.style.setProperty(
        "--pc-chat-shared-gutter",
        `${inlineGutter}px`,
      )
    }
    syncGutter()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(syncGutter)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [activeSessionId, getActiveScroller])

  const slashCommands = useSlashCommands()
  const { state: gwState } = useGateway()
  const isGatewayRunning = gwState === "running"

  const {
    defaultModelName,
    modelLoadState,
    hasAvailableModels,
    apiKeyModels,
    oauthModels,
    localModels,
    settingDefault,
    handleSetDefault,
  } = useChatModels({ isConnected: isGatewayRunning })
  const hasDefaultModel = Boolean(defaultModelName)
  const inputDisabledReason = resolveChatInputDisabledReason({
    hasDefaultModel,
    modelLoadState,
    connectionState,
    gatewayState: gwState,
  })
  const canInput = inputDisabledReason === null

  useEffect(() => {
    if (!composerInsertion) return
    setInput(composerInsertion.text)
    setComposerFocusSignal((signal) => signal + 1)
    setComposerInsertion(null)
  }, [
    composerInsertion,
    setComposerInsertion,
    setComposerFocusSignal,
    setInput,
  ])

  // Follow-ups composed while the agent was running are sent as a regular
  // next turn once the current one finishes, unless the user steered them.
  useEffect(() => {
    if (
      isAgentRunning ||
      !canInput ||
      getChatState().activeSessionId !== activeSessionId
    )
      return
    const next = nextPendingFollowUp(pendingFollowUps, activeSessionId)
    if (!next) return
    if (
      !sendMessage({ content: next.content, attachments: next.attachments })
    ) {
      return
    }
    setPendingFollowUps((current) => removePendingFollowUp(current, next.id))
  }, [
    activeSessionId,
    canInput,
    isAgentRunning,
    pendingFollowUps,
    sendMessage,
    setPendingFollowUps,
  ])

  const handleOpenFile = async (path: string, sessionId = activeSessionId) => {
    const focused = document.activeElement
    if (sessionId !== activeSessionId) await switchSession(sessionId)
    fileReturnFocusRef.current = focused instanceof HTMLElement ? focused : null
    setContextViews((views) => ({
      ...views,
      [sessionId]: { kind: "file", path },
    }))
    setContextVisibility("open", sessionId)
    focusContextBackForKeyboard(focused)
  }

  const handleCloseFile = () => {
    setContextViews((views) => ({ ...views, [activeSessionId]: undefined }))
    requestAnimationFrame(() => {
      const origin = fileReturnFocusRef.current
      if (origin?.isConnected) {
        origin.focus()
      } else {
        workspaceRef.current
          ?.querySelector<HTMLButtonElement>(
            `[data-chat-context-file="${CSS.escape(filePreviewPath)}"]`,
          )
          ?.focus()
        const active = document.activeElement
        if (
          !(active instanceof HTMLElement) ||
          !workspaceRef.current?.contains(active)
        ) {
          closeContextRef.current?.focus()
        }
      }
    })
  }

  function focusContextBackForKeyboard(origin: Element | null) {
    if (!origin?.matches(":focus-visible")) return
    requestAnimationFrame(() =>
      workspaceRef.current
        ?.querySelector<HTMLButtonElement>("[data-chat-overview-back]")
        ?.focus(),
    )
  }

  const openInspector = (view: InspectorView) => {
    const focused = document.activeElement
    inspectorReturnFocusRef.current =
      focused instanceof HTMLElement ? focused : null
    setContextViews((views) => ({ ...views, [activeSessionId]: view }))
    setContextVisibility("open")
    focusContextBackForKeyboard(focused)
  }

  const closeInspector = () => {
    setContextViews((views) => ({ ...views, [activeSessionId]: undefined }))
    requestAnimationFrame(() => {
      const origin = inspectorReturnFocusRef.current
      if (origin?.isConnected) origin.focus()
      else closeContextRef.current?.focus()
    })
  }

  const handleResizeFilePreview = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const drag = fileResizeRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const deltaPercent = (100 * (drag.x - event.clientX)) / drag.width
    setFilePreviewPercent(
      Math.max(
        MIN_FILE_PREVIEW_PERCENT,
        Math.min(MAX_FILE_PREVIEW_PERCENT, drag.percent + deltaPercent),
      ),
    )
  }

  const handleJumpToActivity = (messageId: string, toolIndex?: number) => {
    setIsAtBottom(false)
    const scroller = getActiveScroller()
    const messageSelector = `[data-chat-message-id="${CSS.escape(messageId)}"]`
    // Collapsible mounts its content only after its trigger updates.
    // The owning group has a separate stable index so a closed group can open first.
    const activityGroup = Array.from(
      scroller?.querySelectorAll<HTMLElement>("[data-chat-activity-ids]") ?? [],
    ).find((group) =>
      group.dataset.chatActivityIds
        ?.split(" ")
        .includes(encodeURIComponent(messageId)),
    )
    const groupTrigger = activityGroup?.querySelector<HTMLButtonElement>(
      "[data-chat-activity-group]",
    )
    if (groupTrigger?.getAttribute("aria-expanded") === "false")
      groupTrigger.click()

    requestAnimationFrame(() => {
      const message = scroller?.querySelector<HTMLElement>(messageSelector)
      const trigger = message?.querySelector<HTMLButtonElement>(
        toolIndex === undefined
          ? "[data-chat-reasoning]"
          : `[data-chat-tool-index="${toolIndex}"]`,
      )
      if (trigger?.getAttribute("aria-expanded") === "false") trigger.click()
      const target = trigger ?? message
      target?.scrollIntoView({ block: "center" })
      target?.focus()
    })
  }

  useEffect(() => {
    if (!hasHydratedActiveSession) return
    let cancelled = false
    void getSessionHistory(activeSessionId)
      .then((detail) => {
        if (!cancelled) {
          setSessionHistoryError(undefined)
          setSessionDetail(detail)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSessionHistoryError(activeSessionId)
        }
      })
    return () => {
      cancelled = true
    }
  }, [activeSessionId, hasHydratedActiveSession, isAgentRunning])

  useEffect(() => {
    const index = pendingReturnIndexRef.current
    if (index === null) return
    if (index < historyStart && hasMoreHistory) {
      void loadOlderHistory(activeSessionId)
      return
    }
    pendingReturnIndexRef.current = null
    requestAnimationFrame(() => {
      getActiveScroller()
        ?.querySelector(`[data-chat-index="${index}"]`)
        ?.scrollIntoView({ block: "center" })
    })
  }, [
    activeSessionId,
    hasMoreHistory,
    historyStart,
    loadOlderHistory,
    messages,
    getActiveScroller,
  ])

  useEffect(() => {
    if (!pendingScrollTarget) return
    if (pendingScrollTarget.sessionId !== activeSessionId) return

    const index = pendingScrollTarget.messageIndex
    if (index < historyStart && hasMoreHistory) {
      void loadOlderHistory(activeSessionId)
      return
    }

    setPendingScrollTarget(null)
    setIsAtBottom(false)
    requestAnimationFrame(() => {
      getActiveScroller()
        ?.querySelector(`[data-chat-index="${index}"]`)
        ?.scrollIntoView({ block: "center" })
    })
  }, [
    pendingScrollTarget,
    activeSessionId,
    hasMoreHistory,
    historyStart,
    messages,
    loadOlderHistory,
    getActiveScroller,
    setPendingScrollTarget,
  ])

  const handleFork = async (sessionId: string, messageIndex: number) => {
    try {
      const fork = await forkSession(sessionId, messageIndex)
      await switchSession(fork.id)
    } catch (error) {
      console.error("Failed to fork conversation:", error)
      toast.error(t("chat.forkFailed"))
    }
  }

  // Approval replies are handled by the agent loop before steering, so they
  // must bypass the composer's follow-up queue while the turn is blocked.
  const respondToExecApproval = (action: "approve" | "deny", token: string) =>
    sendMessage({ content: `${action} ${token}`, attachments: [] })

  const renderMessages = (
    renderedMessages: ChatMessage[],
    sessionId: string,
    start: number,
    isTyping: boolean,
    isCompacting: boolean,
    completedCompactions: readonly CompactionMarker[],
    typingStartedAt?: number,
  ) => {
    const filePathAliasesByMessage = new Map<string, Record<string, string>>()
    const filePathAliases: Record<string, string> = {}
    renderedMessages.forEach((message) => {
      if (message.role === "assistant") {
        message.toolCalls?.forEach((toolCall) => {
          const path = toolArgumentPath(toolCall)
          const filename = path?.split(/[\\/]/).at(-1)
          if (path && filename) filePathAliases[filename] = path
        })
        filePathAliasesByMessage.set(message.id, { ...filePathAliases })
      }
    })

    const visibleMessages = renderedMessages.map((message, offset) => ({
      message,
      offset,
    }))
    const lastUserIndex = visibleMessages.reduce(
      (lastIndex, { message }, index) =>
        message.role === "user" && message.control !== "approval_reply"
          ? index
          : lastIndex,
      -1,
    )
    const turnKey =
      visibleMessages[lastUserIndex]?.message.id ?? `session-${sessionId}`
    const renderItems: Array<ChatRenderItem | { type: "compaction" }> =
      buildChatRenderItems(visibleMessages)

    let statusActivityIndex = renderItems.reduce(
      (lastIndex, item, index) =>
        item.type === "activity" && item.startIndex > lastUserIndex
          ? index
          : lastIndex,
      -1,
    )
    // While compacting, the divider below conveys progress on its own. Avoid
    // also mounting an empty "Working for…" row so the transcript matches the
    // single centered compaction indicator.
    if (
      statusActivityIndex < 0 &&
      (lastUserIndex >= 0 || isTyping) &&
      !isCompacting
    ) {
      renderItems.push({
        type: "activity",
        items: [],
        label: "",
        startIndex: visibleMessages.length,
      })
      statusActivityIndex = renderItems.length - 1
    }
    if (isCompacting) {
      renderItems.push({ type: "compaction" })
    }

    const renderMessage = (
      { message: msg, offset: messageOffset }: (typeof visibleMessages)[number],
      activityChild = false,
    ) => {
      const storedIndex = msg.id.match(/^hist-(\d+)$/)
      const messageIndex = storedIndex
        ? Number(storedIndex[1])
        : start + messageOffset
      const canFork =
        msg.role === "assistant" && (!msg.kind || msg.kind === "normal")
      const approval = msg.kind === "approval" ? msg.approval : undefined

      return (
        <div
          key={`${sessionId}-${msg.id}`}
          data-chat-index={messageIndex}
          data-chat-message-id={msg.id}
          data-chat-role={msg.role}
          data-chat-kind={msg.kind ?? "normal"}
          data-chat-preview={msg.content
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80)}
          tabIndex={-1}
          className={`group pc-chat-message flex w-full flex-col ${activityChild ? "gap-0" : "gap-1"}`}
        >
          {msg.role === "assistant" ? (
            approval ? (
              <ApprovalMessage
                approval={approval}
                onApprove={() =>
                  respondToExecApproval("approve", approval.token)
                }
                onDeny={() => respondToExecApproval("deny", approval.token)}
              />
            ) : (
              <>
                <AssistantMessage
                  content={msg.content}
                  attachments={msg.attachments}
                  kind={msg.kind}
                  modelName={msg.modelName}
                  isDefaultModel={
                    Boolean(msg.modelName) && msg.modelName === defaultModelName
                  }
                  onOpenFile={(path) => {
                    void handleOpenFile(path, sessionId)
                  }}
                  filePathAliases={filePathAliasesByMessage.get(msg.id)}
                  onFork={
                    canFork
                      ? () => void handleFork(sessionId, messageIndex)
                      : undefined
                  }
                  toolCalls={msg.toolCalls}
                  failover={msg.failover}
                  timestamp={msg.timestamp}
                  usage={msg.usage}
                />
              </>
            )
          ) : (
            <UserMessage
              content={msg.content}
              attachments={msg.attachments}
              timestamp={msg.timestamp}
            />
          )}
        </div>
      )
    }

    const markersByAnchor = new Map<string, CompactionMarker[]>()
    const markersAtTop: CompactionMarker[] = []
    for (const marker of completedCompactions) {
      if (marker.afterMessageId) {
        const anchored = markersByAnchor.get(marker.afterMessageId) ?? []
        anchored.push(marker)
        markersByAnchor.set(marker.afterMessageId, anchored)
      } else {
        markersAtTop.push(marker)
      }
    }

    const renderedNodes: React.ReactNode[] = markersAtTop.map((marker) => (
      <CompactionIndicator key={marker.id} phase="completed" />
    ))
    const pushMarkersAfterMessages = (messageIds: string[]) => {
      for (const messageId of messageIds) {
        const anchored = markersByAnchor.get(messageId)
        if (!anchored) continue
        for (const marker of anchored) {
          renderedNodes.push(
            <CompactionIndicator key={marker.id} phase="completed" />,
          )
        }
      }
    }

    renderItems.forEach((item, index) => {
      if (item.type === "message") {
        renderedNodes.push(renderMessage(item.item))
        pushMarkersAfterMessages([item.item.message.id])
        return
      }
      if (item.type === "compaction") {
        renderedNodes.push(
          <CompactionIndicator
            key={`compaction-${sessionId}`}
            phase="running"
          />,
        )
        return
      }

      const isStatusGroup = index === statusActivityIndex
      const firstMessageId = item.items[0]?.message.id ?? turnKey
      const workedDurationMs = isStatusGroup
        ? lastTurnWorkedMs(renderedMessages)
        : undefined
      const reasoningCount = item.items.filter(
        ({ message }) => message.kind === "thought",
      ).length
      const toolCount = item.items.reduce(
        (total, { message }) =>
          total +
          (message.kind === "tool_calls"
            ? (message.toolCalls?.length ?? 0)
            : 0),
        0,
      )
      const kinds = new Set(item.items.map(({ message }) => message.kind))
      const hasModelFailover = kinds.has("model_failover")
      const activityLabel = [
        kinds.has("thought") ? t("chat.reasoningLabel") : "",
        kinds.has("tool_calls") || kinds.has("tool_feedback")
          ? t("chat.toolCallsLabel")
          : "",
        hasModelFailover ? t("chat.modelFailoverLabel") : "",
      ]
        .filter(Boolean)
        .join(" · ")
      renderedNodes.push(
        <AssistantActivityGroup
          key={`${sessionId}-activity-${isStatusGroup ? turnKey : firstMessageId}`}
          label={activityLabel}
          hasModelFailover={hasModelFailover}
          messageIds={item.items.map(({ message }) => message.id)}
          isActive={isStatusGroup && isTyping}
          status={
            isStatusGroup && !isCompacting ? (
              <TypingIndicator
                key={sessionId}
                isTyping={isTyping}
                fallbackLabel={activityLabel}
                reasoningCount={reasoningCount}
                toolCount={toolCount}
                startedAt={typingStartedAt}
                workedDurationMs={workedDurationMs}
              />
            ) : undefined
          }
        >
          {item.items.map((activityItem) => renderMessage(activityItem, true))}
        </AssistantActivityGroup>,
      )
      pushMarkersAfterMessages(item.items.map(({ message }) => message.id))
    })

    return renderedNodes
  }

  const syncScrollState = (element: HTMLDivElement) => {
    const { clientHeight, scrollHeight, scrollTop } = element
    setIsAtBottom(scrollHeight - scrollTop <= clientHeight + 10)
  }

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const element = e.currentTarget
    if (element.dataset.sessionScroll !== activeSessionId) return
    syncScrollState(element)
    if (element.scrollTop > 16 || !hasMoreHistory) {
      return
    }

    const previousHeight = element.scrollHeight
    void loadOlderHistory(activeSessionId).then((loaded) => {
      if (!loaded) return
      requestAnimationFrame(() => {
        if (getActiveScroller() !== element) return
        element.scrollTop += element.scrollHeight - previousHeight
        syncScrollState(element)
      })
    })
  }

  useEffect(() => {
    const activeScroller = getActiveScroller()
    if (activeScroller) {
      if (isAtBottom) {
        activeScroller.scrollTop = activeScroller.scrollHeight
      }
      syncScrollState(activeScroller)
    }
  }, [
    messages,
    isTyping,
    isCompacting,
    compactionMarkers,
    isAtBottom,
    getActiveScroller,
  ])

  const handleSend = () => {
    if ((!input.trim() && attachments.length === 0) || !canInput) return

    const content = input
    const nextAttachments = attachments
    const shouldQueue =
      !isExecApprovalReply(content) &&
      (isAgentRunning ||
        Boolean(nextPendingFollowUp(pendingFollowUps, activeSessionId)))

    if (shouldQueue) {
      setPendingFollowUps((current) =>
        enqueuePendingFollowUp(current, {
          id: createPendingFollowUpId(),
          sessionId: activeSessionId,
          content,
          attachments: nextAttachments,
        }),
      )
      resetDraft()
      return
    }

    if (sendMessage({ content, attachments: nextAttachments })) {
      resetDraft()
    }
  }

  const handleStop = () => {
    if (!isAgentRunning || !canInput) return
    sendMessage({ content: "/stop", attachments: [] })
  }

  const handleSteerFollowUp = (id: string) => {
    if (!canInput) return
    const followUp = pendingFollowUps.find((item) => item.id === id)
    if (!followUp || followUp.sessionId !== activeSessionId) return
    if (
      sendMessage({
        content: followUp.content,
        attachments: followUp.attachments,
      })
    ) {
      setPendingFollowUps((current) => removePendingFollowUp(current, id))
    }
  }

  const handleRemoveFollowUp = (id: string) => {
    setPendingFollowUps((current) => removePendingFollowUp(current, id))
  }

  const handleSendAudio = (attachment: ChatAttachment) => {
    if (getChatState().activeSessionId !== activeSessionId) return true
    if (!canInput) {
      // Keep the recording attached so the user can retry instead of losing it.
      setAttachments((current) => [...current, attachment])
      return false
    }

    const draft = getConversationDraft(activeSessionId)
    const content = draft.input
    const nextAttachments = [...draft.attachments, attachment]
    const shouldQueue =
      isAgentRunning ||
      Boolean(nextPendingFollowUp(pendingFollowUps, activeSessionId))

    if (shouldQueue) {
      setPendingFollowUps((current) =>
        enqueuePendingFollowUp(current, {
          id: createPendingFollowUpId(),
          sessionId: activeSessionId,
          content,
          attachments: nextAttachments,
        }),
      )
      resetDraft()
      return true
    }

    if (sendMessage({ content, attachments: nextAttachments })) {
      resetDraft()
      return true
    }
    // Keep the recording attached so the user can retry instead of losing it.
    setAttachments((current) => [...current, attachment])
    return false
  }

  const handleAddFiles = async () => {
    if (!canInput || pickingAttachments.current) return
    const app = desktop()
    if (!app) {
      fileInputRef.current?.click()
      return
    }

    pickingAttachments.current = true
    try {
      await appendFiles((signal) =>
        app.pickFiles(
          {
            accept: CHAT_ATTACHMENT_ACCEPT,
            multiple: true,
            purpose: "chat",
            title: t("chat.attachFiles"),
          },
          signal,
        ),
      )
    } finally {
      pickingAttachments.current = false
    }
  }

  const handleRemoveAttachment = (index: number) => {
    setAttachments((prev) => prev.filter((_, itemIndex) => itemIndex !== index))
  }

  const appendFiles = async (
    source:
      readonly File[] | ((signal: AbortSignal) => Promise<readonly File[]>),
  ) => {
    if (!canInput) return

    const operation = trackAttachmentRead(activeSessionId)
    try {
      const files =
        typeof source === "function" ? await source(operation.signal) : source
      if (operation.signal.aborted || files.length === 0) return
      const nextAttachments = await buildChatAttachments(files, t)
      if (!operation.signal.aborted && nextAttachments.length > 0) {
        setAttachments((prev) => [...prev, ...nextAttachments])
      }
    } catch {
      if (!operation.signal.aborted) {
        toast.error(t("desktopActions.pickFilesFailed"))
      }
    } finally {
      operation.finish()
    }
  }

  const handleFileSelection = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ""

    if (files.length === 0) {
      return
    }

    await appendFiles(files)
  }

  const resetDragState = () => {
    dragDepthRef.current = 0
    setIsDragActive(false)
  }

  const handleComposerPaste = async (
    event: ClipboardEvent<HTMLTextAreaElement>,
  ) => {
    const files = getTransferredFiles(event.clipboardData)
    if (files.length === 0) {
      return
    }

    await appendFiles(files)
  }

  const handleComposerDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFileTransfer(event.dataTransfer)) {
      return
    }

    event.preventDefault()
    if (!canInput) {
      return
    }
    dragDepthRef.current += 1
    setIsDragActive(true)
  }

  const handleComposerDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFileTransfer(event.dataTransfer)) {
      return
    }

    event.preventDefault()
    if (!canInput) {
      resetDragState()
      return
    }
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragActive(false)
    }
  }

  const handleComposerDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFileTransfer(event.dataTransfer)) {
      return
    }

    event.preventDefault()
    event.dataTransfer.dropEffect = canInput ? "copy" : "none"
  }

  const handleComposerDrop = async (event: DragEvent<HTMLDivElement>) => {
    if (!hasFileTransfer(event.dataTransfer)) {
      return
    }

    event.preventDefault()
    const files = getTransferredFiles(event.dataTransfer)
    resetDragState()

    if (!canInput || files.length === 0) {
      return
    }

    await appendFiles(files)
  }

  const canSubmit =
    canInput && (Boolean(input.trim()) || attachments.length > 0)
  const activePendingFollowUps = pendingFollowUpsForSession(
    pendingFollowUps,
    activeSessionId,
  )

  const activeEmptyState =
    modelLoadState === "loading" ||
    (!hasDefaultModel && modelLoadState === "error") ? null : (
      <ChatEmptyState
        hasAvailableModels={hasAvailableModels}
        defaultModelName={defaultModelName}
        isConnected={isGatewayRunning}
      />
    )

  const title =
    detail?.title?.trim() ||
    sessionTitles[activeSessionId]?.trim() ||
    messages
      .find(
        (message) =>
          message.role === "user" &&
          message.control !== "approval_reply" &&
          message.content.trim(),
      )
      ?.content.trim()
      .replace(/\s+/g, " ")
      .slice(0, 70) ||
    t("chat.newChat")
  const statusKey =
    gwState === "error" || connectionState === "error"
      ? "error"
      : gwState === "starting" ||
          gwState === "restarting" ||
          gwState === "unknown" ||
          connectionState === "connecting"
        ? "connecting"
        : gwState !== "running" || connectionState !== "connected"
          ? "offline"
          : isAgentRunning || isCompacting
            ? "working"
            : hasDefaultModel
              ? "ready"
              : modelLoadState === "loading"
                ? "modelLoading"
                : modelLoadState === "error"
                  ? "modelLoadError"
                  : "modelNeeded"
  const status = t(`chat.workspace.status.${statusKey}`)
  const relatedSessionIds = new Set([
    ...(activeSplitGroup ?? []),
    ...(forkedFrom ? [forkedFrom] : []),
  ])
  relatedSessionIds.delete(activeSessionId)
  const relatedSessions = [...relatedSessionIds].map((id, index) => ({
    id,
    title:
      sessionTitles[id]?.trim() ||
      (id === forkedFrom
        ? t("sessionInspector.parent")
        : t("chat.splitConversation", { number: index + 1 })),
  }))

  return (
    <div className="pc-chat-workspace chat-font">
      <div
        ref={workspaceRef}
        className="pc-chat-workspace__grid"
        data-context={contextVisibility}
        data-file-preview={filePreviewPath ? "" : undefined}
        style={
          filePreviewPath
            ? ({
                "--pc-context-width": `${filePreviewPercent}%`,
              } as React.CSSProperties)
            : undefined
        }
      >
        <section className="pc-chat-workspace__main" aria-labelledby={titleId}>
          <header className="pc-chat-workspace__head">
            <div className="pc-chat-workspace__title">
              <h1 id={titleId} title={title}>
                {title}
              </h1>
              <span
                className="pc-chat-workspace__status"
                data-status={statusKey}
                role="status"
              >
                {status}
              </span>
            </div>
            <div className="pc-chat-workspace__actions">
              <ChatTitleActions
                key={activeSessionId}
                id={activeSessionId}
                title={title}
                presentation={detail ?? {}}
                persisted={Boolean(detail)}
                canCopy={Boolean(detail?.total)}
                working={isAgentRunning || isCompacting}
                canFork={Boolean(detail?.can_fork)}
                onUpdated={(value) =>
                  setSessionDetail((current) =>
                    current?.id === activeSessionId
                      ? { ...current, ...value }
                      : current,
                  )
                }
                onOpenRight={async () => {
                  const next = await newChat(true)
                  if (next && getChatState().activeSessionId === next) {
                    openCompanion(next, { id: activeSessionId, title })
                    requestAnimationFrame(() =>
                      closeContextRef.current?.focus(),
                    )
                  }
                }}
                onNew={() => newChat(true)}
                onSwitch={switchSession}
              />
              <Button
                ref={openContextRef}
                type="button"
                variant="ghost"
                size="icon"
                className="pc-chat-workspace__show-context h-8 w-8 rounded-md"
                aria-label={t("chat.workspace.openOverview")}
                title={t("chat.workspace.openOverview")}
                aria-controls={contextId}
                aria-expanded={false}
                onClick={(event) => {
                  setContextVisibility("open")
                  if (event.detail === 0)
                    requestAnimationFrame(() =>
                      closeContextRef.current?.focus(),
                    )
                }}
              >
                <WorkbenchIcon name="list" />
              </Button>
            </div>
          </header>

          {forkedFrom && (
            <div className="border-border flex items-center justify-between gap-3 border-b px-4 py-2 text-sm">
              <span className="text-muted-foreground flex items-center gap-2">
                <IconGitFork className="size-4" />
                {t("chat.forkedConversation")}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="gap-2"
                onClick={() => {
                  pendingReturnIndexRef.current = forkIndex
                  setIsAtBottom(false)
                  void switchSession(forkedFrom)
                }}
              >
                <IconArrowBackUp className="size-4" />
                {t("chat.backToOriginal")}
              </Button>
            </div>
          )}

          <div className="relative flex min-h-0 flex-1">
            <div
              ref={scrollRef}
              data-session-scroll={activeSessionId}
              onScroll={handleScroll}
              className="pc-chat-workspace__scroll chat-scroll-fade"
            >
              <div className="pc-chat-workspace__transcript">
                {!hasHydratedActiveSession ? (
                  <p role="status" className="pc-chat-context__notice">
                    {t("chat.workspace.loading")}
                  </p>
                ) : messages.length === 0 &&
                  !isTyping &&
                  !isCompacting &&
                  compactionMarkers.length === 0 ? (
                  sessionHistoryError === activeSessionId &&
                  sessionTitles[activeSessionId] ? (
                    <p role="alert" className="pc-chat-context__notice">
                      {t("chat.historyLoadFailed")}
                    </p>
                  ) : (
                    activeEmptyState
                  )
                ) : null}
                {renderMessages(
                  messages,
                  activeSessionId,
                  historyStart,
                  isTyping,
                  isCompacting,
                  compactionMarkers.map((marker) => ({ ...marker })),
                  sessionStartedAt[activeSessionId],
                )}
              </div>
            </div>
            <ConversationNavigator
              scrollRef={scrollRef}
              label={t("chat.scrollNavigator", {
                defaultValue: "Navigate conversation",
              })}
              messageLabel={(role, index, preview) =>
                t(
                  role === "user"
                    ? "chat.jumpToUserMessage"
                    : "chat.jumpToAssistantMessage",
                  { index: index + 1, preview },
                )
              }
            />
            <ScrollToBottomButton
              scrollRef={scrollRef}
              label={t("chat.scrollToBottom", {
                defaultValue: "Scroll to bottom",
              })}
            />
          </div>

          <input
            key={`attachments-${activeSessionId}`}
            ref={fileInputRef}
            type="file"
            accept={CHAT_ATTACHMENT_ACCEPT}
            multiple
            className="hidden"
            onChange={handleFileSelection}
          />

          <ChatComposer
            key={`composer-${activeSessionId}`}
            input={input}
            attachments={attachments}
            onInputChange={setInput}
            onAddFiles={handleAddFiles}
            onPaste={handleComposerPaste}
            onDragEnter={handleComposerDragEnter}
            onDragLeave={handleComposerDragLeave}
            onDragOver={handleComposerDragOver}
            onDrop={handleComposerDrop}
            onRemoveAttachment={handleRemoveAttachment}
            onSend={handleSend}
            onStop={handleStop}
            onSendAudio={handleSendAudio}
            onBeginAudioAttachment={() => trackAttachmentRead(activeSessionId)}
            pendingFollowUps={activePendingFollowUps}
            onSteerFollowUp={handleSteerFollowUp}
            onRemoveFollowUp={handleRemoveFollowUp}
            modelSelector={
              hasAvailableModels ? (
                <ModelSelector
                  defaultModelName={defaultModelName}
                  apiKeyModels={apiKeyModels}
                  oauthModels={oauthModels}
                  localModels={localModels}
                  disabled={settingDefault}
                  onValueChange={handleSetDefault}
                />
              ) : null
            }
            onContextDetail={() => {
              if (sendMessage({ content: "/context", attachments: [] })) {
                setInput("")
              }
            }}
            onContextOpen={refreshSessionUsage}
            inputDisabledReason={inputDisabledReason}
            canSend={canSubmit}
            isTyping={isAgentRunning}
            isDragActive={isDragActive}
            contextUsage={contextUsage}
            conversationUsage={conversationUsage}
            slashCommands={slashCommands}
            promptHistory={promptHistory}
            focusSignal={composerFocusSignal}
            onFocusHandled={handleComposerFocusHandled}
          />
        </section>

        <aside
          id={contextId}
          hidden={contextVisibility === "closed"}
          className="pc-chat-context"
          aria-label={t("chat.workspace.overview")}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return
            event.preventDefault()
            if (filePreviewPath) {
              handleCloseFile()
            } else if (inspectorView) {
              closeInspector()
            } else {
              setContextVisibility("closed")
              requestAnimationFrame(() => openContextRef.current?.focus())
            }
          }}
        >
          {filePreviewPath && (
            <div
              role="separator"
              aria-label={t("chat.resizeFilePreview", {
                defaultValue: "Resize file preview",
              })}
              aria-orientation="vertical"
              aria-valuemin={MIN_FILE_PREVIEW_PERCENT}
              aria-valuemax={MAX_FILE_PREVIEW_PERCENT}
              aria-valuenow={Math.round(filePreviewPercent)}
              tabIndex={0}
              className="pc-chat-context__resize"
              onPointerDown={(event) => {
                if (event.button !== 0) return
                const width =
                  workspaceRef.current?.getBoundingClientRect().width
                if (!width) return
                event.preventDefault()
                event.currentTarget.setPointerCapture(event.pointerId)
                fileResizeRef.current = {
                  pointerId: event.pointerId,
                  x: event.clientX,
                  width,
                  percent: filePreviewPercent,
                }
              }}
              onPointerMove={handleResizeFilePreview}
              onPointerUp={(event) => {
                fileResizeRef.current = null
                if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                  event.currentTarget.releasePointerCapture(event.pointerId)
                }
              }}
              onPointerCancel={() => {
                fileResizeRef.current = null
              }}
              onLostPointerCapture={() => {
                fileResizeRef.current = null
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft") {
                  setFilePreviewPercent((percent) =>
                    Math.min(percent + 3, MAX_FILE_PREVIEW_PERCENT),
                  )
                } else if (event.key === "ArrowRight") {
                  setFilePreviewPercent((percent) =>
                    Math.max(percent - 3, MIN_FILE_PREVIEW_PERCENT),
                  )
                } else if (event.key === "Home") {
                  setFilePreviewPercent(MIN_FILE_PREVIEW_PERCENT)
                } else if (event.key === "End") {
                  setFilePreviewPercent(MAX_FILE_PREVIEW_PERCENT)
                } else {
                  return
                }
                event.preventDefault()
              }}
            >
              <span />
            </div>
          )}
          <header className="pc-chat-context__head">
            {filePreviewPath || inspectorView ? (
              <button
                type="button"
                className="pc-chat-context__back"
                data-chat-overview-back
                onClick={filePreviewPath ? handleCloseFile : closeInspector}
              >
                <WorkbenchIcon name="list" />
                <span>{t("chat.workspace.overview")}</span>
              </button>
            ) : (
              <h2>
                <WorkbenchIcon name="list" />
                {t("chat.workspace.overview")}
              </h2>
            )}
            <div className="pc-chat-workspace__actions">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-md"
                aria-label={t("chatActions.newCompanion")}
                title={t("chatActions.newCompanion")}
                onClick={() => {
                  const id = generateSessionId()
                  initializeSplitSessionState(id, {
                    messages: [],
                    start: 0,
                    hasMore: false,
                  })
                  openCompanion(activeSessionId, {
                    id,
                    title: t("chat.newChat"),
                  })
                  requestAnimationFrame(() => closeContextRef.current?.focus())
                }}
              >
                <IconPlus aria-hidden="true" className="size-4" />
              </Button>
              <Button
                ref={closeContextRef}
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-md"
                aria-label={t("chat.workspace.closeOverview")}
                title={t("chat.workspace.closeOverview")}
                aria-controls={contextId}
                aria-expanded
                onClick={() => {
                  setContextVisibility("closed")
                  requestAnimationFrame(() => openContextRef.current?.focus())
                }}
              >
                <WorkbenchIcon name="menu-fold" />
              </Button>
            </div>
          </header>
          {filePreviewPath && (
            <FilePreviewPanel
              activePath={filePreviewPath}
              onClose={handleCloseFile}
            />
          )}
          {inspectorView && !filePreviewPath && (
            <SessionInspector
              view={inspectorView}
              messages={messages}
              onOpenMain={(id) => {
                setIsAtBottom(true)
                void switchSession(id)
              }}
              onJumpToActivity={handleJumpToActivity}
            />
          )}
          <div
            className="pc-inspector__overview"
            hidden={Boolean(filePreviewPath || inspectorView)}
          >
            <SessionOverview
              key={activeSessionId}
              messages={messages}
              relatedSessions={relatedSessions}
              status={status}
              loading={!hasHydratedActiveSession}
              onOpenFile={(path) => {
                void handleOpenFile(path)
              }}
              onOpenConversation={(id) => {
                const related = relatedSessions.find(
                  (session) => session.id === id,
                )
                if (related)
                  openInspector({
                    ...related,
                    kind: "conversation",
                    grouped: activeSplitGroup?.includes(id) === true,
                  })
              }}
              onOpenAgent={() => openInspector({ kind: "agent" })}
              onOpenWeb={(snapshot) => openInspector({ kind: "web", snapshot })}
              onJumpToActivity={handleJumpToActivity}
            />
          </div>
        </aside>
      </div>
    </div>
  )
}
