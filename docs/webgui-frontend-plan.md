# PicoClaw WebGUI 前端开发计划 / Frontend development plan

2026-12-06 · `sky5454/picoclaw_skygui` · `webgui`

## 中文

### 目标与起点

用户提交一次工程需求后，可以切走，再回来查看 Agent 写了哪些文件、运行了哪些命令、哪里出错、怎样修复，以及测试是否通过。以浏览器中的真实任务作为首个交付，后续 Wails v3 桌面窗口复用同一前端。界面重新设计，现有 Launcher 供功能对照。开发文档仅维护简体中文和英文，两个版本同步更新。

当前分支已有可嵌入的 Go 服务和 React 参考前端。先读 [WebGUI 构建与宿主说明](../webgui/README.md)、[前端嵌入入口](../webgui/frontend/bundle.go)、[现有依赖](../webgui/frontend/package.json) 和 [聊天协议处理](../webgui/frontend/src/features/chat/protocol.ts)。以下里程碑是待实施计划。

### 技术选型与模块边界

采用 Vue 3、严格模式 TypeScript、Vite、Vue Router、Pinia 和 pnpm。首选 Arco Design Vue 提供表单、按钮、菜单、弹窗等通用控件。先检查现有组件及其组合能否满足需要，再决定引入专门组件或编写业务组件。现有前端已经使用 Tailwind CSS 和 Vite 插件，Vue 版按布局和响应式需求复用。Arco 和 Tailwind 共用颜色、间距、字号等设计变量，首屏重点打磨会话和工具执行记录。

| 模块 | 职责与依赖 |
| --- | --- |
| Go core、网关、宿主 | core 提供同源管理 API、面板鉴权、WebSocket 代理和网关生命周期管理；网关调用 Basalt、运行工具并执行来源权限。桌面宿主负责窗口和打开本地目录。 |
| Launcher 客户端 | 封装 HTTP、WebSocket 和重连。在输入边界校验真实报文，把已知字段转换为有类型的事件。连接生命周期独立于页面挂载。 |
| 会话领域逻辑 | 用纯 TS 按会话 ID、消息 ID、工具调用 ID 归并可关联事件。把现有协议处理中的状态更新与通知显示拆开。通过脱敏样例验证流式追加、重复投递、重试和迟到结果。 |
| 功能模块和状态 | 会话、网关、设置、渠道各自提供操作。Pinia 管理跨组件状态，后端拥有持久化历史；草稿按会话隔离，折叠和滚动位置由视图管理。Vue 组件通过模块接口访问数据。 |

### 交付顺序与验收

1. **核实协议并跑通浏览器。** 经 Go core 完成面板登录，用 Vue 发送一条真实请求，沿用本机 Basalt 的 `qwen4-basalt`。记录回复增量、工具调用及结果，以及服务实际公开的推理、用量、结束原因。分清模型的 `finish_reason`、PicoClaw 消息结束和进程退出码。没有相应证据时在界面标为未知或省略。生产构建继续经 `frontend.Bundle()` 嵌入，运行 `vue-tsc`、Vite 构建及现有 Go 构建入口。
2. **交付工程会话工作台。** 首页进入最近的会话。中间按发生顺序展示需求、工具、错误和最终回答。每次构建各占一条记录，可同时展开失败与成功两次输出；后端提供的可展示推理独立折叠，长输出按需读取。向上翻阅时保留阅读位置。测试任务 A 编译中切换到 B，A 的后续结果仍归 A。断线后从持久化历史恢复已有记录，标出无法恢复的间段；重连不能重复提交任务。
3. **用同一道工程题验收。** 在 `G:\LocalAI_CodeWorker` 下建立全新空目录，单主 Agent 接收原文“帮我编写一段无锁队列零拷贝的工程代码，并且告诉我关键原理”。核对实际落盘文件、工作目录、编译与测试命令、测试成功退出及原理说明。记录提交至测试通过的耗时、可得输入与缓存 token、无效调用或重试次数、人工接手次数。即使测试失败，也要能从界面定位命令和原始错误。
4. **补管理功能，再接桌面。** 迁移网关、模型、微信渠道和权限设置，以旧 Launcher 核对常用功能。由后端区分本机与微信来源，明确受信目录内的构建测试和越界审批。个人微信 iLink 的验收覆盖真实私聊收发及重启恢复，切换时同一账号由一个网关轮询。Wails v3 复用浏览器构建产物和 Go core，验证两种宿主打开同一会话时记录一致。

