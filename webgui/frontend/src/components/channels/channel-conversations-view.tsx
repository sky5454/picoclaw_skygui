import { skipToken, useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useTranslation } from "react-i18next"

import {
  type ChannelConversation,
  getChannelConversation,
  getChannelConversations,
} from "@/api/channel-conversations"
import { getChannelDisplayName } from "@/components/channels/channel-display-name"
import { Button } from "@/components/ui/button"
import { WorkbenchIcon } from "@/components/workbench-icon"

export function ChannelConversationsView({
  channel,
  selection,
}: {
  channel: string
  selection?: string
}) {
  const { t, i18n } = useTranslation()
  const channelName = getChannelDisplayName({ name: channel }, t)
  const supported = channel === "weixin" || channel === "feishu"
  const list = useQuery({
    queryKey: ["channel-conversations", channel],
    queryFn: ({ signal }) => getChannelConversations(channel, signal),
    retry: false,
    enabled: supported,
  })
  const conversations = list.data?.conversations ?? []
  const selected = selection
    ? conversations.find((conversation) => conversation.id === selection)
    : conversations.length === 1
      ? conversations[0]
      : undefined
  const showConversationList =
    conversations.length > 1 || Boolean(selection && !selected)
  const history = useInfiniteQuery({
    queryKey: ["channel-conversations", channel, selected?.id],
    queryFn: selected
      ? ({ pageParam, signal }) =>
          getChannelConversation(channel, selected.id, pageParam, signal)
      : skipToken,
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next_before,
    retry: false,
    enabled: Boolean(selected),
  })
  const messages =
    history.data?.pages
      .slice()
      .reverse()
      .flatMap((page) => page.messages) ?? []
  const dateFormatter = new Intl.DateTimeFormat(
    i18n.resolvedLanguage || i18n.language,
    {
      dateStyle: "medium",
      timeStyle: "short",
    },
  )
  const formatDate = (value: string) => dateFormatter.format(new Date(value))
  const peerName = (conversation: ChannelConversation) =>
    conversation.peer || t("channelHistory.unknownPeer")
  const loading = list.isLoading || (Boolean(selected) && history.isLoading)
  const refresh = () => {
    void list.refetch()
    if (selected) void history.refetch()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">
            {t("channelHistory.title", { channel: channelName })}
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {t("channelHistory.readOnly")}
          </p>
        </div>
        {supported && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={list.isFetching || history.isFetching}
          >
            <WorkbenchIcon name="sync" />
            {t("channelHistory.refresh")}
          </Button>
        )}
      </div>
      <div className="mx-auto grid w-full max-w-6xl gap-6 px-4 py-5 sm:px-6">
        <div
          role="status"
          className="text-muted-foreground text-sm empty:sr-only"
        >
          {!supported
            ? t("channelHistory.unsupported")
            : list.isError || history.isError
              ? t("channelHistory.loadError")
              : loading
                ? t("channelHistory.loading")
                : list.data && !list.data.enabled
                  ? t("channelHistory.disabled")
                  : ""}
        </div>
        {list.data && !list.isError && (
          <>
            {conversations.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                {t("channelHistory.empty")}
              </p>
            ) : (
              <div
                className={
                  showConversationList
                    ? "grid items-start gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]"
                    : ""
                }
              >
                {showConversationList && (
                  <nav
                    aria-label={t("channelHistory.title", {
                      channel: channelName,
                    })}
                  >
                    <ul role="list" className="space-y-1">
                      {conversations.map((item) => (
                        <li key={item.id}>
                          <Link
                            to="/conversations/$channel"
                            params={{ channel }}
                            search={{ conversation: item.id }}
                            aria-current={
                              item.id === selected?.id ? "page" : undefined
                            }
                            className="hover:bg-muted focus-visible:ring-ring aria-[current=page]:bg-accent block min-h-11 rounded px-3 py-2 focus-visible:ring-2"
                          >
                            <span className="block text-sm font-medium break-all">
                              {peerName(item)}
                            </span>
                            <span className="text-muted-foreground block text-xs">
                              {item.agent && item.agent !== "main"
                                ? `${item.agent} · `
                                : ""}
                              <time dateTime={item.updated}>
                                {formatDate(item.updated)}
                              </time>
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}
                {selected ? (
                  <section
                    aria-labelledby="channel-conversation-peer"
                    className="min-w-0"
                  >
                    <h2
                      id="channel-conversation-peer"
                      className="mb-4 text-base font-medium break-all"
                    >
                      {peerName(selected)}
                    </h2>
                    {history.hasNextPage && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mb-3"
                        disabled={history.isFetchingNextPage}
                        onClick={() => void history.fetchNextPage()}
                      >
                        {t("channelHistory.earlier")}
                      </Button>
                    )}
                    {messages.length > 0 ? (
                      <ol role="list" className="space-y-3">
                        {messages.map((message) => (
                          <li
                            key={message.line}
                            className="border-border bg-card min-w-0 rounded-md border px-4 py-3"
                          >
                            <div className="text-muted-foreground mb-1 flex flex-wrap items-center gap-2 text-xs">
                              <span>{t(`channelHistory.${message.role}`)}</span>
                              {message.created_at && (
                                <time dateTime={message.created_at}>
                                  {formatDate(message.created_at)}
                                </time>
                              )}
                            </div>
                            {message.content && (
                              <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">
                                {message.content}
                              </p>
                            )}
                            {message.has_attachment && (
                              <p className="text-muted-foreground text-xs">
                                {t("channelHistory.attachment")}
                              </p>
                            )}
                          </li>
                        ))}
                      </ol>
                    ) : history.isSuccess ? (
                      <p className="text-muted-foreground text-sm">
                        {t("channelHistory.noMessages")}
                      </p>
                    ) : null}
                  </section>
                ) : (
                  <p className="text-muted-foreground px-3 py-2 text-sm">
                    {t(
                      selection
                        ? "channelHistory.missingSelection"
                        : "channelHistory.choose",
                    )}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
