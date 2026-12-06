import { Link } from "@tanstack/react-router"
import { useId } from "react"
import { useTranslation } from "react-i18next"

import type { WorkbenchNavigationScope } from "@/components/app-sidebar"
import { WorkbenchIcon } from "@/components/workbench-icon"

const settingsPages = {
  model: [
    { path: "/models", title: "navigation.models", icon: "apps" },
    { path: "/credentials", title: "navigation.credentials", icon: "safe" },
  ],
  tools: [
    { path: "/agent/hub", title: "navigation.hub", icon: "search" },
    { path: "/agent/skills", title: "navigation.skills", icon: "apps" },
    { path: "/agent/tools", title: "navigation.tools", icon: "tool" },
    {
      path: "/agent/subagents",
      title: "navigation.subagents",
      icon: "user-group",
    },
    { path: "/agent/mcp", title: "navigation.mcp", icon: "link" },
    { path: "/agent/cron", title: "navigation.cron", icon: "clock-circle" },
  ],
  general: [
    { path: "/config", title: "navigation.config", icon: "settings" },
    {
      path: "/config/raw",
      title: "workbenchNavigation.rawConfig",
      icon: "code",
    },
    { path: "/logs", title: "navigation.logs", icon: "list" },
  ],
} as const

export function WorkbenchSettingsNavigation({
  scope,
  currentPath,
  channelItems,
  isLoading,
  loadError,
  onNavigate,
}: {
  scope: WorkbenchNavigationScope
  currentPath: string
  channelItems: {
    name: string
    title: string
    enabled?: boolean
    hasAllowList?: boolean
  }[]
  isLoading: boolean
  loadError: boolean
  onNavigate: (origin: HTMLElement) => void
}) {
  const { t } = useTranslation()
  const channelStateId = useId()

  if (scope !== "workspace" && scope !== "channels") {
    return (
      <ul className="pc-navigation-list pc-navigation-settings">
        {settingsPages[scope].map(({ path, title, icon }) => (
          <li key={path}>
            <Link
              to={path}
              activeOptions={{ exact: true }}
              className="pc-navigation-row"
              aria-current={currentPath === path ? "page" : undefined}
              data-tour={path === "/models" ? "models-page-link" : undefined}
              onClick={(event) => onNavigate(event.currentTarget)}
            >
              <WorkbenchIcon name={icon} />
              <span className="pc-navigation-label">{t(title)}</span>
            </Link>
          </li>
        ))}
      </ul>
    )
  }

  const isWorkspace = scope === "workspace"
  return (
    <ul className="pc-navigation-list pc-navigation-settings">
      {channelItems.map(({ name, title, enabled }) => {
        const icon =
          name === "weixin" || name === "wecom"
            ? "wechat"
            : name === "feishu"
              ? "lark-color"
              : "link"
        const configLabel =
          enabled === undefined
            ? t("workbenchNavigation.channelUnknown")
            : enabled
              ? t("workbenchNavigation.channelEnabled")
              : t("workbenchNavigation.channelDisabled")
        if (name === "weixin" || name === "feishu") {
          const settingsLabel = t("channelHistory.settings", { channel: title })
          const stateId = isWorkspace ? `${channelStateId}-${name}` : undefined
          return (
            <li key={name} className="flex min-w-0 items-center gap-1">
              <Link
                to="/conversations/$channel"
                params={{ channel: name }}
                search={{ conversation: undefined }}
                activeOptions={{ exact: true, includeSearch: false }}
                className="pc-navigation-row"
                aria-label={t("channelHistory.title", { channel: title })}
                aria-describedby={stateId}
                data-workspace-channel={isWorkspace || undefined}
                onClick={(event) => onNavigate(event.currentTarget)}
              >
                <WorkbenchIcon name={icon} />
                <span className="pc-navigation-label">{title}</span>
                {isWorkspace && (
                  <small id={stateId} className="pc-navigation-channel-state">
                    {configLabel}
                  </small>
                )}
              </Link>
              <Link
                to="/channels/$name"
                params={{ name }}
                activeOptions={{ exact: true }}
                className="pc-navigation-icon-button aria-[current=page]:bg-accent shrink-0"
                title={settingsLabel}
                aria-label={settingsLabel}
                onClick={(event) => onNavigate(event.currentTarget)}
              >
                <WorkbenchIcon name="tool" />
              </Link>
            </li>
          )
        }
        return (
          <li key={name}>
            <Link
              to="/channels/$name"
              params={{ name }}
              activeOptions={{ exact: true }}
              className="pc-navigation-row"
              data-workspace-channel={isWorkspace || undefined}
              onClick={(event) => onNavigate(event.currentTarget)}
              aria-current={
                currentPath === `/channels/${name}` ? "page" : undefined
              }
            >
              <WorkbenchIcon name={icon} />
              <span className="pc-navigation-label">{title}</span>
              {isWorkspace && (
                <small className="pc-navigation-channel-state">
                  {configLabel}
                </small>
              )}
            </Link>
          </li>
        )
      })}
      {loadError && (
        <li className="pc-navigation-note" role="status">
          {t("workbenchNavigation.channelsUnavailable")}
        </li>
      )}
      {channelItems.length === 0 && !loadError && (
        <li className="pc-navigation-note" role="status">
          {isLoading
            ? t("chat.loadingMore")
            : t("workbenchNavigation.noChannels")}
        </li>
      )}
    </ul>
  )
}
