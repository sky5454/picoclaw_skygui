import { IconPin } from "@tabler/icons-react"
import { useNavigate, useRouterState } from "@tanstack/react-router"
import { useAtomValue, useSetAtom } from "jotai"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { type SessionSummary, updateSessionPresentation } from "@/api/sessions"
import { DeleteSessionDialog } from "@/components/chat/delete-session-dialog"
import {
  openCompanionAtom,
  removeConversationViewsAtom,
} from "@/components/chat/session-inspector-state"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { NavigationResizeHandle } from "@/components/workbench-navigation-resize"
import { WorkbenchSettingsNavigation } from "@/components/workbench-settings-navigation"
import { clearConversationWork } from "@/features/chat/conversation-work"
import { usePicoChat } from "@/hooks/use-pico-chat"
import { useSessionHistory } from "@/hooks/use-session-history"
import { useSessionSearch } from "@/hooks/use-session-search"
import { useSidebarChannels } from "@/hooks/use-sidebar-channels"
import {
  pendingScrollTargetAtom,
  sessionHistoryRevisionAtom,
  sessionRunningAtom,
  sessionTitlesAtom,
  splitSessionStatesAtom,
  unreadSessionIdsAtom,
} from "@/store/chat"

import "./workbench-navigation.css"

export type WorkbenchNavigationScope =
  "workspace" | "model" | "tools" | "channels" | "general"

interface WorkbenchNavigationProps {
  scope: WorkbenchNavigationScope
  onOpenWorkspace: () => void
  onCollapse: () => void
  onResize?: (width: number) => void
}

function splitSnippetMatch(
  snippet: string,
  matchStart: number,
  matchEnd: number,
) {
  const chars = Array.from(snippet)
  const start = Math.max(0, Math.min(matchStart, chars.length))
  const end = Math.max(start, Math.min(matchEnd, chars.length))
  return {
    before: chars.slice(0, start).join(""),
    match: chars.slice(start, end).join(""),
    after: chars.slice(end).join(""),
  }
}

function SessionStatusIndicator({
  isRunning,
  isUnread,
}: {
  isRunning: boolean
  isUnread: boolean
}) {
  const { t } = useTranslation()
  if (!isRunning && !isUnread) return null

  const label = isRunning
    ? t("chat.sessionRunning", { defaultValue: "Generating response" })
    : t("chat.sessionUnread", { defaultValue: "Unread update" })
  return (
    <span
      role="status"
      aria-label={label}
      title={label}
      className="pc-navigation-status"
      data-running={isRunning || undefined}
    />
  )
}

