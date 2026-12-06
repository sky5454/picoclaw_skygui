import { describe, expect, it } from "vitest"

import type { ChatMessage } from "@/store/chat"

import { summarizeSessionActivity } from "./session-overview-data"

describe("session activity", () => {
  it("uses real tool records for files and anchors, and keeps the latest model reasoning", () => {
    const messages: ChatMessage[] = [
      {
        id: "thought-1",
        role: "assistant",
        kind: "thought",
        content: "First reasoning",
        timestamp: 1,
      },
      {
        id: "calls-1",
        role: "assistant",
        content: "",
        timestamp: 2,
        kind: "tool_calls",
        toolCalls: [
          {
            function: {
              name: "read_file",
              arguments: JSON.stringify({ path: "G:\\work\\sample.go" }),
            },
          },
          {
            function: {
              name: "tool_with_unrelated_path",
              arguments: '{"path":"/folder"}',
            },
          },
          { function: { name: "write_file", arguments: "{invalid" } },
        ],
      },
      {
        id: "calls-2",
        role: "assistant",
        content: "",
        timestamp: 3,
        kind: "tool_calls",
        toolCalls: [
          {
            function: {
              name: "edit_file",
              arguments: JSON.stringify({ path: "G:\\work\\sample.go" }),
            },
          },
        ],
      },
      {
        id: "thought-2",
        role: "assistant",
        kind: "thought",
        content: "Latest reasoning",
        timestamp: 4,
      },
      {
        id: "thought-3",
        role: "assistant",
        kind: "thought",
        content: " ",
        timestamp: 5,
      },
      {
        id: "final",
        role: "assistant",
        modelName: "actual-model",
        content: "Final reply",
        timestamp: 6,
      },
    ]

    expect(summarizeSessionActivity(messages)).toEqual({
      files: [{ path: "G:\\work\\sample.go", name: "sample.go" }],
      latestModel: "actual-model",
      latestReasoningId: "thought-2",
      snapshots: [],
      tools: [
        {
          messageId: "calls-2",
          toolIndex: 0,
          name: "edit_file",
          detail: "G:\\work\\sample.go",
          timestamp: 3,
        },
        {
          messageId: "calls-1",
          toolIndex: 2,
          name: "write_file",
          timestamp: 2,
        },
        {
          messageId: "calls-1",
          toolIndex: 1,
          name: "tool_with_unrelated_path",
          timestamp: 2,
        },
        {
          messageId: "calls-1",
          toolIndex: 0,
          name: "read_file",
          detail: "G:\\work\\sample.go",
          timestamp: 2,
        },
      ],
    })
  })

  it("only exposes user-clickable HTTP sources for existing web_fetch output", () => {
    const { snapshots } = summarizeSessionActivity([
      {
        id: "web-calls",
        role: "assistant",
        content: "",
        kind: "tool_calls",
        timestamp: 1,
        toolCalls: [
          {
            function: {
              name: "web_fetch",
              arguments: '{"url":"https://example.test/paper"}',
            },
            output: "Title: Reference\n\n<section>Existing tool text</section>",
          },
          {
            function: {
              name: "web_fetch",
              arguments: '{"url":"javascript:alert(1)"}',
            },
            output: "Result remains readable",
          },
          {
            function: {
              name: "web_fetch",
              arguments: '{"url":"https://user:password@example.test/"}',
            },
            output: "Credentials suppressed",
          },
          {
            function: {
              name: "web_fetch",
              arguments: '{"url":"https://example.test/empty"}',
            },
          },
          {
            function: {
              name: "web_search",
              arguments: '{"url":"https://example.test/search"}',
            },
            output: "A search result is not a page snapshot",
          },
        ],
      },
    ])
    expect(snapshots).toEqual([
      {
        key: "web-calls-2",
        title: "web_fetch",
        text: "Credentials suppressed",
      },
      {
        key: "web-calls-1",
        title: "web_fetch",
        text: "Result remains readable",
      },
      {
        key: "web-calls-0",
        title: "example.test",
        source: "https://example.test/paper",
        text: "Title: Reference\n\n<section>Existing tool text</section>",
      },
    ])
  })
})
