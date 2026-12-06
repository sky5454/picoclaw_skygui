import {
  IconActivity,
  IconAlertTriangle,
  IconArrowBackUp,
  IconChevronDown,
  IconGitFork,
  IconLayoutColumns,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconLayoutRows,
  IconLayoutSidebarRight,
  IconPlus,
  IconX,
} from "@tabler/icons-react"
import type { TFunction } from "i18next"
import { useAtom, useAtomValue } from "jotai"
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

import { forkSession, getSessionHistory } from "@/api/sessions"
import { ApprovalMessage } from "@/components/chat/approval-message"
import { AssistantMessage } from "@/components/chat/assistant-message"
import {
  ChatComposer,
  type ChatInputDisabledReason,
} from "@/components/chat/chat-composer"
import { ChatEmptyState } from "@/components/chat/chat-empty-state"
import { CompactionIndicator } from "@/components/chat/compaction-indicator"
import { ConversationNavigator } from "@/components/chat/conversation-navigator"
import { FilePreviewPanel } from "@/components/chat/file-preview-panel"
import { ModelSelector } from "@/components/chat/model-selector"
import { ScrollToBottomButton } from "@/components/chat/scroll-to-bottom-button"
import { SessionOverview } from "@/components/chat/session-overview"
import { SessionInspector } from "@/components/chat/session-inspector"
import { type InspectorView, contextViewsAtom, openContextSessionsAtom } from "@/components/chat/session-inspector-state"
import { toolArgumentPath } from "@/components/chat/session-overview-data"
import { TypingIndicator } from "@/components/chat/typing-indicator"
import { UserMessage } from "@/components/chat/user-message"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import { loadSessionMessages } from "@/features/chat/history"
import {
  CHAT_ATTACHMENT_ACCEPT,
  buildChatAttachments,
  getTransferredFiles,
  hasFileTransfer,
} from "@/features/chat/image-input"
import { getPromptHistory } from "@/features/chat/prompt-history"
import {
  mergeSplitConversations,
  removeSplitConversation,
} from "@/features/chat/split-groups"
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
  SplitLayout,
  SplitLayoutSizes,
  SplitSessionState,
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
  splitLayoutSizesAtom,
  splitLayoutsAtom,
  splitSessionStatesAtom,
} from "@/store/chat"
import type { GatewayState } from "@/store/gateway"

import "./chat-workspace.css"

const SPLIT_LAYOUTS: Array<{
  value: SplitLayout
  label: string
  icon: typeof IconLayoutColumns
}> = [
  { value: "columns", label: "Columns", icon: IconLayoutColumns },
  { value: "rows", label: "Rows", icon: IconLayoutRows },
  { value: "grid", label: "Grid", icon: IconLayoutGrid },
  { value: "bsp", label: "BSP", icon: IconLayoutDashboard },
  {
    value: "main-stack",
    label: "Main and stack",
    icon: IconLayoutSidebarRight,
  },
]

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

function splitGroupKey(sessions: string[]) {
  return [...sessions].sort().join("\u0000")
}

type SplitAxis = "columns" | "rows"

interface SplitDivider {
  axis: SplitAxis
  index: number
  style: React.CSSProperties
}

function getDefaultSplitSizes(
  layout: SplitLayout,
  count: number,
): SplitLayoutSizes {
  if (layout === "rows") {
    return {
      columns: [1],
      rows: Array.from({ length: count }, () => 1 / count),
    }
  }

  if (layout === "grid") {
    const columns = Math.ceil(Math.sqrt(count))
    const rows = Math.ceil(count / columns)
    return {
      columns: Array.from({ length: columns }, () => 1 / columns),
      rows: Array.from({ length: rows }, () => 1 / rows),
    }
  }

  if (layout === "main-stack") {
    return {
      columns: [1.65 / 2.65, 1 / 2.65],
      rows: Array.from({ length: count - 1 }, () => 1 / (count - 1)),
    }
  }

  if (layout === "bsp" && count === 3) {
    return { columns: [0.5, 0.5], rows: [0.5, 0.5] }
  }

  if (layout === "bsp" && count >= 4) {
    return { columns: [0.5, 0.25, 0.25], rows: [0.5, 0.5] }
  }

  return {
    columns: Array.from({ length: count }, () => 1 / count),
    rows: [1],
  }
}

