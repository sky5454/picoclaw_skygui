import { useTranslation } from "react-i18next"

import { postLauncherDashboardLogout } from "@/api/launcher-auth"
import type { ToolbarWorkspace } from "@/components/workbench/shell-types"
import { teardownChatStore } from "@/features/chat/controller"
import { clearStoredSessionId } from "@/features/chat/state"
import { useGateway } from "@/hooks/use-gateway"

async function logout() {
  if (!(await postLauncherDashboardLogout())) return false
  teardownChatStore()
  clearStoredSessionId()
  globalThis.location.assign("/launcher-login")
  return true
}

export function useWorkbenchToolbar(openSearch: () => void): ToolbarWorkspace {
  const { t } = useTranslation()
  const gateway = useGateway()
  const running = gateway.state === "running"
  const starting = gateway.state === "starting"
  const stopping = gateway.state === "stopping"
  const restarting = gateway.state === "restarting"
  const pending = gateway.loading || starting || stopping || restarting
  const label = running
    ? t("header.gateway.action.stop")
    : stopping
      ? t("header.gateway.status.stopping")
      : restarting
        ? t("header.gateway.status.restarting")
        : starting
          ? t("header.gateway.status.starting")
          : t("header.gateway.action.start")
  const blockReason = !gateway.canStart ? gateway.startReason : undefined

  return {
    labels: {
      search: t("commandPalette.title"),
      fullscreen: t("workbenchShell.fullscreen"),
      exitFullscreen: t("workbenchShell.exitFullscreen"),
      docs: t("tour.docs.title"),
      github: t("header.github"),
      more: t("workbenchShell.moreActions"),
      cancel: t("common.cancel"),
      stopTitle: t("header.gateway.stopDialog.title"),
      stopDescription: t("header.gateway.stopDialog.description"),
      stopConfirm: t("header.gateway.stopDialog.confirm"),
      logout: t("header.logout.tooltip"),
      logoutDescription: t("header.logout.description"),
      logoutConfirm: t("header.logout.confirm"),
      logoutPending: t("workbenchNavigation.loggingOut"),
      logoutFailed: t("workbenchNavigation.logoutFailed"),
    },
    gateway: {
      label,
      detail: gateway.error || blockReason || label,
      stateLabel: t(`header.gateway.status.${gateway.state}`),
      attention:
        gateway.state === "error" ||
        Boolean(gateway.error || (!running && blockReason)),
      icon: pending ? "loading" : running ? "poweroff" : "play-arrow",
      disabled: pending || (!running && !gateway.canStart),
      running,
      restartLabel: t("header.gateway.action.restart"),
      restartDetail:
        gateway.error || blockReason || t("header.gateway.restartRequired"),
      restartRequired: gateway.restartRequired,
      restartDisabled: pending || !running || !gateway.canStart,
      start: gateway.start,
      stop: gateway.stop,
      restart: gateway.restart,
    },
    openSearch,
    logout,
  }
}