实施期间用可回退的方式切换前端。程序、运行数据、缓存和更新使用 I 盘，沿用 G 盘模型。账号令牌、一次性登录链接和私聊正文留在本机私有运行环境；提交的协议样例使用脱敏或合成内容。界面验收覆盖键盘展开、窄窗口、错误文本可读性和长日志滚动。

## English

### Goal and starting point

Submit one engineering request, leave the session, and return to see which files the agent wrote, what it ran, what failed, how it recovered, and whether the tests passed. Deliver the real browser workflow first. A later Wails v3 desktop host will reuse the same frontend. Redesign the interface and keep the existing Launcher as a functional reference. Maintain developer documentation in Simplified Chinese and English only, updating both together.

The branch already contains an embeddable Go service and a React reference frontend. Start with the [build and host guide](../webgui/README.md), [frontend embedding entry point](../webgui/frontend/bundle.go), [current dependencies](../webgui/frontend/package.json), and [chat protocol handler](../webgui/frontend/src/features/chat/protocol.ts). The milestones below describe planned work.

### Stack and module boundaries

Use Vue 3, strict TypeScript, Vite, Vue Router, Pinia, and pnpm. Prefer Arco Design Vue for forms, buttons, menus, and dialogs. Check whether existing components can be composed before adding a specialist library or writing a new component. The current frontend already includes Tailwind CSS and its Vite plugin. Reuse them for layout and responsive styling where useful. Share color, spacing, and typography tokens with Arco. Focus custom interaction design on conversations and tool execution records.

| Module | Responsibility and dependencies |
| --- | --- |
| Go core, gateway, host | The core provides the same-origin management API, dashboard authentication, WebSocket proxy, and gateway lifecycle. The gateway calls Basalt, runs tools, and enforces permissions by request origin. The desktop host owns the window and native actions such as opening a local directory. |
| Launcher client | Own HTTP, WebSocket, and reconnection. Validate incoming data at the boundary and translate known fields into typed events. The connection outlives individual views. |
| Session domain logic | Use plain TS to correlate events by session, message, and tool-call identifiers where available. Separate existing protocol logic from store writes and notifications. Use sanitized fixtures for streaming, duplicate delivery, retries, and late results. |
| Feature modules and state | Sessions, gateway, settings, and channels each expose their own operations. Pinia owns shared UI state. The backend owns persisted history. Drafts are scoped per session; views own disclosure and scroll state. Vue components use feature interfaces. |

### Milestones and acceptance

1. **Verify the protocol and browser path.** Sign in through the Go core and send a real Vue request to the existing local Basalt model, `qwen4-basalt`. Capture reply deltas, tool calls and results, and any exposed reasoning, usage, or finish reason. Distinguish model `finish_reason`, PicoClaw message completion, and process exit code. Omit unavailable fields or label them unknown. Keep production assets consumable by `frontend.Bundle()`. Run `vue-tsc`, the Vite build, and the existing Go build entry point.
2. **Deliver the engineering session view.** Open the most recent session by default. Show requests, tools, errors, and the final answer in order. Give each build its own entry so failed and successful output can stay open together. Show backend-supplied displayable reasoning separately and load long output on demand. Preserve the reading position while streaming. Switch from A to B during a build and verify that A retains its results. Reconcile persisted history after reconnect, identify unrecoverable gaps, and verify that reconnecting does not resubmit work.
3. **Run the engineering acceptance task.** Start a single primary agent in a new empty directory under `G:\LocalAI_CodeWorker` with the exact Chinese prompt in milestone 3 above. Verify files on disk, working directory, build and test commands, successful test exit, and the explanation of the queue design. Record time from submission to passing tests, available input and cached tokens, invalid calls or retries, and manual interventions. A failed run must still expose the command and original error.
4. **Migrate management views, then add the desktop host.** Cover gateway, model, Weixin channel, and permission settings against the reference Launcher. Enforce local and Weixin permissions in the backend, including trusted-directory builds and approval for operations outside that boundary. Verify private iLink send and receive and recovery after restart. Allow one polling gateway per account during cutover. Have Wails v3 reuse the browser assets and Go core, then compare the same session in both hosts.

Keep frontend cutover reversible. Store programs, runtime data, caches, and updates on drive I and reuse the models on drive G. Keep account tokens, one-time sign-in links, and private message bodies in the private runtime environment. Commit only sanitized or synthetic protocol fixtures. Check keyboard disclosure, narrow windows, readable error text, and scroll behavior with long logs.