function normalizeSplitSizes(sizes: number[] | undefined, defaults: number[]) {
  if (
    !sizes ||
    sizes.length !== defaults.length ||
    sizes.some((size) => !Number.isFinite(size) || size <= 0)
  ) {
    return defaults
  }
  const total = sizes.reduce((sum, size) => sum + size, 0)
  return sizes.map((size) => size / total)
}

function getSplitLayoutGeometry(
  layout: SplitLayout,
  count: number,
  savedSizes?: SplitLayoutSizes,
) {
  const defaults = getDefaultSplitSizes(layout, count)
  const sizes = {
    columns: normalizeSplitSizes(savedSizes?.columns, defaults.columns),
    rows: normalizeSplitSizes(savedSizes?.rows, defaults.rows),
  }
  const gridStyle: React.CSSProperties = {
    gridTemplateColumns: sizes.columns
      .map((size) => `minmax(0, ${size}fr)`)
      .join(" "),
    gridTemplateRows: sizes.rows
      .map((size) => `minmax(0, ${size}fr)`)
      .join(" "),
  }
  const paneStyles: Array<React.CSSProperties | undefined> = []
  const dividers: SplitDivider[] = []
  const columnOffset = (index: number) =>
    `${sizes.columns.slice(0, index).reduce((sum, size) => sum + size, 0) * 100}%`
  const rowOffset = (index: number) =>
    `${sizes.rows.slice(0, index).reduce((sum, size) => sum + size, 0) * 100}%`
  const addColumnDividers = (first = 1, last = sizes.columns.length - 1) => {
    for (let index = first; index <= last; index += 1) {
      dividers.push({
        axis: "columns",
        index: index - 1,
        style: { left: columnOffset(index), top: 0, bottom: 0 },
      })
    }
  }
  const addRowDividers = (left = "0%") => {
    for (let index = 1; index < sizes.rows.length; index += 1) {
      dividers.push({
        axis: "rows",
        index: index - 1,
        style: { top: rowOffset(index), left, right: 0 },
      })
    }
  }

  if (layout === "rows") {
    addRowDividers()
  } else if (layout === "grid") {
    addColumnDividers()
    addRowDividers()
  } else if (layout === "main-stack") {
    addColumnDividers()
    addRowDividers(columnOffset(1))
  } else if (layout === "bsp" && count === 3) {
    addColumnDividers()
    addRowDividers(columnOffset(1))
  } else if (layout === "bsp" && count >= 4) {
    addColumnDividers(1, 1)
    dividers.push({
      axis: "columns",
      index: 1,
      style: { left: columnOffset(2), top: rowOffset(1), bottom: 0 },
    })
    dividers.push({
      axis: "rows",
      index: 0,
      style: { top: rowOffset(1), left: columnOffset(1), right: 0 },
    })
  } else {
    addColumnDividers()
  }

  if (layout === "main-stack") {
    paneStyles.push({ gridColumn: "1", gridRow: `1 / ${count}` })
    for (let index = 0; index < count - 1; index += 1) {
      paneStyles.push({ gridColumn: "2", gridRow: index + 1 })
    }
  } else if (layout === "bsp" && count === 3) {
    paneStyles.push(
      { gridColumn: "1", gridRow: "1 / 3" },
      { gridColumn: "2", gridRow: "1" },
      { gridColumn: "2", gridRow: "2" },
    )
  } else if (layout === "bsp" && count >= 4) {
    paneStyles.push(
      { gridColumn: "1", gridRow: "1 / 3" },
      { gridColumn: "2 / 4", gridRow: "1" },
      { gridColumn: "2", gridRow: "2" },
      { gridColumn: "3", gridRow: "2" },
    )
  }

  return { gridStyle, paneStyles, dividers, sizes }
}

const MIN_SPLIT_PANE_SIZE = 160
const MIN_FILE_PREVIEW_PERCENT = 28
const MAX_FILE_PREVIEW_PERCENT = 64
const DEFAULT_FILE_PREVIEW_PERCENT = 100 / 2.6

