import { createFileRoute } from "@tanstack/react-router"

import { ChannelConversationsView } from "@/components/channels/channel-conversations-view"

export const Route = createFileRoute("/conversations/$channel")({
  validateSearch: (search: Record<string, unknown>) => ({
    conversation:
      typeof search.conversation === "string" ? search.conversation : undefined,
  }),
  component: ChannelConversationsRoute,
})

function ChannelConversationsRoute() {
  const { channel } = Route.useParams()
  const { conversation } = Route.useSearch()
  return <ChannelConversationsView channel={channel} selection={conversation} />
}
