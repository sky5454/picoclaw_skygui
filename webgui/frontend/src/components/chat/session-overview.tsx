import { useMemo } from "react"
import { useTranslation } from "react-i18next"

import {
  type WebSnapshot,
  summarizeSessionActivity,
} from "@/components/chat/session-overview-data"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { formatMessageTime } from "@/hooks/use-pico-chat"
import type { ChatMessage } from "@/store/chat"

interface LinkedConversation {
  id: string
  title: string
}

interface SessionOverviewProps {
  messages: readonly ChatMessage[]
  relatedSessions: readonly LinkedConversation[]
  status: string
  loading: boolean
  onOpenFile: (path: string) => void
  onOpenConversation: (id: string) => void
  onOpenAgent: () => void
  onOpenWeb: (snapshot: WebSnapshot) => void
  onJumpToActivity: (messageId: string, toolIndex?: number) => void
}

const INITIAL_ROWS = 4

export function SessionOverview({
  messages,
  relatedSessions,
  status,
  loading,
  onOpenFile,
  onOpenConversation,
  onOpenAgent,
  onOpenWeb,
  onJumpToActivity,
}: SessionOverviewProps) {
  const { t } = useTranslation()
  const { files, snapshots, tools, latestModel, latestReasoningId } = useMemo(
    () => summarizeSessionActivity(messages),
    [messages],
  )

  if (loading) {
    return (
      <p className="pc-chat-context__notice" role="status">
        {t("chat.workspace.loading")}
      </p>
    )
  }

  if (!messages.length && !relatedSessions.length) {
    return (
      <p className="pc-chat-context__notice">
        {t("chat.workspace.emptyOverview")}
      </p>
    )
  }

  const renderFile = ({ path, name }: (typeof files)[number]) => (
    <li key={path}>
      <button
        type="button"
        className="pc-chat-context__row"
        data-chat-context-file={path}
        onClick={() => onOpenFile(path)}
        title={path}
      >
        <WorkbenchIcon name="file" />
        <code translate="no">{name}</code>
        <WorkbenchIcon name="right" className="pc-chat-context__arrow" />
      </button>
    </li>
  )
  const renderTool = ({
    messageId,
    toolIndex,
    name,
    detail,
    timestamp,
  }: (typeof tools)[number]) => (
    <li key={`${messageId}-${toolIndex}`}>
      <button
        type="button"
        className="pc-chat-context__row"
        onClick={() => onJumpToActivity(messageId, toolIndex)}
      >
        <WorkbenchIcon name="code" />
        <span className="pc-chat-context__tool">
          {name ? (
            <code translate="no">{name}</code>
          ) : (
            <span>{t("chat.toolLabel")}</span>
          )}
          {detail && (
            <>
              {" "}
              <small translate="no" title={detail}>
                {detail}
              </small>
            </>
          )}
        </span>
        {timestamp !== "" && (
          <>
            {" "}
            <small>{formatMessageTime(timestamp)}</small>
          </>
        )}
        <WorkbenchIcon name="right" className="pc-chat-context__arrow" />
      </button>
    </li>
  )

  return (
    <div className="pc-chat-context__blocks">
      {files.length > 0 && (
        <section>
          <h3>{t("chat.workspace.files")}</h3>
          <ul>{files.slice(0, INITIAL_ROWS).map(renderFile)}</ul>
          {files.length > INITIAL_ROWS && (
            <details>
              <summary>{t("chat.workspace.moreFiles")}</summary>
              <ul>{files.slice(INITIAL_ROWS).map(renderFile)}</ul>
            </details>
          )}
        </section>
      )}
      {relatedSessions.length > 0 && (
        <section>
          <h3>{t("chat.workspace.relatedChats")}</h3>
          <ul>
            {relatedSessions.map(({ id, title }) => (
              <li key={id}>
                <button
                  type="button"
                  className="pc-chat-context__row"
                  onClick={() => onOpenConversation(id)}
                >
                  <WorkbenchIcon name="message" />
                  <span>{title}</span>
                  <WorkbenchIcon
                    name="right"
                    className="pc-chat-context__arrow"
                  />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(latestModel || latestReasoningId || tools.length > 0) && (
        <section>
          <h3>{t("chat.workspace.agent")}</h3>
          <button
            type="button"
            className="pc-chat-context__row"
            onClick={onOpenAgent}
          >
            <WorkbenchIcon name="mind-mapping" />
            <span translate={latestModel ? "no" : undefined}>
              {latestModel ?? t("sessionInspector.agent")}
            </span>{" "}
            <small>{status}</small>
            <WorkbenchIcon name="right" className="pc-chat-context__arrow" />
          </button>
        </section>
      )}
      {tools.length > 0 && (
        <section>
          <h3>{t("chat.workspace.execution")}</h3>
          <ul>{tools.slice(0, INITIAL_ROWS).map(renderTool)}</ul>
          {tools.length > INITIAL_ROWS && (
            <details>
              <summary>{t("chat.workspace.moreTools")}</summary>
              <ul>{tools.slice(INITIAL_ROWS).map(renderTool)}</ul>
            </details>
          )}
        </section>
      )}
      {snapshots.length > 0 && (
        <section>
          <h3>{t("sessionInspector.web")}</h3>
          <ul>
            {snapshots.map((snapshot) => (
              <li key={snapshot.key}>
                <button
                  type="button"
                  className="pc-chat-context__row"
                  onClick={() => onOpenWeb(snapshot)}
                >
                  <WorkbenchIcon name="link" />
                  <span title={snapshot.source}>{snapshot.title}</span>
                  <WorkbenchIcon
                    name="right"
                    className="pc-chat-context__arrow"
                  />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!files.length &&
        !tools.length &&
        !relatedSessions.length &&
        !latestModel &&
        !latestReasoningId && (
          <p className="pc-chat-context__notice">
            {t("chat.workspace.emptyOverview")}
          </p>
        )}
    </div>
  )
}