function resizeSplitSizes(
  sizes: SplitLayoutSizes,
  axis: SplitAxis,
  index: number,
  delta: number,
  extent: number,
): SplitLayoutSizes {
  const tracks = [...sizes[axis]]
  const pairSize = tracks[index] + tracks[index + 1]
  const minimum = Math.min(
    MIN_SPLIT_PANE_SIZE / Math.max(extent, 1),
    pairSize / 2,
  )
  tracks[index] = Math.max(
    minimum,
    Math.min(pairSize - minimum, tracks[index] + delta),
  )
  tracks[index + 1] = pairSize - tracks[index]
  return { ...sizes, [axis]: tracks }
}

interface SplitResizeHandleProps extends SplitDivider {
  sizes: SplitLayoutSizes
  onResize: (sizes: SplitLayoutSizes) => void
  label: string
}

function SplitResizeHandle({
  axis,
  index,
  style,
  sizes,
  onResize,
  label,
}: SplitResizeHandleProps) {
  const dragRef = useRef<{
    pointerId: number
    position: number
    extent: number
    sizes: SplitLayoutSizes
  } | null>(null)
  const orientation = axis === "columns" ? "vertical" : "horizontal"
  const currentSize = sizes[axis][index]

  const getExtent = (element: HTMLElement) => {
    const rect = element.parentElement?.getBoundingClientRect()
    return rect ? (axis === "columns" ? rect.width : rect.height) : 0
  }
  const getPosition = (event: React.PointerEvent) =>
    axis === "columns" ? event.clientX : event.clientY

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={orientation}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(currentSize * 100)}
      tabIndex={0}
      style={style}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        const extent = getExtent(event.currentTarget)
        if (!extent) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        dragRef.current = {
          pointerId: event.pointerId,
          position: getPosition(event),
          extent,
          sizes,
        }
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const delta = (getPosition(event) - drag.position) / drag.extent
        onResize(resizeSplitSizes(drag.sizes, axis, index, delta, drag.extent))
      }}
      onPointerUp={(event) => {
        dragRef.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null
      }}
      onLostPointerCapture={() => {
        dragRef.current = null
      }}
      onKeyDown={(event) => {
        const extent = getExtent(event.currentTarget)
        const pairSize = currentSize + sizes[axis][index + 1]
        const minimum = Math.min(
          MIN_SPLIT_PANE_SIZE / Math.max(extent, 1),
          pairSize / 2,
        )
        let delta: number
        if (event.key === "Home") {
          delta = minimum - currentSize
        } else if (event.key === "End") {
          delta = pairSize - minimum - currentSize
        } else if (
          (axis === "columns" && event.key === "ArrowLeft") ||
          (axis === "rows" && event.key === "ArrowUp")
        ) {
          delta = -24 / Math.max(extent, 1)
        } else if (
          (axis === "columns" && event.key === "ArrowRight") ||
          (axis === "rows" && event.key === "ArrowDown")
        ) {
          delta = 24 / Math.max(extent, 1)
        } else {
          return
        }
        event.preventDefault()
        onResize(resizeSplitSizes(sizes, axis, index, delta, extent))
      }}
      className={`group focus-visible:ring-ring absolute z-20 flex touch-none items-center justify-center outline-none select-none focus-visible:ring-2 ${axis === "columns" ? "top-0 bottom-0 w-2 -translate-x-1/2 cursor-col-resize" : "right-0 left-0 h-2 -translate-y-1/2 cursor-row-resize"}`}
    >
      <span
        aria-hidden="true"
        className={`${axis === "columns" ? "h-full w-px" : "h-px w-full"} bg-border/70 group-hover:bg-primary group-focus-visible:bg-primary transition-colors`}
      />
    </div>
  )
}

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

