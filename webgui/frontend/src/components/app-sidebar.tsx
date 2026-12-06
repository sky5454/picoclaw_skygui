import { useNavigate, useRouterState } from "@tanstack/react-router"
import { useAtom, useAtomValue, useSetAtom } from "jotai"
import * as React from "react"
import { useTranslation } from "react-i18next"

import type { SessionSummary } from "@/api/sessions"
import { DeleteSessionDialog } from "@/components/chat/delete-session-dialog"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { NavigationResizeHandle } from "@/components/workbench-navigation-resize"
import { WorkbenchSettingsNavigation } from "@/components/workbench-settings-navigation"
import { clearConversationWork } from "@/features/chat/conversation-work"
import {
  mergeSplitConversations,
  removeSplitConversation,
} from "@/features/chat/split-groups"
import { usePicoChat } from "@/hooks/use-pico-chat"
import { useSessionHistory } from "@/hooks/use-session-history"
import { useSessionSearch } from "@/hooks/use-session-search"
import { useSidebarChannels } from "@/hooks/use-sidebar-channels"
import {
  pendingScrollTargetAtom,
  sessionRunningAtom,
  sessionTitlesAtom,
  splitConversationsAtom,
  splitSessionStatesAtom,
  unreadSessionIdsAtom,
} from "@/store/chat"

import "./workbench-navigation.css"

const SESSION_DRAG_TYPE = "application/x-picoclaw-session"

export type WorkbenchNavigationScope =
  "workspace" | "model" | "tools" | "channels" | "general"

interface WorkbenchNavigationProps {
  scope: WorkbenchNavigationScope
  onOpenWorkspace: () => void
  onCollapse: () => void
  onResize?: (width: number) => void
}

