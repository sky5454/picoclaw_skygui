# PicoClaw Agent 迭代指南 / Agent iteration guide

## 中文

这份指南供维护 PicoClaw 网关和 WebGUI 的开发者与 Agent 按任务查阅。首轮仍按[前端开发计划](webgui-frontend-plan.md)验收单 Agent 工程会话。以下是设计约定与候选功能，列出的源码入口用于核对当前实现。

微信 iLink 的插件拆分、Go 宿主与 Wasm 分工，以及独立插件仓库的迁移 Skill 见 [Extism 渠道插件设计](extism-channel-plugins.md#中文)。

### 参考 Codex 的任务行为

| 用户遇到的情况 | PicoClaw 的设计与验收 |
| --- | --- |
| 一次需求经过多次编译 | 以会话组织任务，每次工具调用保留自己的记录。第一次测试失败、修复后第二次通过时，两条记录都能展开，对应各自的命令、工作目录、错误和实际退出码。最终回复引用验证通过的那次执行。缺少退出码时显示结果未知。[Codex 执行条目][codex-item] · [PicoClaw 事件处理][pico-events] |
| 用户在运行中补充要求或停止任务 | 补充要求指向当前任务；停止操作等待网关确认。用 A、B 两个会话验证切换后迟到的结果仍回到 A。断线后先读取历史；写文件的回执丢失时，先核对文件与执行记录，再决定是否重试。可从网关的 steering 队列、`/stop` 和 WebGUI 历史接口验证。[Codex 轮次控制][codex-turn] · [网关 steering][pico-steer] · [会话历史][pico-history] |
| 长输出挤占上下文 | 压缩后保留原始目标、用户补充的约束、已验证的步骤、首个未解决错误及日志索引。复用现有输出落盘机制，只回读相关片段。用长日志后接一次断线的样例验证能继续修复；若日志已过期，说明缺失并重新验证能安全重跑的步骤。[Codex 压缩实现][codex-compact] · [PicoClaw 输出保留机制][pico-artifacts] |
| 工具需要额外权限 | 在已允许的工作目录内连续构建与测试。触及审批边界时显示具体命令、目录、来源和待批准的操作。网关核对请求与发起人；用另一会话尝试批准、以及在原会话拒绝，验证两种情况均不会执行命令。[Codex 工具审批][codex-approval] · [PicoClaw 来源校验][pico-approval] |

仓库指令也有作用域。Codex 从项目根到当前目录收集适用的 `AGENTS.md`。PicoClaw 的工作区引导优先读取 `AGENT.md`，并兼容旧的 `AGENTS.md`。后续如需按工程子目录加载指导，先用有、无子目录指令的两个工程测清行为；执行权限始终由网关决定。[Codex 指令发现][codex-instructions] · [PicoClaw 工作区引导][pico-instructions]

### 在 Vue 和 Arco 内实现组件

OpenAI Apps SDK UI 的用途限于查阅公开的组件行为。交付使用 Vue 3、Arco Design Vue、项目自己的样式变量和图标。

- **输入长需求。** 参考 `Textarea` 的自适应高度和最大行数。用 Arco 的 `a-textarea` 限制增长高度，达到上限后在输入框内滚动。用中文输入法按 Enter 确认候选词，确认文字后草稿仍在，用户执行发送时才提交。[Apps SDK UI Textarea][apps-textarea] · [Arco Textarea][arco-textarea]
- **对照两次测试。** 参考 `CodeBlock` 把复制操作放在输出附近的做法。用 Vue 渲染原始文本，以 Arco 按钮复制该次输出；预览截断时明确复制范围。每次运行可独立展开，键盘可操作，焦点可见。必要时用原生 `<details>` 和 `<summary>` 提供展开行为。[Apps SDK UI CodeBlock][apps-code] · [Arco Collapse][arco-collapse] · [WAI 展开控件模式][wai-disclosure]

### MCP Extensions 如何用于 PicoClaw

`openai/mcp-extensions` 定义了 ChatGPT 宿主在 MCP 上增加的能力，并提供 TypeScript、Python SDK 和 Bits & Bolts 示例。仓库列出各宿主支持范围，例如文件查看器入口只列在 Desktop 下。PicoClaw 已有 MCP 工具调用通路；浏览器和未来的桌面宿主分别验证打算提供的扩展能力。[上游规范与平台表][mcp-spec] · [示例插件][mcp-demo] · [PicoClaw MCP 调用][pico-mcp]

| 上游机制 | 对本项目的启发 |
| --- | --- |
| 能力声明与入口 | 新版协议 `2026-07-28` 起在 `server/discover` 声明服务端扩展，较早的 `2025-11-25` 等版本用 `initialize`。`_meta["openai/ui"].entrypoints` 可声明全局、会话或文件入口。先核实协商版本、服务端声明和宿主能力，再显示对应入口。只提供普通工具的服务仍走原调用流程。[能力协商与入口][mcp-spec] |
| 输入框 `@` 引用与上下文 | `openai/mentions` 指定只读搜索工具。`ui/update-model-context` 用同一应用实例的最新选择替换旧选择。宿主从模型输入中剔除内容块的 `_meta`，标为仅助手可见的正文仍会送给模型。构建日志应在授权范围内查找，用户可移除所选引用，模型按需读取片段。[资源搜索][mcp-mentions] · [上下文更新][mcp-context] |
| 草稿、表单与设置 | `ui/message` 的 `send: false` 可把内容放入可编辑草稿。结构化设置和扩展表单交给宿主渲染。含不支持字段的表单整体返回“不支持”。可在 Arco 内实现所需字段，区分“选择资源”“发送需求”和“批准命令”三个动作。[消息行为][mcp-message] · [设置][mcp-settings] · [表单][mcp-forms] |

**候选验收场景。** 在 A 会话选择测试日志，换成另一份后发送，模型只收到最后选择的引用。切换到 B 时草稿保持隔离。未声明搜索能力时，仍可通过现有入口查看已获授权的文本文件。资源选择本身不触发 Shell。文件类型专用查看器、全局插件入口和 WebMCP 可在出现具体任务时再评估。[资源搜索声明示例](#mcp-json) · [宿主与模型上下文模式][mcp-patterns] · [现有文本预览][pico-preview]

## English

Developers and agents maintaining the gateway or WebGUI can use this guide per task. The first milestone remains the single-agent engineering session in the [frontend plan](webgui-frontend-plan.md#english). The guidance below describes design targets and possible extensions. Source links identify existing implementation paths.

For the Weixin iLink plugin, Go/Wasm responsibilities and the future plugin repository's migration skill, see the [Extism channel plugin design](extism-channel-plugins.md#english).

### Agent behavior informed by Codex

| User situation | PicoClaw design and acceptance |
| --- | --- |
| One request takes several builds | Group work by session and give each tool call its own record. After a failing test and a successful rerun, both entries can stay open with their respective command, directory, output and observed exit code. Cite the successful run in the final reply. An absent exit status stays unknown. [Codex items][codex-item] · [PicoClaw events][pico-events] |
| The user steers or stops active work | Target the active task with steering and wait for gateway confirmation of a stop. Switch from session A to B and verify a late result stays in A. Reconcile history after reconnect. If a write acknowledgement was lost, inspect the file and execution record before deciding whether to retry. Start with the gateway steering queue, `/stop` and the history API. [Codex turns][codex-turn] · [Gateway steering][pico-steer] · [Session history][pico-history] |
| Long output fills the context | Preserve the goal, user constraints, verified steps, first unresolved error and a log reference across compaction. Reuse existing artifact storage and read relevant excerpts. Test recovery after a long log and a disconnect. If the artifact expired, identify the gap and rerun only safe verification steps. [Codex compaction][codex-compact] · [PicoClaw retention][pico-artifacts] |
| A tool needs additional permission | Keep builds and tests running within the granted workspace. At an approval boundary show the command, directory, origin and proposed action. The gateway checks the request and originating identity. Approval from another session and denial in the original session must both leave the command unexecuted. [Codex tool approval][codex-approval] · [PicoClaw origin checks][pico-approval] |

Codex discovers applicable `AGENTS.md` files from the project root to the working directory. PicoClaw's workspace bootstrap prefers `AGENT.md` and supports legacy `AGENTS.md`. If directory-specific instructions become necessary, compare two fixtures with and without nested instructions. The gateway retains authority over execution. [Codex instruction discovery][codex-instructions] · [PicoClaw bootstrap][pico-instructions]

### Components within Vue and Arco

Consult OpenAI Apps SDK UI for public interaction examples. Implement components with Vue 3, Arco Design Vue and the project's own style tokens and icons.

- **Writing a long request.** Use the bounded growth of `Textarea` as a reference for Arco's `a-textarea`. Scroll inside the field once it reaches its maximum height. Confirming a candidate with Enter in a Chinese IME preserves the draft until the user sends it. [Apps SDK UI Textarea][apps-textarea] · [Arco Textarea][arco-textarea]
- **Comparing test runs.** The `CodeBlock` copy action sits beside the output. Render raw text in Vue with an Arco button that copies that run's output. Label the copy range for a truncated preview. Give each run an independently keyboard-operable disclosure with visible focus. Native `<details>` and `<summary>` provide a fallback. [Apps SDK UI CodeBlock][apps-code] · [Arco Collapse][arco-collapse] · [WAI disclosure pattern][wai-disclosure]

### Applying MCP Extensions

`openai/mcp-extensions` specifies capabilities that ChatGPT hosts add to MCP. It includes TypeScript and Python SDKs and a Bits & Bolts example. Its support matrix lists file entrypoints on Desktop only. PicoClaw already calls MCP tools. Verify each proposed extension in its intended browser or desktop host. [Upstream spec and platform matrix][mcp-spec] · [Sample plugin][mcp-demo] · [PicoClaw MCP calls][pico-mcp]

| Upstream mechanism | Application to PicoClaw |
| --- | --- |
| Discovery and entrypoints | From `2026-07-28` servers advertise extensions through `server/discover`. Earlier protocols such as `2025-11-25` use `initialize`. `_meta["openai/ui"].entrypoints` can declare global, thread or file entrypoints. Expose each entrypoint according to the negotiated version, server declaration and host support. A tools-only server keeps its ordinary invocation path. [Discovery and entrypoints][mcp-spec] |
| Composer mentions and context | `openai/mentions` names a read-only search tool. With `ui/update-model-context` the latest selection replaces context from the same app instance. The host strips content-block `_meta` from model input. The model still receives content marked for an assistant-only audience. Use scoped log search, removable references and excerpts read on demand. [Mention search][mcp-mentions] · [Context updates][mcp-context] |
| Drafts, forms and settings | `ui/message` with `send: false` can fill an editable draft. The host renders structured settings and forms. An unsupported field makes the whole form unsupported. Implement relevant fields in Arco and give resource selection, sending a request and approving a command distinct actions. [Message behavior][mcp-message] · [Settings][mcp-settings] · [Forms][mcp-forms] |

**Candidate acceptance scenario.** In session A, select a test log, replace it and send. Only the final reference reaches the model. Session B keeps its own draft. Without mention search, an authorized text file can still open in the existing preview. Selecting a resource never starts a shell. Revisit file-specific viewers, global plugin entrypoints and WebMCP when a concrete task calls for them. [Example mention declaration](#mcp-json) · [Host and model context patterns][mcp-patterns] · [Existing text preview][pico-preview]

## MCP JSON

下面是合成的 `server/discover` 返回值节选。`logs.search` 是示例工具名。该工具的声明还须设置 `annotations.readOnlyHint` 为 `true`，并在 `_meta["ui"].visibility` 中包含 `"app"`。工具的读权限由网关校验。[上游声明格式][mcp-mentions]

This synthetic `server/discover` result excerpt uses `logs.search` as the example tool. Its tool descriptor must also set `annotations.readOnlyHint` to `true` and include `"app"` in `_meta["ui"].visibility`. The gateway checks actual read access. [Upstream capability declaration][mcp-mentions]

```json
{
  "capabilities": {
    "extensions": {
      "openai/mentions": { "searchTool": "logs.search" }
    }
  }
}
```

[codex-item]: https://github.com/openai/codex/blob/ae5fc446f809fca463a3dad1eb4981f42117474f/codex-rs/app-server-protocol/src/protocol/v2/item.rs#L322-L425
[codex-turn]: https://github.com/openai/codex/blob/ae5fc446f809fca463a3dad1eb4981f42117474f/codex-rs/app-server-protocol/src/protocol/v2/turn.rs#L330-L381
[codex-compact]: https://github.com/openai/codex/blob/ae5fc446f809fca463a3dad1eb4981f42117474f/codex-rs/core/src/compact.rs
[codex-approval]: https://github.com/openai/codex/blob/ae5fc446f809fca463a3dad1eb4981f42117474f/codex-rs/core/src/tools/orchestrator.rs
[codex-instructions]: https://github.com/openai/codex/blob/ae5fc446f809fca463a3dad1eb4981f42117474f/codex-rs/core/src/agents_md.rs#L6-L18
[apps-code]: https://github.com/openai/apps-sdk-ui/blob/0f00143c7a639906f1621fe58e1b6be7b5bea46d/src/components/CodeBlock/CodeBlock.tsx#L53-L102
[apps-textarea]: https://github.com/openai/apps-sdk-ui/blob/0f00143c7a639906f1621fe58e1b6be7b5bea46d/src/components/Textarea/Textarea.tsx#L57-L70
[arco-textarea]: https://github.com/arco-design/arco-design-vue/blob/f5f403eba18c0b1817f3b538fea008fa80c9736c/packages/web-vue/components/textarea/textarea.vue
[arco-collapse]: https://github.com/arco-design/arco-design-vue/blob/f5f403eba18c0b1817f3b538fea008fa80c9736c/packages/web-vue/components/collapse/collapse.vue
[wai-disclosure]: https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
[mcp-spec]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/spec.md
[mcp-mentions]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/spec.md#composer-at-mentions
[mcp-context]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/spec.md#uiupdate-model-context-extensions
[mcp-message]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/spec.md#prompt-target-and-send-behavior
[mcp-settings]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/spec.md#structured-settings
[mcp-forms]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/spec.md#openai-form-elicitation
[mcp-patterns]: https://github.com/openai/mcp-extensions/blob/39f91ad0bdf1435aadb879172ab2467d0e97cead/docs/patterns.md
[mcp-demo]: https://github.com/openai/mcp-extensions/tree/39f91ad0bdf1435aadb879172ab2467d0e97cead/plugins/bits-and-bolts
[pico-events]: ../webgui/frontend/src/features/chat/protocol.ts
[pico-history]: ../webgui/backend/api/session.go
[pico-preview]: ../webgui/backend/api/file_preview.go
[pico-steer]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/agent/steering.go
[pico-artifacts]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/tools/shared/artifact.go
[pico-approval]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/agent/exec_approval.go
[pico-instructions]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/agent/definition.go
[pico-mcp]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/mcp/manager.go#L510-L546