interface SplitConversationViewProps {
  sessions: string[]
  layout: SplitLayout
  activeSessionId: string
  activeHistoryStart: number
  hasHydratedActiveSession: boolean
  sessionTitles: Record<string, string>
  splitSessionStates: Record<string, SplitSessionState>
  messages: ChatMessage[]
  isTyping: boolean
  isCompacting: boolean
  compactionMarkers: CompactionMarker[]
  renderMessages: (
    messages: ChatMessage[],
    sessionId: string,
    historyStart: number,
    isTyping: boolean,
    isCompacting: boolean,
    compactionMarkers: CompactionMarker[],
    typingStartedAt?: number,
  ) => React.ReactNode
  sessionStartedAt: Record<string, number>
  onActivate: (sessionId: string) => void
  onRemove: (sessionId: string) => void
  onScroll: (event: React.UIEvent<HTMLDivElement>) => void
  activeEmptyState: React.ReactNode
  t: TFunction
}

function SplitConversationView({
  sessions,
  layout,
  activeSessionId,
  activeHistoryStart,
  hasHydratedActiveSession,
  sessionTitles,
  splitSessionStates,
  messages,
  isTyping,
  isCompacting,
  compactionMarkers,
  renderMessages,
  sessionStartedAt,
  onActivate,
  onRemove,
  onScroll,
  activeEmptyState,
  t,
}: SplitConversationViewProps) {
  const [storedSizes, setStoredSizes] = useAtom(splitLayoutSizesAtom)
  const sizeKey = `${splitGroupKey(sessions)}\u0001${layout}`
  const { gridStyle, paneStyles, dividers, sizes } = getSplitLayoutGeometry(
    layout,
    sessions.length,
    storedSizes[sizeKey],
  )
  const [history, setHistory] = useState<Record<string, ChatMessage[] | null>>(
    {},
  )
  const activeSessionRef = useRef(activeSessionId)
  const hydratedSessionRef = useRef(hasHydratedActiveSession)
  const sessionSnapshotsRef = useRef(new Set<string>())
  const sessionsKey = JSON.stringify(sessions)

  useLayoutEffect(() => {
    activeSessionRef.current = activeSessionId
    hydratedSessionRef.current = hasHydratedActiveSession
  }, [activeSessionId, hasHydratedActiveSession])

  useEffect(() => {
    let cancelled = false
    for (const sessionId of JSON.parse(sessionsKey) as string[]) {
      void loadSessionMessages(sessionId)
        .then((page) => {
          if (
            cancelled ||
            sessionSnapshotsRef.current.has(sessionId) ||
            (sessionId === activeSessionRef.current &&
              hydratedSessionRef.current)
          ) {
            return
          }
          initializeSplitSessionState(sessionId, page)
          setHistory((current) => ({ ...current, [sessionId]: page.messages }))
        })
        .catch((error) => {
          console.error("Failed to load split conversation:", error)
          if (
            cancelled ||
            sessionSnapshotsRef.current.has(sessionId) ||
            (sessionId === activeSessionRef.current &&
              hydratedSessionRef.current)
          ) {
            return
          }
          setHistory((current) => ({ ...current, [sessionId]: null }))
        })
    }
    return () => {
      cancelled = true
    }
  }, [sessionsKey])

  useEffect(() => {
    if (!hasHydratedActiveSession) return
    sessionSnapshotsRef.current.add(activeSessionId)
    setHistory((current) => ({ ...current, [activeSessionId]: messages }))
  }, [activeSessionId, hasHydratedActiveSession, messages])

  return (
    <div
      className="relative grid h-full min-h-0 min-w-0 gap-0 overflow-hidden"
      style={gridStyle}
    >
      {sessions.map((sessionId, index) => {
        const isActive = sessionId === activeSessionId
        const paneMessages =
          isActive && hasHydratedActiveSession
            ? messages
            : (splitSessionStates[sessionId]?.messages ??
              history[sessionId] ??
              (isActive ? messages : undefined))
        const title =
          sessionTitles[sessionId] ||
          t("chat.splitConversation", { number: index + 1 })

        return (
          <SplitConversationPane
            key={sessionId}
            sessionId={sessionId}
            index={index}
            title={title}
            style={paneStyles[index]}
            showActiveIndicator={sessions.length > 1}
            messages={paneMessages ?? []}
            historyStart={isActive ? activeHistoryStart : 0}
            isLoaded={
              (isActive && hasHydratedActiveSession) ||
              sessionId in splitSessionStates ||
              sessionId in history ||
              (isActive && messages.length > 0)
            }
            isActive={isActive}
            isTyping={
              isActive
                ? isTyping
                : (splitSessionStates[sessionId]?.isTyping ?? false)
            }
            isCompacting={
              isActive
                ? isCompacting
                : (splitSessionStates[sessionId]?.isCompacting ?? false)
            }
            compactionMarkers={
              isActive
                ? compactionMarkers
                : (splitSessionStates[sessionId]?.compactionMarkers ?? [])
            }
            typingStartedAt={sessionStartedAt[sessionId]}
            renderMessages={renderMessages}
            onActivate={onActivate}
            onRemove={onRemove}
            onScroll={onScroll}
            emptyContent={isActive ? activeEmptyState : null}
            loadError={paneMessages === null}
            t={t}
          />
        )
      })}
      {dividers.map((divider) => (
        <SplitResizeHandle
          key={`${divider.axis}-${divider.index}`}
          {...divider}
          sizes={sizes}
          onResize={(nextSizes) =>
            setStoredSizes((current) => ({ ...current, [sizeKey]: nextSizes }))
          }
          label={t("chat.resizeSplitPane", {
            defaultValue: "Resize conversation panes",
          })}
        />
      ))}
    </div>
  )
}

