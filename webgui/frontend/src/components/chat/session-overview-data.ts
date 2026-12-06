import type { ChatMessage, ChatToolCall } from "@/store/chat"

const fileTools = new Set([
  "read_file",
  "read_file_lines",
  "write_file",
  "edit_file",
  "append_file",
])

function toolArguments(toolCall: ChatToolCall): Record<string, unknown> {
  try {
    const args: unknown = JSON.parse(
      toolCall.function?.arguments ?? toolCall.input ?? "",
    )
    return args && typeof args === "object" && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" ? value.trim() || undefined : undefined
}

export interface WebSnapshot {
  key: string
  title: string
  source?: string
  text: string
}

function webSource(value: unknown): URL | undefined {
  if (typeof value !== "string") return undefined
  try {
    const url = new URL(value)
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    )
      return url
  } catch {
    return undefined
  }
  return undefined
}

export function toolArgumentPath(toolCall: ChatToolCall): string | undefined {
  return nonEmptyText(toolArguments(toolCall).path)
}

export function summarizeSessionActivity(messages: readonly ChatMessage[]) {
  const files = new Map<string, string>()
  const snapshots: WebSnapshot[] = []
  const tools: Array<{
    messageId: string
    toolIndex: number
    name?: string
    detail?: string
    timestamp: ChatMessage["timestamp"]
  }> = []
  let latestReasoningId: string | undefined
  let latestModel: string | undefined

  for (const message of messages) {
    if (message.role !== "assistant") continue
    if (message.modelName) latestModel = message.modelName
    if (message.kind === "thought" && message.content.trim()) {
      latestReasoningId = message.id
    }

    if (message.kind !== "tool_calls") continue
    message.toolCalls?.forEach((toolCall, toolIndex) => {
      const name = toolCall.function?.name?.trim() || undefined
      const args = toolArguments(toolCall)
      const webOutput =
        name === "web_fetch" ? nonEmptyText(toolCall.output) : undefined
      if (webOutput) {
        const source = webSource(args.url)
        snapshots.push({
          key: `${message.id}-${toolIndex}`,
          title: source?.hostname ?? "web_fetch",
          source: source?.href,
          text: webOutput,
        })
      }
      const path =
        name && fileTools.has(name) ? nonEmptyText(args.path) : undefined
      if (path) {
        files.delete(path)
        files.set(path, path.split(/[\\/]/).at(-1) || path)
      }
      tools.push({
        messageId: message.id,
        toolIndex,
        name,
        detail: nonEmptyText(args.command) ?? path ?? nonEmptyText(args.action),
        timestamp: message.timestamp,
      })
    })
  }

  return {
    files: Array.from(files, ([path, name]) => ({ path, name })).reverse(),
    tools: tools.reverse(),
    snapshots: snapshots.reverse(),
    latestModel,
    latestReasoningId,
  }
}
