import type { TFunction } from "i18next"
import { useAtomValue } from "jotai"
import { useEffect, useMemo, useState } from "react"

import {
  type SupportedChannel,
  getChannelConfig,
  getChannelsCatalog,
} from "@/api/channels"
import { getChannelDisplayName } from "@/components/channels/channel-display-name"
import { gatewayAtom } from "@/store/gateway"

const WORKSPACE_CHANNELS = ["weixin", "feishu"]

interface ChannelState {
  enabled?: boolean
  hasAllowList?: boolean
}

interface SidebarChannelNavItem extends ChannelState {
  name: string
  title: string
}

async function getWorkspaceChannelState(name: string): Promise<ChannelState> {
  try {
    const { config } = await getChannelConfig(name)
    return {
      enabled: typeof config.enabled === "boolean" ? config.enabled : undefined,
      hasAllowList:
        Array.isArray(config.allow_from) && config.allow_from.length > 0,
    }
  } catch {
    return {}
  }
}

export function useSidebarChannels({
  active,
  workspace,
  refreshKey,
  t,
}: {
  active: boolean
  workspace: boolean
  refreshKey: string
  t: TFunction
}) {
  const { status } = useAtomValue(gatewayAtom)
  const gatewayRunning = status === "running"
  const [catalog, setCatalog] = useState<SupportedChannel[] | null>(null)
  const [channelState, setChannelState] = useState<
    Record<string, ChannelState>
  >({})
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    if (!active) return
    let cancelled = false

    void getChannelsCatalog().then(
      async (nextCatalog) => {
        if (cancelled) return
        setCatalog(nextCatalog.channels)
        setLoadError(false)
        if (!workspace) return

        const pairs = await Promise.all(
          WORKSPACE_CHANNELS.filter((name) =>
            nextCatalog.channels.some((channel) => channel.name === name),
          ).map(
            async (name) =>
              [name, await getWorkspaceChannelState(name)] as const,
          ),
        )
        if (!cancelled) setChannelState(Object.fromEntries(pairs))
      },
      () => {
        if (cancelled) return
        setLoadError(true)
        setChannelState({})
      },
    )

    return () => {
      cancelled = true
    }
  }, [active, gatewayRunning, refreshKey, workspace])

  const channelItems = useMemo<SidebarChannelNavItem[]>(() => {
    if (!catalog) return []
    const channelItem = (channel: SupportedChannel) => ({
      name: channel.name,
      title: getChannelDisplayName(channel, t),
      ...channelState[channel.name],
    })

    if (workspace) {
      return WORKSPACE_CHANNELS.flatMap((name) =>
        catalog.filter((channel) => channel.name === name).map(channelItem),
      )
    }
    return catalog
      .map(channelItem)
      .sort((a, b) => a.title.localeCompare(b.title))
  }, [catalog, channelState, t, workspace])

  return { channelItems, isLoading: catalog === null && !loadError, loadError }
}