export function WorkbenchNavigation({
  scope,
  onOpenWorkspace,
  onCollapse,
  onResize,
}: WorkbenchNavigationProps) {
  const { t, i18n } = useTranslation()
  const currentPath = useRouterState({
    select: (state) => state.location.pathname,
  })
  const navigate = useNavigate()
  const isWorkspace = scope === "workspace"
  const { activeSessionId, isTyping, messages, newChat, switchSession } =
    usePicoChat()
  const removeViews = useSetAtom(removeConversationViewsAtom)
  const openCompanion = useSetAtom(openCompanionAtom)
  const historyRevision = useAtomValue(sessionHistoryRevisionAtom)
  const refreshHistory = useSetAtom(sessionHistoryRevisionAtom)
  const setSessionTitles = useSetAtom(sessionTitlesAtom)
  const setPendingScrollTarget = useSetAtom(pendingScrollTargetAtom)
  const sessionRunning = useAtomValue(sessionRunningAtom)
  const splitSessionStates = useAtomValue(splitSessionStatesAtom)
  const unreadSessionIds = useAtomValue(unreadSessionIdsAtom)
  const sessionSearch = useSessionSearch()
  const setSearchQuery = sessionSearch.setQuery
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [searchHintOpen, setSearchHintOpen] = React.useState(false)
  const [channelsOpen, setChannelsOpen] = React.useState(true)
  const [historyOpen, setHistoryOpen] = React.useState(true)
  const [archiveOpen, setArchiveOpen] = React.useState(false)
  const [pendingDeleteSession, setPendingDeleteSession] =
    React.useState<SessionSummary | null>(null)
  const navRef = React.useRef<HTMLElement>(null)
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const searchTriggerRef = React.useRef<HTMLButtonElement>(null)
  const searchJumpRef = React.useRef(false)
  const previousSearchScope = React.useRef(isWorkspace)
  const navigationId = React.useId()
  const {
    sessions,
    hasMore,
    isLoadingMore,
    loadError,
    loadErrorMessage,
    observerRef,
    loadSessions,
    handleDeleteSession,
  } = useSessionHistory({
    activeSessionId,
    onDeletedActiveSession: () => void newChat(true),
  })
  const {
    sessions: archivedSessions,
    hasMore: hasMoreArchived,
    isLoadingMore: isLoadingArchive,
    loadError: archiveError,
    loadSessions: loadArchived,
    handleDeleteSession: deleteArchived,
  } = useSessionHistory({
    activeSessionId,
    onDeletedActiveSession: () => void newChat(true),
    archived: true,
  })
  const latestMessageId = messages[messages.length - 1]?.id
  const channelCatalog = useSidebarChannels({
    active: isWorkspace || scope === "channels",
    workspace: isWorkspace,
    refreshKey: currentPath,
    t,
  })

  React.useEffect(() => {
    if (isWorkspace) void loadSessions(true)
  }, [
    activeSessionId,
    historyRevision,
    isWorkspace,
    latestMessageId,
    loadSessions,
  ])
  React.useEffect(() => {
    if (isWorkspace && archiveOpen) void loadArchived(true)
  }, [archiveOpen, historyRevision, isWorkspace, loadArchived])

  React.useEffect(() => {
    setSessionTitles((titles) => ({
      ...titles,
      ...Object.fromEntries(
        [...sessions, ...archivedSessions].map(({ id, title }) => [id, title]),
      ),
    }))
  }, [archivedSessions, sessions, setSessionTitles])

  const revealSearch = React.useCallback(() => {
    onOpenWorkspace()
    setSearchOpen(true)
    // The open panel may already have an input, such as when reusing the shortcut.
    window.requestAnimationFrame(() => searchInputRef.current?.focus())
  }, [onOpenWorkspace])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.altKey ||
        !event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== "f"
      ) {
        return
      }
      event.preventDefault()
      revealSearch()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [revealSearch])

  React.useEffect(() => {
    if (previousSearchScope.current && !isWorkspace) {
      setSearchOpen(false)
      setSearchQuery("")
    }
    previousSearchScope.current = isWorkspace
  }, [isWorkspace, setSearchQuery])

  const newChatTitle = t("chat.newChat")
  const sessionTitleCounts = React.useMemo(() => {
    const counts = new Map<string, number>()
    for (const session of sessions) {
      const title = session.title?.trim().normalize() || newChatTitle
      counts.set(title, (counts.get(title) ?? 0) + 1)
    }
    return counts
  }, [newChatTitle, sessions])
  const locale = i18n.resolvedLanguage || i18n.language
  const updatedTime = React.useMemo(
    () => ({
      compact: new Intl.DateTimeFormat(locale, {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
      full: new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "medium",
      }),
    }),
    [locale],
  )
  const getSessionLabel = (session: SessionSummary) => {
    const title = session.title?.trim().normalize() || newChatTitle
    if ((sessionTitleCounts.get(title) ?? 0) < 2)
      return { title, fullTitle: title }
    const date = new Date(session.updated)
    if (Number.isNaN(date.getTime())) return { title, fullTitle: title }
    const update = t("workbenchNavigation.updatedLabel", {
      time: updatedTime.full.format(date),
    })
    return {
      title,
      fullTitle: `${title} · ${update}`,
      dateLabel: updatedTime.compact.format(date),
    }
  }

  const isSessionRunning = (sessionId: string) =>
    (sessionRunning[sessionId] ?? false) ||
    (sessionId === activeSessionId
      ? isTyping
      : (splitSessionStates[sessionId]?.isTyping ?? false))

  const closeOverlayNavigation = (origin: HTMLElement) => {
    if (
      getComputedStyle(origin).getPropertyValue("--pc-nav-mode").trim() ===
      "overlay"
    ) {
      onCollapse()
    }
  }

  const closeSearch = () => {
    sessionSearch.clear()
    setSearchOpen(false)
  }

  const openSession = (sessionId: string, origin: HTMLElement) => {
    onOpenWorkspace()
    if (sessionId !== activeSessionId) void switchSession(sessionId)
    closeOverlayNavigation(origin)
  }

  const handleSearchResultClick = (
    result: {
      session_id: string
      message_index: number
    },
    origin: HTMLElement,
  ) => {
    setPendingScrollTarget({
      sessionId: result.session_id,
      messageIndex: result.message_index,
    })
    searchJumpRef.current = true
    closeSearch()
    openSession(result.session_id, searchTriggerRef.current ?? origin)
    void navigate({ to: "/" })
  }

  const renderSession = (session: SessionSummary) => {
    const { title, fullTitle, dateLabel } = getSessionLabel(session)
    const isCurrent = currentPath === "/" && session.id === activeSessionId
    return (
      <li className="pc-navigation-session" key={session.id}>
        <button
          type="button"
          className="pc-navigation-row pc-navigation-session-link"
          title={fullTitle}
          aria-label={dateLabel ? fullTitle : undefined}
          aria-current={isCurrent ? "page" : undefined}
          data-session-id={session.id}
          onClick={(event) => openSession(session.id, event.currentTarget)}
        >
          {session.pinned && (
            <IconPin aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          <span className="pc-navigation-label">{title}</span>
          {dateLabel && (
            <time
              className="pc-navigation-session-date"
              dateTime={session.updated}
            >
              {dateLabel}
            </time>
          )}
          <SessionStatusIndicator
            isRunning={isSessionRunning(session.id)}
            isUnread={unreadSessionIds.has(session.id)}
          />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="pc-navigation-icon-button pc-navigation-session-menu"
              aria-label={t("workbenchNavigation.sessionActions", {
                title: fullTitle,
              })}
            >
              <WorkbenchIcon name="more" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {session.archived && (
              <DropdownMenuItem
                onSelect={() => {
                  void updateSessionPresentation(session.id, {
                    archived: false,
                  })
                    .then(() => refreshHistory((revision) => revision + 1))
                    .catch(() => toast.error(t("chatActions.failed")))
                }}
              >
                {t("chatActions.restore")}
              </DropdownMenuItem>
            )}
            {session.id !== activeSessionId && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  {t("chatActions.openIn")}
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem
                      onSelect={() => {
                        onOpenWorkspace()
                        openCompanion(activeSessionId, {
                          id: session.id,
                          title,
                        })
                        void navigate({ to: "/" })
                      }}
                    >
                      {t("chatActions.rightPane")}
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            )}
            <DropdownMenuItem
              variant="destructive"
              disabled={isSessionRunning(session.id)}
              onSelect={() => setPendingDeleteSession(session)}
            >
              {t("chat.deleteSession")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </li>
    )
  }

  return (
    <div className="pc-navigation-pane">
      <nav
        id={navigationId}
        ref={navRef}
        className="pc-navigation"
        aria-label={t("workbenchNavigation.label")}
      >
        <div className="pc-navigation-heading">
          <span className="pc-navigation-label">
            {t(`workbenchNavigation.scope.${scope}`)}
          </span>
          {isWorkspace && (
            <Popover
              open={searchOpen}
              onOpenChange={(open) => {
                if (open) setSearchOpen(true)
                else closeSearch()
              }}
            >
              <Tooltip
                open={searchHintOpen && !searchOpen}
                onOpenChange={setSearchHintOpen}
              >
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      ref={searchTriggerRef}
                      className="pc-navigation-icon-button"
                      aria-label={t("workbenchNavigation.searchContent")}
                      aria-keyshortcuts="Control+Shift+F Meta+Shift+F"
                      title={
                        searchOpen || searchHintOpen
                          ? undefined
                          : t("workbenchNavigation.searchContent")
                      }
                    >
                      <WorkbenchIcon name="search" />
                    </button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {t("workbenchNavigation.searchContent")}
                </TooltipContent>
              </Tooltip>
              <PopoverContent
                className="pc-navigation-search-popup"
                align="start"
                sideOffset={6}
                collisionPadding={8}
                aria-label={t("workbenchNavigation.searchContent")}
                onOpenAutoFocus={(event) => {
                  event.preventDefault()
                  searchInputRef.current?.focus({ preventScroll: true })
                }}
                onCloseAutoFocus={(event) => {
                  event.preventDefault()
                  const trigger = searchTriggerRef.current
                  if (!searchJumpRef.current && !trigger?.closest("[inert]"))
                    trigger?.focus({ preventScroll: true })
                  searchJumpRef.current = false
                }}
              >
                <div
                  className="pc-navigation-search"
                  role="search"
                  aria-label={t("workbenchNavigation.searchContent")}
                >
                  <WorkbenchIcon name="search" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    name="conversation-query"
                    autoComplete="off"
                    value={sessionSearch.query}
                    onChange={(event) =>
                      sessionSearch.setQuery(event.target.value)
                    }
                    placeholder={t("chat.searchPlaceholder")}
                    aria-label={t("workbenchNavigation.searchContent")}
                  />
                  <button
                    type="button"
                    className="pc-navigation-icon-button"
                    aria-label={t("workbenchNavigation.closeSearch")}
                    onClick={closeSearch}
                  >
                    <WorkbenchIcon name="close" />
                  </button>
                </div>
                {sessionSearch.isActive ? (
                  <ul
                    className="pc-navigation-list pc-navigation-search-results"
                    aria-label={t("workbenchNavigation.searchResults")}
                    aria-busy={sessionSearch.isSearching}
                  >
                    {sessionSearch.isSearching &&
                    !sessionSearch.results.length ? (
                      <li className="pc-navigation-note" role="status">
                        {t("chat.loadingMore")}
                      </li>
                    ) : sessionSearch.error ? (
                      <li className="pc-navigation-note" role="status">
                        {t("chat.searchFailed")}
                      </li>
                    ) : sessionSearch.results.length === 0 ? (
                      <li className="pc-navigation-note" role="status">
                        {t("chat.searchNoResults")}
                      </li>
                    ) : (
                      sessionSearch.results.map((result, index) => {
                        const { before, match, after } = splitSnippetMatch(
                          result.snippet,
                          result.match_start,
                          result.match_end,
                        )
                        return (
                          <li
                            key={`${result.session_id}-${result.message_index}-${index}`}
                          >
                            <button
                              type="button"
                              className="pc-navigation-row pc-navigation-result"
                              onClick={(event) =>
                                handleSearchResultClick(
                                  result,
                                  event.currentTarget,
                                )
                              }
                            >
                              <span className="pc-navigation-result-heading">
                                <span className="pc-navigation-label">
                                  {result.title}
                                </span>
                                <small>
                                  {result.role === "user"
                                    ? t("chat.you", { defaultValue: "You" })
                                    : t("chat.assistant", {
                                        defaultValue: "Assistant",
                                      })}
                                </small>
                              </span>
                              <span className="pc-navigation-snippet">
                                {before}
                                <mark>{match}</mark>
                                {after}
                              </span>
                            </button>
                          </li>
                        )
                      })
                    )}
                    {sessionSearch.truncated && (
                      <li className="pc-navigation-note">
                        {t("chat.searchTruncated")}
                      </li>
                    )}
                  </ul>
                ) : null}
              </PopoverContent>
            </Popover>
          )}
        </div>
        <div className="pc-navigation-scroll">
          {isWorkspace ? (
            <>
              <button
                type="button"
                className="pc-navigation-row pc-navigation-new"
                onClick={(event) => {
                  newChat()
                  onOpenWorkspace()
                  closeOverlayNavigation(event.currentTarget)
                }}
              >
                <WorkbenchIcon name="edit" />
                <span>{t("chat.newChat")}</span>
              </button>
              <Collapsible open={channelsOpen} onOpenChange={setChannelsOpen}>
                <CollapsibleTrigger className="pc-navigation-row pc-navigation-section">
                  <WorkbenchIcon name="user-group" />
                  <span className="pc-navigation-label">
                    {t("workbenchNavigation.scope.channels")}
                  </span>
                  <WorkbenchIcon
                    name="down"
                    className="pc-navigation-chevron"
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <WorkbenchSettingsNavigation
                    scope="workspace"
                    currentPath={currentPath}
                    onNavigate={closeOverlayNavigation}
                    {...channelCatalog}
                  />
                </CollapsibleContent>
              </Collapsible>
              <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
                <CollapsibleTrigger className="pc-navigation-row pc-navigation-section">
                  <WorkbenchIcon
                    name={historyOpen ? "folder-delete" : "folder-add"}
                  />
                  <span className="pc-navigation-label">
                    {t("workbenchNavigation.history")}
                  </span>
                  <WorkbenchIcon
                    name="down"
                    className="pc-navigation-chevron"
                  />
                </CollapsibleTrigger>
                <CollapsibleContent forceMount hidden={!historyOpen}>
                  <div>
                    <ul
                      className="pc-navigation-list"
                      aria-label={t("workbenchNavigation.history")}
                    >
                      {sessions.map(renderSession)}
                      {loadError ? (
                        <li className="pc-navigation-note" role="status">
                          {loadErrorMessage}{" "}
                          <button
                            type="button"
                            className="pc-navigation-retry"
                            onClick={() => void loadSessions(true)}
                          >
                            {t("common.retry", { defaultValue: "Retry" })}
                          </button>
                        </li>
                      ) : sessions.length === 0 ? (
                        <li className="pc-navigation-note" role="status">
                          {isLoadingMore
                            ? t("chat.loadingMore")
                            : t("chat.noHistory")}
                        </li>
                      ) : hasMore ? (
                        <li>
                          <div
                            className="pc-navigation-history-sentinel"
                            ref={observerRef}
                          />
                          <button
                            type="button"
                            className="pc-navigation-row pc-navigation-load-more"
                            disabled={isLoadingMore}
                            onClick={() => void loadSessions(false)}
                          >
                            {isLoadingMore
                              ? t("chat.loadingMore")
                              : t("workbenchNavigation.loadMore")}
                          </button>
                        </li>
                      ) : null}
                    </ul>
                  </div>
                </CollapsibleContent>
              </Collapsible>
              <Collapsible open={archiveOpen} onOpenChange={setArchiveOpen}>
                <CollapsibleTrigger className="pc-navigation-row pc-navigation-section">
                  <WorkbenchIcon
                    name={archiveOpen ? "folder-delete" : "folder-add"}
                  />
                  <span className="pc-navigation-label">
                    {t("chatActions.archived")}
                  </span>
                  <WorkbenchIcon
                    name="down"
                    className="pc-navigation-chevron"
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul
                    className="pc-navigation-list"
                    aria-label={t("chatActions.archived")}
                  >
                    {archivedSessions.map(renderSession)}
                    {archiveError ? (
                      <li className="pc-navigation-note" role="status">
                        {loadErrorMessage}{" "}
                        <button
                          type="button"
                          className="pc-navigation-retry"
                          onClick={() => void loadArchived(true)}
                        >
                          {t("common.retry", { defaultValue: "Retry" })}
                        </button>
                      </li>
                    ) : isLoadingArchive || archivedSessions.length === 0 ? (
                      <li className="pc-navigation-note" role="status">
                        {isLoadingArchive
                          ? t("chat.loadingMore")
                          : t("chat.noHistory")}
                      </li>
                    ) : hasMoreArchived ? (
                      <li>
                        <button
                          type="button"
                          className="pc-navigation-row pc-navigation-load-more"
                          onClick={() => void loadArchived(false)}
                        >
                          {t("workbenchNavigation.loadMore")}
                        </button>
                      </li>
                    ) : null}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            </>
          ) : (
            <WorkbenchSettingsNavigation
              scope={scope}
              currentPath={currentPath}
              onNavigate={closeOverlayNavigation}
              {...channelCatalog}
            />
          )}
        </div>
      </nav>
      {onResize && (
        <NavigationResizeHandle
          navigationId={navigationId}
          navigationRef={navRef}
          onCollapse={onCollapse}
          onResize={onResize}
        />
      )}
      <DeleteSessionDialog
        session={pendingDeleteSession}
        onClose={() => setPendingDeleteSession(null)}
        onDelete={
          pendingDeleteSession?.archived ? deleteArchived : handleDeleteSession
        }
        onDeleted={(id) => {
          clearConversationWork(id)
          removeViews(id)
        }}
      />
    </div>
  )
}
