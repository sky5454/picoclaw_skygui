import { useNavigate, useRouterState } from "@tanstack/react-router"
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { Toaster } from "sonner"
import { createApp, shallowReactive } from "vue"

import { WorkbenchNavigation } from "@/components/app-sidebar"
import { useWorkbenchToolbar } from "@/components/app-sidebar-controls"
import { getChannelDisplayName } from "@/components/channels/channel-display-name"
import { CommandPalette } from "@/components/command-palette"
import { TourGuide } from "@/components/tour/tour-guide"
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useWorkbenchPreferences } from "@/components/workbench-preferences"
import type {
  ShellPortals,
  ShellState,
  WorkbenchScope,
} from "@/components/workbench/shell-types"
import WorkbenchShell from "@/components/workbench/workbench-shell.vue"

const paths = {
  workspace: "/",
  model: "/models",
  tools: "/agent/hub",
  channels: "/channels",
  general: "/config",
} as const
function routeScope(path: string): WorkbenchScope {
  if (path.startsWith("/channels")) return "channels"
  if (path === "/models" || path === "/credentials") return "model"
  if (path.startsWith("/agent")) return "tools"
  if (path.startsWith("/config") || path === "/logs") return "general"
  return "workspace"
}

function WorkspaceFrame({ children }: { children: ReactNode }) {
  const parent = useRef<HTMLDivElement>(null)
  const [slots, setSlots] = useState<ShellPortals | null>(null)
  const [width, setWidth] = useState<number>()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  })
  const scope = routeScope(pathname)
  const navigate = useNavigate()
  const sidebar = useSidebar()
  const { t, i18n } = useTranslation()
  const preferences = useWorkbenchPreferences()
  const showNav = (show: boolean) =>
    sidebar.isMobile ? sidebar.setOpenMobile(show) : sidebar.setOpen(show)
  const go = (next: WorkbenchScope) => {
    showNav(true)
    void navigate({ to: paths[next] })
  }

  const toolbar = useWorkbenchToolbar(() => setPaletteOpen(true))

  const navigationOpen = sidebar.isMobile ? sidebar.openMobile : sidebar.open
  const labels = {
    workspace: t("workbenchNavigation.scope.workspace"),
    model: t("workbenchNavigation.scope.model"),
    tools: t("workbenchNavigation.scope.tools"),
    channels: t("workbenchNavigation.scope.channels"),
    general: t("workbenchNavigation.scope.general"),
    navigation: t("workbenchNavigation.label"),
    location: t("workbenchShell.location"),
    skip: t("workbenchShell.skip"),
    toggle: t(
      navigationOpen
        ? "workbenchNavigation.collapse"
        : "workbenchNavigation.expand",
    ),
  }
  const leaf = pathname.split("/").filter(Boolean).at(-1) || ""
  const page = pathname.startsWith("/conversations/")
    ? t("channelHistory.title", {
        channel: getChannelDisplayName({ name: leaf }, t),
      })
    : scope === "workspace"
      ? t("navigation.chat")
      : scope === "channels" && leaf !== "channels"
        ? getChannelDisplayName({ name: leaf }, t)
        : leaf === "raw"
          ? t("workbenchNavigation.rawConfig")
          : t(`navigation.${leaf}`, { defaultValue: labels[scope] })
  const state: ShellState = {
    scope,
    labels,
    page,
    language: i18n.resolvedLanguage || i18n.language || "en",
    open: navigationOpen,
    overlay: sidebar.isMobile,
    toolbar,
    preferences,
    navigate: go,
    toggle: sidebar.toggleSidebar,
    dismiss: () => showNav(false),
  }
  const [shell] = useState(() => shallowReactive<ShellState>(state))
  useLayoutEffect(() => {
    Object.assign(shell, state)
  })
  useLayoutEffect(() => {
    if (!parent.current) return
    const app = createApp(WorkbenchShell, { shell, ready: setSlots })
    app.mount(parent.current)
    return () => app.unmount()
  }, [shell])

  return (
    <>
      <div
        ref={parent}
        className="pc-shell-root"
        style={
          width === undefined
            ? undefined
            : ({ "--pc-nav-width": `${width}px` } as CSSProperties)
        }
      />
      {slots && (
        <>
          {createPortal(
            <WorkbenchNavigation
              scope={scope}
              onOpenWorkspace={() => go("workspace")}
              onCollapse={() => showNav(false)}
              onResize={setWidth}
            />,
            slots.navigation,
          )}
          {createPortal(children, slots.main)}
        </>
      )}
      <Toaster position="bottom-center" theme={preferences.theme} />
      <TourGuide />
      <CommandPalette open={paletteOpen} setOpen={setPaletteOpen} />
    </>
  )
}

export function AppLayout({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <SidebarProvider className="flex h-dvh min-h-0 overflow-hidden">
        <WorkspaceFrame>{children}</WorkspaceFrame>
      </SidebarProvider>
    </TooltipProvider>
  )
}