function splitGroupKey(group: string[]) {
  return [...group].sort().join("\u0000")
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

function handleSessionDragOver(event: React.DragEvent<HTMLElement>) {
  if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return
  event.preventDefault()
  event.dataTransfer.dropEffect = "move"
}

function sessionDragProps(
  id: string,
  onDrop: (sourceId: string, targetId: string, origin: HTMLElement) => void,
) {
  return {
    draggable: true,
    onDragStart(event: React.DragEvent<HTMLElement>) {
      event.dataTransfer.setData(SESSION_DRAG_TYPE, id)
      event.dataTransfer.effectAllowed = "move"
    },
    onDragOver: handleSessionDragOver,
    onDrop(event: React.DragEvent<HTMLElement>) {
      if (!event.dataTransfer.types.includes(SESSION_DRAG_TYPE)) return
      event.preventDefault()
      const sourceId = event.dataTransfer.getData(SESSION_DRAG_TYPE)
      if (sourceId) onDrop(sourceId, id, event.currentTarget)
    },
  }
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
  const [splitGroups, setSplitGroups] = useAtom(splitConversationsAtom)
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
  const [expandedSplitId, setExpandedSplitId] = React.useState<string | null>(
    null,
  )
  const [groupSourceId, setGroupSourceId] = React.useState<string | null>(null)
  const [groupError, setGroupError] = React.useState(false)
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
    onDeletedActiveSession: newChat,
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
  }, [activeSessionId, isWorkspace, latestMessageId, loadSessions])

  React.useEffect(() => {
    setSessionTitles(
      Object.fromEntries(sessions.map(({ id, title }) => [id, title])),
    )
  }, [sessions, setSessionTitles])

  React.useEffect(() => {
    const group = splitGroups.find((item) => item.includes(activeSessionId))
    if (group) setExpandedSplitId(splitGroupKey(group))
  }, [activeSessionId, splitGroups])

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

  const sessionById = React.useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions],
  )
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

  const splitGroupBySession = React.useMemo(() => {
    const lookup = new Map<
      string,
      { ids: string[]; sessions: SessionSummary[] }
    >()
    for (const ids of splitGroups) {
      const members = ids
        .map((id) => sessionById.get(id))
        .filter((session) => session !== undefined)
      const group = { ids, sessions: members }
      for (const member of members) lookup.set(member.id, group)
    }
    return lookup
  }, [sessionById, splitGroups])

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

  const groupSessions = (
    sourceId: string,
    targetId: string,
    origin: HTMLElement,
  ) => {
    if (!sessionById.has(sourceId)) return
    const nextGroups = mergeSplitConversations(splitGroups, sourceId, targetId)
    if (nextGroups === splitGroups) {
      setGroupError(true)
      return
    }
    setSplitGroups(nextGroups)
    setGroupError(false)
    setGroupSourceId(null)
    const group = nextGroups.find((item) => item.includes(targetId))
    if (group) setExpandedSplitId(splitGroupKey(group))
    openSession(targetId, origin)
    void navigate({ to: "/" })
    const navigation = origin.closest("nav")
    if (navigation) {
      window.requestAnimationFrame(() => {
        const rows =
          navigation.querySelectorAll<HTMLElement>("[data-session-id]")
        const row = Array.from(rows).find(
          (item) => item.dataset.sessionId === targetId,
        )
        row?.focus({ preventScroll: true })
      })
    }
  }

  const groupOrOpenSession = (origin: HTMLElement, id: string) => {
    if (groupSourceId) {
      groupSessions(groupSourceId, id, origin)
      return
    }
    openSession(id, origin)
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

  const renderSession = (session: SessionSummary, grouped: boolean) => {
    const { title, fullTitle, dateLabel } = getSessionLabel(session)
    const isCurrent = currentPath === "/" && session.id === activeSessionId
    const isGroupSource = groupSourceId === session.id
    return (
      <li className="pc-navigation-session" key={session.id}>
        <button
          type="button"
          className="pc-navigation-row pc-navigation-session-link"
          title={fullTitle}
          aria-label={dateLabel ? fullTitle : undefined}
          aria-current={isCurrent ? "page" : undefined}
          data-group-source={isGroupSource || undefined}
          data-session-id={session.id}
          onClick={(event) =>
            groupOrOpenSession(event.currentTarget, session.id)
          }
          {...sessionDragProps(session.id, groupSessions)}
        >
          <WorkbenchIcon name="drag-dot" className="pc-navigation-drag-icon" />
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
            <DropdownMenuItem
              onSelect={() => {
                setGroupSourceId(session.id)
                setGroupError(false)
              }}
            >
              {t("workbenchNavigation.groupConversation")}
            </DropdownMenuItem>
            {grouped && (
              <DropdownMenuItem
                onSelect={() =>
                  setSplitGroups((groups) =>
                    removeSplitConversation(groups, session.id),
                  )
                }
              >
                {t("workbenchNavigation.removeFromGroup")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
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
            <Popover open={searchOpen} onOpenChange={(open) => {
              if (open) setSearchOpen(true)
              else closeSearch()
            }}>
              <Tooltip open={searchHintOpen && !searchOpen} onOpenChange={setSearchHintOpen}>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      ref={searchTriggerRef}
                      className="pc-navigation-icon-button"
                      aria-label={t("workbenchNavigation.searchContent")}
                      aria-keyshortcuts="Control+Shift+F Meta+Shift+F"
                      title={searchOpen || searchHintOpen ? undefined : t("workbenchNavigation.searchContent")}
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
                  if (!searchJumpRef.current && !trigger?.closest("[inert]")) trigger?.focus({ preventScroll: true })
                  searchJumpRef.current = false
                }}
              >
                <div className="pc-navigation-search" role="search" aria-label={t("workbenchNavigation.searchContent")}>
                  <WorkbenchIcon name="search" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    name="conversation-query"
                    autoComplete="off"
                    value={sessionSearch.query}
                    onChange={(event) => sessionSearch.setQuery(event.target.value)}
                    placeholder={t("chat.searchPlaceholder")}
                    aria-label={t("workbenchNavigation.searchContent")}
                  />
                  <button type="button" className="pc-navigation-icon-button" aria-label={t("workbenchNavigation.closeSearch")} onClick={closeSearch}>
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
                    {(groupSourceId || groupError) && (
                      <div className="pc-navigation-group-note">
                        <p className="pc-navigation-note" role="status">
                          {groupError
                            ? t("workbenchNavigation.groupFailed")
                            : t("workbenchNavigation.groupTarget")}
                        </p>
                        <button
                          type="button"
                          className="pc-navigation-icon-button"
                          aria-label={t("common.cancel")}
                          onClick={() => {
                            setGroupSourceId(null)
                            setGroupError(false)
                          }}
                        >
                          <WorkbenchIcon name="close" />
                        </button>
                      </div>
                    )}
                    <ul
                      className="pc-navigation-list"
                      aria-label={t("workbenchNavigation.history")}
                    >
                      {sessions.map((session) => {
                        const group = splitGroupBySession.get(session.id)
                        if (!group) return renderSession(session, false)
                        if (group.sessions[0]?.id !== session.id) return null
                        const groupKey = splitGroupKey(group.ids)
                        const isCurrent =
                          currentPath === "/" &&
                          group.ids.includes(activeSessionId)
                        const representative = isCurrent
                          ? (sessionById.get(activeSessionId) ?? session)
                          : session
                        const { title, fullTitle } =
                          getSessionLabel(representative)
                        return (
                          <li key={groupKey}>
                            <Collapsible
                              open={expandedSplitId === groupKey}
                              onOpenChange={(open) =>
                                setExpandedSplitId(open ? groupKey : null)
                              }
                            >
                              <CollapsibleTrigger
                                className="pc-navigation-row pc-navigation-session-link pc-navigation-group"
                                title={fullTitle}
                                data-current={
                                  (isCurrent && expandedSplitId !== groupKey) ||
                                  undefined
                                }
                                {...sessionDragProps(session.id, groupSessions)}
                              >
                                <WorkbenchIcon
                                  name="drag-dot"
                                  className="pc-navigation-drag-icon"
                                />
                                <span className="pc-navigation-label">
                                  {title}
                                </span>
                                <SessionStatusIndicator
                                  isRunning={group.ids.some(isSessionRunning)}
                                  isUnread={group.ids.some((id) =>
                                    unreadSessionIds.has(id),
                                  )}
                                />
                                <span className="pc-navigation-count">
                                  {group.ids.length}
                                </span>
                                <WorkbenchIcon
                                  name="down"
                                  className="pc-navigation-chevron"
                                />
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <ul className="pc-navigation-list pc-navigation-children">
                                  {group.sessions.map((member) =>
                                    renderSession(member, true),
                                  )}
                                </ul>
                              </CollapsibleContent>
                            </Collapsible>
                          </li>
                        )
                      })}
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
        onDelete={handleDeleteSession}
        onDeleted={(id) => {
          clearConversationWork(id)
          if (groupSourceId === id) setGroupSourceId(null)
          setSplitGroups((groups) => removeSplitConversation(groups, id))
        }}
      />
    </div>
  )
}