interface SplitConversationPaneProps {
  sessionId: string
  index: number
  title: string
  style?: React.CSSProperties
  showActiveIndicator: boolean
  messages: ChatMessage[]
  historyStart: number
  isLoaded: boolean
  isActive: boolean
  isTyping: boolean
  isCompacting: boolean
  compactionMarkers: CompactionMarker[]
  typingStartedAt?: number
  renderMessages: SplitConversationViewProps["renderMessages"]
  onActivate: SplitConversationViewProps["onActivate"]
  onRemove: SplitConversationViewProps["onRemove"]
  onScroll: SplitConversationViewProps["onScroll"]
  emptyContent: React.ReactNode
  loadError: boolean
  t: SplitConversationViewProps["t"]
}

function SplitConversationPane({
  sessionId,
  index,
  title,
  style,
  showActiveIndicator,
  messages,
  historyStart,
  isLoaded,
  isActive,
  isTyping,
  isCompacting,
  compactionMarkers,
  typingStartedAt,
  renderMessages,
  onActivate,
  onRemove,
  onScroll,
  emptyContent,
  loadError,
  t,
}: SplitConversationPaneProps) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)

  useEffect(() => {
    if (isLoaded && stickToBottomRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [isLoaded, messages, isTyping, isCompacting, compactionMarkers])

  return (
    <section
      aria-label={
        isActive && showActiveIndicator
          ? `${title}, ${index + 1}, ${t("chat.activeSplitPane", { defaultValue: "Active" })}`
          : `${title}, ${index + 1}`
      }
      tabIndex={0}
      style={style}
      onClick={(event) => {
        const target = event.target as HTMLElement
        if (target.closest("[data-pane-close]")) return
        if (!isActive) onActivate(sessionId)
      }}
      onFocusCapture={(event) => {
        if (
          !isActive &&
          !(event.target as HTMLElement).closest("[data-pane-close]")
        ) {
          onActivate(sessionId)
        }
      }}
      className="bg-background relative flex min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <button
        type="button"
        data-pane-close
        aria-label={t("chat.removeSplitPane")}
        title={t("chat.removeSplitPane")}
        onClick={() => onRemove(sessionId)}
        className="text-muted-foreground hover:text-foreground bg-background/85 absolute top-12 right-1 z-30 rounded p-1"
      >
        <IconX className="size-4" />
      </button>
      {isActive && showActiveIndicator && (
        <span
          aria-hidden="true"
          className="bg-foreground/35 pointer-events-none absolute bottom-3 left-1/2 z-20 h-[3px] w-9 -translate-x-1/2 rounded-full"
        />
      )}
      <div
        ref={scrollRef}
        data-session-scroll={sessionId}
        onScroll={onScroll}
        onScrollCapture={(event) => {
          const element = event.currentTarget
          stickToBottomRef.current =
            element.scrollHeight - element.scrollTop <=
            element.clientHeight + 10
        }}
        className="pc-chat-workspace__scroll chat-scroll-fade min-h-0 flex-1"
      >
        {!isLoaded ? (
          <div className="text-muted-foreground py-6 text-center text-sm">
            {t("chat.loadingMore")}
          </div>
        ) : loadError ? (
          <div className="text-muted-foreground py-6 text-center text-sm">
            {t("chat.historyLoadFailed")}
          </div>
        ) : (
          <div className="pc-chat-workspace__transcript">
            {messages.length === 0 &&
              !isTyping &&
              !isCompacting &&
              compactionMarkers.length === 0 &&
              emptyContent}
            {renderMessages(
              messages,
              sessionId,
              historyStart,
              isTyping,
              isCompacting,
              compactionMarkers,
              typingStartedAt,
            )}
          </div>
        )}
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
        label={t("chat.scrollToBottom", { defaultValue: "Scroll to bottom" })}
      />
    </section>
  )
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
  const [openContextSessions, setOpenContextSessions] = useAtom(openContextSessionsAtom)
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
  const [forkedFrom, setForkedFrom] = useState<string>()
  const [forkIndex, setForkIndex] = useState(0)
  const pendingReturnIndexRef = useRef<number | null>(null)
  const [splitGroups, setSplitGroups] = useAtom(splitConversationsAtom)
  const [splitLayouts, setSplitLayouts] = useAtom(splitLayoutsAtom)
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
  const splitSessionStates = useAtomValue(splitSessionStatesAtom)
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
  const contextVisibility = openContextSessions.has(activeSessionId) ? "open" : "closed"
  const setContextVisibility = (visibility: "open" | "closed", sessionId = activeSessionId) => {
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
  const activeSplitLayout = activeSplitGroup
    ? (splitLayouts[splitGroupKey(activeSplitGroup)] ?? "columns")
    : "columns"
  const ActiveSplitLayoutIcon =
    SPLIT_LAYOUTS.find((option) => option.value === activeSplitLayout)?.icon ??
    IconLayoutColumns
  const getActiveScroller = useCallback(() => {
    const root = scrollRef.current
    if (!root) return null
    if (root.dataset.sessionScroll === activeSessionId) return root
    return (
      Array.from(
        root.querySelectorAll<HTMLDivElement>("[data-session-scroll]"),
      ).find((element) => element.dataset.sessionScroll === activeSessionId) ??
      null
    )
  }, [activeSessionId])

  useLayoutEffect(() => {
    const workspace = workspaceRef.current
    const scroller = getActiveScroller()
    if (!workspace || !scroller) return

    // Classic scrollbars use two real gutters. Overlay scrollbars take no
    // width. Measure the scroller's own gutter to line up the composer.
    const syncGutter = () => {
      const inlineGutter = Math.max(0, scroller.offsetWidth - scroller.clientWidth) / 2
      workspace.style.setProperty("--pc-chat-shared-gutter", `${inlineGutter}px`)
    }
    syncGutter()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(syncGutter)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [activeSplitGroup, getActiveScroller])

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
    setContextViews((views) => ({ ...views, [sessionId]: { kind: "file", path } }))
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
    requestAnimationFrame(() => workspaceRef.current?.querySelector<HTMLButtonElement>("[data-chat-overview-back]")?.focus())
  }

  const openInspector = (view: InspectorView) => {
    const focused = document.activeElement
    inspectorReturnFocusRef.current = focused instanceof HTMLElement ? focused : null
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
    setForkedFrom(undefined)
    setForkIndex(0)
    void getSessionHistory(activeSessionId)
      .then((detail) => {
        if (!cancelled) {
          setSessionHistoryError(undefined)
          setForkedFrom(detail.forked_from)
          setForkIndex(detail.fork_index ?? 0)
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
  }, [activeSessionId, hasHydratedActiveSession])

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
    if (activeSplitGroup) return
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
    activeSplitGroup,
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
    source: readonly File[] | ((signal: AbortSignal) => Promise<readonly File[]>),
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

  const handleRemoveSplitPane = (sessionId: string) => {
    const remaining = activeSplitGroup?.filter((id) => id !== sessionId)
    const removePane = () =>
      setSplitGroups((groups) => removeSplitConversation(groups, sessionId))

    if (sessionId === activeSessionId && remaining?.[0]) {
      setIsAtBottom(true)
      void switchSession(remaining[0]).finally(removePane)
      return
    }
    removePane()
  }

  const handleAddSplitPane = async (
    layout: SplitLayout = activeSplitLayout,
  ) => {
    if (activeSplitGroup && activeSplitGroup.length >= 4) return

    const newSessionId = await newChat(true)
    if (!newSessionId) return

    const nextGroup = [...(activeSplitGroup ?? [activeSessionId]), newSessionId]
    setSplitGroups((groups) =>
      mergeSplitConversations(groups, newSessionId, activeSessionId),
    )
    setSplitLayouts((layouts) => ({
      ...layouts,
      [splitGroupKey(nextGroup)]: layout,
    }))
  }

  const handleSplitLayoutChange = (value: string) => {
    const layout = value as SplitLayout
    if (!activeSplitGroup) {
      void handleAddSplitPane(layout)
      return
    }
    setSplitLayouts((layouts) => ({
      ...layouts,
      [splitGroupKey(activeSplitGroup)]: layout,
    }))
  }

  const activeEmptyState = modelLoadState === "loading" || (!hasDefaultModel && modelLoadState === "error") ? null : (
    <ChatEmptyState
      hasAvailableModels={hasAvailableModels}
      defaultModelName={defaultModelName}
      isConnected={isGatewayRunning}
    />
  )

  const title =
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
      (id === forkedFrom ? t("sessionInspector.parent") : t("chat.splitConversation", { number: index + 1 })),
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
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("chat.paneLayout")}
                    title={t("chat.paneLayout")}
                    className="text-muted-foreground hover:text-foreground h-8 w-8 rounded-full"
                  >
                    <ActiveSplitLayoutIcon className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuLabel>{t("chat.paneLayout")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuRadioGroup
                    value={activeSplitGroup ? activeSplitLayout : ""}
                    onValueChange={handleSplitLayoutChange}
                  >
                    {SPLIT_LAYOUTS.map(({ value, label, icon: LayoutIcon }) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        <LayoutIcon className="size-4" />
                        {t(`chat.splitLayouts.${value}`, {
                          defaultValue: label,
                        })}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={activeSplitGroup?.length === 4}
                aria-label={t("chat.addSplitPane")}
                title={t("chat.addSplitPane")}
                onClick={() => void handleAddSplitPane()}
                className="text-muted-foreground hover:text-foreground h-8 w-8 rounded-full"
              >
                <IconPlus className="size-4" />
              </Button>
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
                  if (event.detail === 0) requestAnimationFrame(() => closeContextRef.current?.focus())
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

          {activeSplitGroup ? (
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-hidden">
              <SplitConversationView
                sessions={activeSplitGroup}
                layout={activeSplitLayout}
                activeSessionId={activeSessionId}
                activeHistoryStart={historyStart}
                hasHydratedActiveSession={hasHydratedActiveSession}
                sessionTitles={sessionTitles}
                splitSessionStates={splitSessionStates}
                messages={messages}
                isTyping={isTyping}
                isCompacting={isCompacting}
                compactionMarkers={compactionMarkers}
                renderMessages={renderMessages}
                sessionStartedAt={sessionStartedAt}
                onActivate={(sessionId) => {
                  void switchSession(sessionId)
                }}
                onRemove={handleRemoveSplitPane}
                onScroll={handleScroll}
                activeEmptyState={activeEmptyState}
                t={t}
              />
            </div>
          ) : (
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
          )}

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
          </header>
          {filePreviewPath && (
            <FilePreviewPanel
              activePath={filePreviewPath}
              onClose={handleCloseFile}
            />
          )}
          {inspectorView && !filePreviewPath && (
            <SessionInspector view={inspectorView} messages={messages} onOpenMain={(id) => {
              setIsAtBottom(true)
              void switchSession(id)
            }} onJumpToActivity={handleJumpToActivity} />
          )}
          <div className="pc-inspector__overview" hidden={Boolean(filePreviewPath || inspectorView)}>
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
                const related = relatedSessions.find((session) => session.id === id)
                if (related) openInspector({ ...related, kind: "conversation", grouped: activeSplitGroup?.includes(id) === true })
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
