import { useAtomValue } from "jotai"
import { type FormEvent, useEffect, useId, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import type { InspectorView } from "@/components/chat/session-inspector-state"
import { summarizeSessionActivity } from "@/components/chat/session-overview-data"
import { WorkbenchIcon } from "@/components/workbench-icon"
import {
  sendSplitChatMessage,
  splitReplySessionsAtom,
} from "@/features/chat/controller"
import {
  conversationDraftsAtom,
  getConversationDraft,
  updateConversationDraft,
} from "@/features/chat/conversation-work"
import {
  type SessionHistoryPage,
  loadSessionMessages,
  mergeHistoryMessages,
} from "@/features/chat/history"
import { clearsConversationHistory } from "@/features/chat/slash-commands"
import { formatDuration } from "@/features/chat/usage"
import { formatMessageTime } from "@/hooks/use-pico-chat"
import { type ChatMessage, splitSessionStatesAtom } from "@/store/chat"

import "./session-inspector.css"

interface InspectorProps {
  view: InspectorView
  messages: readonly ChatMessage[]
  onOpenMain: (id: string) => void
  onJumpToActivity: (messageId: string, toolIndex?: number) => void
}

export function SessionInspector({
  view,
  messages,
  onOpenMain,
  onJumpToActivity,
}: InspectorProps) {
  const { t } = useTranslation()
  if (view.kind === "conversation") {
    return (
      <RelatedConversation key={view.id} {...view} onOpenMain={onOpenMain} />
    )
  }
  if (view.kind === "web") {
    const { source, text, title } = view.snapshot
    return (
      <div className="pc-inspector__scroll" data-chat-inspector="web">
        <h3>{title}</h3>
        {source && (
          <a
            className="pc-inspector__action"
            href={source}
            target="_blank"
            rel="noopener noreferrer"
          >
            <WorkbenchIcon name="link" />
            {t("sessionInspector.openSource")}
          </a>
        )}
        <pre className="pc-inspector__text">{text}</pre>
      </div>
    )
  }
  return (
    <AgentInspector messages={messages} onJumpToActivity={onJumpToActivity} />
  )
}

function AgentInspector({
  messages,
  onJumpToActivity,
}: Pick<InspectorProps, "messages" | "onJumpToActivity">) {
  const { t } = useTranslation()
  const { latestModel, latestReasoningId, tools } =
    summarizeSessionActivity(messages)
  const latestUsage = [...messages]
    .reverse()
    .find(
      (message) =>
        message.role === "assistant" &&
        (!message.kind || message.kind === "normal"),
    )?.usage
  const durations = [
    ["elapsed", latestUsage?.elapsed_ms],
    ["modelTime", latestUsage?.duration_ms],
    ["toolTime", latestUsage?.tool_duration_ms],
  ] as const
  return (
    <section className="pc-inspector__scroll" data-chat-inspector="agent">
      <h3>{t("sessionInspector.agent")}</h3>
      {(latestModel || durations.some(([, value]) => value !== undefined)) && (
        <dl className="pc-inspector__metrics">
          {latestModel && (
            <div>
              <dt>{t("sessionInspector.model")}</dt>
              <dd>
                <code>{latestModel}</code>
              </dd>
            </div>
          )}
          {durations.map(([key, value]) =>
            value === undefined ? null : (
              <div key={key}>
                <dt>{t(`sessionInspector.${key}`)}</dt>
                <dd>{formatDuration(value)}</dd>
              </div>
            ),
          )}
        </dl>
      )}
      {latestReasoningId && (
        <button
          type="button"
          className="pc-inspector__action"
          onClick={() => onJumpToActivity(latestReasoningId)}
        >
          <WorkbenchIcon name="mind-mapping" />
          {t("sessionInspector.openReasoning")}
        </button>
      )}
      {tools.length > 0 ? (
        <>
          <h4>{t("sessionInspector.timeline")}</h4>
          <ol className="pc-inspector__timeline">
            {[...tools]
              .reverse()
              .map(({ messageId, toolIndex, name, timestamp, detail }) => (
                <li key={`${messageId}-${toolIndex}`}>
                  <button
                    type="button"
                    className="pc-chat-context__row"
                    onClick={() => onJumpToActivity(messageId, toolIndex)}
                  >
                    <WorkbenchIcon name="code" />
                    <span className="pc-chat-context__tool">
                      <code>{name ?? t("chat.toolLabel")}</code>
                      {detail && <small>{detail}</small>}
                    </span>
                    {timestamp !== "" && (
                      <small>{formatMessageTime(timestamp)}</small>
                    )}
                    <WorkbenchIcon
                      name="right"
                      className="pc-chat-context__arrow"
                    />
                  </button>
                </li>
              ))}
          </ol>
        </>
      ) : (
        !latestModel &&
        !latestReasoningId && <p>{t("chat.workspace.emptyOverview")}</p>
      )}
    </section>
  )
}

function RelatedConversation({
  id,
  title,
  grouped,
  onOpenMain,
}: Extract<InspectorView, { kind: "conversation" }> &
  Pick<InspectorProps, "onOpenMain">) {
  const { t } = useTranslation()
  const inputId = useId()
  const attachmentNoticeId = useId()
  const splitStates = useAtomValue(splitSessionStatesAtom)
  const live = grouped ? splitStates[id] : undefined
  const hasLiveHistory = Boolean(live)
  const ready = useAtomValue(splitReplySessionsAtom).has(id)
  const draft = useAtomValue(conversationDraftsAtom).get(id)
  const hasAttachments = (draft?.attachments.length ?? 0) > 0
  const scroller = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const [history, setHistory] = useState<SessionHistoryPage>()
  const [earlierHistory, setEarlierHistory] = useState<SessionHistoryPage>()
  const [historyError, setHistoryError] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [sendError, setSendError] = useState(false)
  const currentMessages = live?.messages ?? history?.messages ?? []
  const messages = earlierHistory
    ? mergeHistoryMessages(earlierHistory.messages, currentMessages)
    : currentMessages
  const oldestStart =
    earlierHistory?.start ?? live?.historyStart ?? history?.start ?? 0

  useEffect(() => {
    // A managed split socket hydrates and reconciles its own transcript. A
    // second current-page snapshot can race that socket and repeat a reply.
    if (hasLiveHistory) return
    let current = true
    void loadSessionMessages(id)
      .then((page) => {
        if (current) setHistory(page)
      })
      .catch(() => {
        if (current) setHistoryError(true)
      })
    return () => {
      current = false
    }
  }, [hasLiveHistory, id])

  useEffect(() => {
    const element = scroller.current
    if (element && followLatest.current)
      element.scrollTop = element.scrollHeight
  }, [history, live?.messages, live?.isTyping])

  async function loadEarlier() {
    if (!oldestStart || loadingOlder) return
    setLoadingOlder(true)
    setHistoryError(false)
    followLatest.current = false
    try {
      const older = await loadSessionMessages(id, oldestStart)
      setEarlierHistory((page) => ({
        ...older,
        messages: mergeHistoryMessages(older.messages, page?.messages ?? []),
      }))
    } catch {
      setHistoryError(true)
    } finally {
      setLoadingOlder(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const { input, attachments } = getConversationDraft(id)
    if (!input.trim() || attachments.length || !ready || live?.isTyping) return
    if (!sendSplitChatMessage(id, input)) {
      setSendError(true)
      return
    }
    followLatest.current = true
    if (clearsConversationHistory(input.trim())) {
      setHistory(undefined)
      setEarlierHistory(undefined)
    }
    updateConversationDraft(id, (current) => ({ ...current, input: "" }))
    setSendError(false)
  }

  return (
    <section
      className="pc-inspector__conversation"
      data-chat-inspector="conversation"
    >
      <div className="pc-inspector__conversation-head">
        <h3 title={title}>{title}</h3>
        <button
          type="button"
          className="pc-inspector__action"
          onClick={() => onOpenMain(id)}
        >
          <WorkbenchIcon name="right" />
          {t("sessionInspector.openMain")}
        </button>
      </div>
      <div
        className="pc-inspector__scroll"
        ref={scroller}
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
          followLatest.current = scrollHeight - scrollTop - clientHeight < 48
        }}
      >
        {oldestStart > 0 && (
          <button
            className="pc-inspector__action"
            type="button"
            onClick={() => void loadEarlier()}
            disabled={loadingOlder}
          >
            {loadingOlder
              ? t("chat.workspace.loading")
              : t("sessionInspector.earlier")}
          </button>
        )}
        {historyError && (
          <p role="alert">{t("sessionInspector.historyError")}</p>
        )}
        {messages.length > 0 ? (
          <ol className="pc-inspector__transcript">
            {messages
              .filter((message) => !message.control)
              .map((message) => (
                <li key={message.id} data-role={message.role} data-inspector-message-id={message.id}>
                  <span className="pc-inspector__author">
                    {t(
                      message.role === "user"
                        ? "sessionInspector.you"
                        : "sessionInspector.assistant",
                    )}
                  </span>
                  {message.kind === "thought" ? (
                    <details>
                      <summary>{t("chat.reasoningLabel")}</summary>
                      <p>{message.content}</p>
                    </details>
                  ) : message.kind === "tool_calls" ? (
                    <details>
                      <summary>{t("chat.workspace.execution")}</summary>
                      <ul>
                        {message.toolCalls?.map((call, index) => (
                          <li key={call.id ?? index}>
                            <code>{call.function?.name}</code>
                            {call.output && (
                              <pre className="pc-inspector__text">
                                {call.output}
                              </pre>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <p>{message.content}</p>
                  )}
                  {message.attachments?.length ? (
                    <ul>
                      {message.attachments.map((attachment, index) => (
                        <li key={index}>
                          {attachment.filename ??
                            t("sessionInspector.attachment")}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
          </ol>
        ) : (
          !historyError && (
            <p role="status">
              {history || live
                ? t("sessionInspector.emptyHistory")
                : t("chat.workspace.loading")}
            </p>
          )
        )}
        {live?.isTyping && (
          <p role="status">{t("sessionInspector.responding")}</p>
        )}
      </div>
      {grouped ? (
        <form className="pc-inspector__composer" onSubmit={submit}>
          <label className="sr-only" htmlFor={inputId}>
            {t("sessionInspector.reply")}
          </label>
          <textarea
            id={inputId}
            name="side-reply"
            autoComplete="off"
            rows={2}
            value={draft?.input ?? ""}
            aria-describedby={hasAttachments ? attachmentNoticeId : undefined}
            placeholder={t("sessionInspector.placeholder")}
            onChange={(event) => {
              const input = event.target.value
              updateConversationDraft(id, (current) => ({ ...current, input }))
              setSendError(false)
            }}
            onKeyDown={(event) => {
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229
              )
                return
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }}
          />
          {hasAttachments && (
            <p id={attachmentNoticeId}>
              {t("sessionInspector.sendAttachmentsMain")}
            </p>
          )}
          <button
            type="submit"
            className="pc-inspector__action"
            disabled={
              !draft?.input.trim() || hasAttachments || !ready || live?.isTyping
            }
          >
            {t("sessionInspector.send")}
          </button>
          {sendError && <p role="alert">{t("sessionInspector.sendError")}</p>}
          {!ready && <p role="status">{t("sessionInspector.disconnected")}</p>}
        </form>
      ) : (
        <p className="pc-inspector__read-only">
          {t("sessionInspector.readOnly")}
        </p>
      )}
    </section>
  )
}
