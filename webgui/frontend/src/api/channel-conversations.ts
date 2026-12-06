import { launcherFetch } from "@/api/http"

export interface ChannelConversation {
  id: string
  peer?: string
  kind?: string
  agent?: string
  updated: string
}

export interface ChannelConversations {
  enabled: boolean
  conversations: ChannelConversation[]
}

interface ChannelMessage {
  line: number
  role: "user" | "assistant"
  content: string
  created_at?: string
  has_attachment?: boolean
}

export interface ChannelConversationPage {
  messages: ChannelMessage[]
  next_before?: number
}

async function request<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await launcherFetch(path, { signal })
  if (!response.ok)
    throw new Error(`Channel history request failed (${response.status})`)
  return response.json() as Promise<T>
}

function conversationPath(channel: string) {
  return `/api/channels/${encodeURIComponent(channel)}/conversations`
}

export function getChannelConversations(channel: string, signal: AbortSignal) {
  return request<ChannelConversations>(conversationPath(channel), signal)
}

export function getChannelConversation(
  channel: string,
  id: string,
  before: number | undefined,
  signal: AbortSignal,
) {
  const cursor = before === undefined ? "" : `?before=${before}`
  return request<ChannelConversationPage>(
    `${conversationPath(channel)}/${encodeURIComponent(id)}${cursor}`,
    signal,
  )
}
