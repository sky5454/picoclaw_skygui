# PicoClaw WebGUI 前端开发计划 / Frontend development plan

2026-12-06 · `sky5454/picoclaw_skygui` · `webgui`

## 中文

### 目标与起点

用户提交一次工程需求后，可以切走，再回来查看 Agent 写了哪些文件、运行了哪些命令、哪里出错、怎样修复，以及测试是否通过。Wails v3 桌面窗口和浏览器已共用同一前端和 Go 后端。历史 Launcher 的源码用于上游差异对照。开发文档仅维护简体中文和英文，两个版本同步更新。

顶栏的太阳或月亮按钮单击切换日夜，「更多」里的「跟随系统外观」恢复系统偏好。前端把 Design Lab 调色板转换为完整的 OKLCH 色值，应用样式使用语义变量。

本地工作台支持热更新，开发代理将 API、媒体与 WebSocket 转给 WebGUI 后端。Vue 3 与 Arco 提供工作台外壳。会话和管理路由暂沿用 React、TanStack Router 与 Jotai，保留同一套鉴权、会话控制器和表单。Go 发行构建通过同一来源提供网页和接口。[本地工作台](http://127.0.0.1:5179/) · [WebGUI 后端](http://127.0.0.1:18800/)

先读 [WebGUI 构建与宿主说明](../webgui/README.md)、[前端嵌入入口](../webgui/frontend/bundle.go)、[现有依赖](../webgui/frontend/package.json) 和 [聊天协议处理](../webgui/frontend/src/features/chat/protocol.ts)。后续里程碑按模块推进。

| 本地入口 | 工作台功能 |
| --- | --- |
| 工作区 | 对话、历史搜索、分组分屏、附件、语音、审批和工具输出。右栏可打开工作区文件、关联会话、Agent 活动及已有网页工具结果。 |
| 模型 | 模型与凭据两页。模型选择继续使用 Launcher 配置。 |
| 工具与智能体 | Hub、技能、工具、子代理、MCP 和定时任务。 |
| 渠道 | 从渠道目录读取可用条目。微信 iLink 与飞书保留各自的绑定或配置流程。 |
| 通用 | 可视化设置、原始配置和服务日志。网关操作、语言、外观和退出位于顶栏。 |

后续改动涉及任务控制、工程会话组件或 MCP 扩展时，参见 [Agent 迭代指南](agent-iteration-guide.md#中文)。

### 技术选型与模块边界

采用 Vue 3、严格模式 TypeScript、Vite、Vue Router、Pinia 和 pnpm。首选 Arco Design Vue 提供表单、按钮、菜单、弹窗等通用控件。先检查现有组件及其组合能否满足需要，再决定引入专门组件或编写业务组件。现有前端已经使用 Tailwind CSS 和 Vite 插件，Vue 版按布局和响应式需求复用。Arco 和 Tailwind 共用颜色、间距、字号等设计变量，首屏重点打磨会话和工具执行记录。

日间与夜间共用 Arco Design 的语义色。界面颜色读取 Arco 的背景、文字、边线、填充和语义色变量。日夜模式和日间主题包分别保存。日间可选珊瑚港、液态玻璃、DigitForce 或 Arco 默认；夜间固定使用原版 Arco 黑色。正式构建将与组件库版本相配的 Design Lab Vue 主题样式单独打包，ConfigProvider 负责语言和控件尺寸。离线审稿工具也通过独立样式入口接入已安装的主题包，作者可以用同一份页面对照自制主题与默认主题。[Arco 样式指南](https://arco.design/docs/spec/style-guideline) · [Design Lab 主题包](https://arco.design/docs/designlab/use-theme-package) · [离线主题接入](../webgui/themes/README.md)

顶栏并排使用所跟踪 AFJ 上游的吉祥物和 Launcher 的蓝色 PICO、珊瑚红 CLAW 字标。字标直接取自透明品牌原图，与吉祥物分别等比缩放。工作台图标优先使用 Arco Design Vue 的官方组件。[AFJ 吉祥物](https://github.com/afjcjsbx/picoclaw/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/assets/logo.webp) · [Launcher 字标图源](../webgui/frontend/public/logo_with_text.png)

应用外壳沿用 Arco Pro Vue 演示页的顶栏、菜单行、图标和选中态，底部空间留给对话和配置内容。顶栏高 60 CSS px、底边线为 1 px，菜单行高 40 px，右上圆形按钮和导航开合键均为 32×32 px。顶栏常驻搜索、语言、日夜切换、更多和退出。[演示页](https://vue-pro.arco.design/list/card) · [应用外壳源码](https://github.com/arco-design/arco-design-pro-vue/blob/27020819af653243b7b1a3e8e2481d6b3d798749/arco-design-pro-vite/src/layout/default-layout.vue)

顶栏下为四列。最左 54 px 图标栏常驻，23×23 px 图标位于 42×42 px 按钮中心，工作区在顶部，模型、工具、渠道与通用设置集中在底部。「新建对话」下方的渠道分组使用 `IconUserGroup`，微信和飞书显示后端配置状态，点击进入对应渠道管理。当前 Launcher 提供 Pico 会话历史，个人微信与飞书的消息同步需要渠道提供读取接口。232 px 对话栏可单独收折，各对话集也可独立开合。整行组名都是折叠按钮，左边用 `IconFolderAdd` 表示可以展开，用 `IconFolderDelete` 表示可以收起。右端是方向箭头。独立对话和目录子对话均使用 12 px 的 Arco `IconDragDot`。子对话采用 14 px 缩进文字，当前项使用选中底色和中等字重。组名使用 13 px 次要文字，「工作区」标题旁的放大镜打开独立浮层，搜索对话内容。Ctrl+Shift+F 打开同一浮层，Ctrl+K 打开全局命令面板，Esc 恢复先前的各组状态和焦点。进入配置时第二列切换到配置导航，返回时恢复会话和草稿。

新会话默认收起副窗口。打开文件、侧聊或 Agent 详情后，宽窗以 1.6fr 与 1fr 并排阅读，窄窗在同一列显示详情。正文和输入框居中对齐，最大阅读宽度为 48rem。主区标题旁的操作属于当前会话，正文优先显示需求、结论或需要用户处理的阻塞。命令和退出码归入默认收起的执行摘要，可以同时展开两次记录。副窗口标签带尾端提供打开内容、关闭标签和收起窗口。侧聊、文件、Agent 详情及网页有各自的阅读区。两栏输入框都停靠在本栏底部，`IconVoice` 位于 `IconSend` 左边。空草稿时发送键为中性色，输入后显示主题主色。Enter 发送，Shift+Enter 换行，输入法确认候选词时保留草稿。CSS Grid、容器查询和样式变量控制尺寸和断点，运行时 JS 管理选中、收折及草稿等状态。[交互稿](design/four-column-day.html) · [夜间文件差异](design/four-column-night-1080p.png) · [1080p 会话概览](design/four-column-day-1080p.png) · [2K 并排侧聊](design/four-column-day-qhd.png)

当前位置和唯一的导航开合按钮放在顶栏字标旁。会话紧接顶栏，与导航共用连续的底色。正文和右侧上下文使用同一工作面底色。以小图标、对齐的文件名和退出码支持快速浏览，只在日志、输入框和可操作的分界处使用细边线。工作台示例用于参考同一任务的内容如何分组。[Arco Design Pro Vue 工作台](https://vue-pro.arco.design/dashboard/workplace)
任务标题附近可集中展示少量状态，布局参考 SoybeanAdmin，视觉样式和通用组件继续以 Arco 为基准。[SoybeanAdmin 首页](https://antd.soybeanjs.cn/home)

| 模块 | 职责与依赖 |
| --- | --- |
| Go core、网关、宿主 | core 提供同源管理 API、面板鉴权、WebSocket 代理和网关生命周期管理；网关调用 Basalt、运行工具并执行来源权限。桌面宿主负责窗口和打开本地目录。 |
| Launcher 客户端 | 封装 HTTP、WebSocket 和重连。在输入边界校验真实报文，把已知字段转换为有类型的事件。连接生命周期独立于页面挂载。 |
| 会话领域逻辑 | 用纯 TS 按会话 ID、消息 ID、工具调用 ID 归并可关联事件。把现有协议处理中的状态更新与通知显示拆开。通过脱敏样例验证流式追加、重复投递、重试和迟到结果。 |
| 功能模块和状态 | 会话、网关、设置、渠道各自提供操作。Pinia 管理跨组件状态，后端拥有持久化历史；草稿按会话隔离，折叠和滚动位置由视图管理。Vue 组件通过模块接口访问数据。 |

### 交付顺序与验收

1. **核实协议并跑通浏览器。** 经 Go core 完成面板登录，用 Vue 发送一条真实请求，沿用本机 Basalt 的 `qwen4-basalt`。记录回复增量、工具调用及结果，以及服务实际公开的推理、用量、结束原因。分清模型的 `finish_reason`、PicoClaw 消息结束和进程退出码。没有相应证据时在界面标为未知或省略。生产构建继续经 `frontend.Bundle()` 嵌入，运行 `vue-tsc`、Vite 构建及现有 Go 构建入口。
2. **交付工程会话工作台。** 首页进入最近的会话。中间按发生顺序展示需求、工具、错误和最终回答。每次构建各占一条记录，可同时展开失败与成功两次输出；后端提供的可展示推理独立折叠，长输出按需读取。向上翻阅时保留阅读位置。测试任务 A 编译中切换到 B，A 的后续结果仍归 A。断线后从持久化历史恢复已有记录，标出无法恢复的间段；重连不能重复提交任务。

   熟悉工程工具的用户可以直接查看文件、原始命令和退出码，长输出按需逐步展开。宽窗右侧提供可收起的会话状态与上下文区，可从概览切换到侧聊、Agent 进度、文件和输出详情。窄窗按需打开同一区域。侧聊沿用现有会话协议。交互稿使用示例数据，正式页面使用 Launcher 返回的会话、工具记录和文件。

   桌面布局将 1080p（1920×1080）和 2K（2560×1440，QHD）最大化视为同等优先的验收目标，应用均占满可用宽高。两档使用同一正文阅读字号，控制正文行长，2K 增加的空间用于并排查看详情和显示更多输出。系统 DPI 缩放后按有效宽度回落，小窗口作为兼容形态。调整尺寸、最大化或还原时，保留会话草稿、当前选择和执行记录中的阅读位置。

3. **用同一道工程题验收。** 在 `G:\LocalAI_CodeWorker` 下建立全新空目录，单主 Agent 接收原文“帮我编写一段无锁队列零拷贝的工程代码，并且告诉我关键原理”。核对实际落盘文件、工作目录、编译与测试命令、测试成功退出及原理说明。记录提交至测试通过的耗时、可得输入与缓存 token、无效调用或重试次数、人工接手次数。即使测试失败，也要能从界面定位命令和原始错误。
4. **补管理功能，再接桌面。** 迁移网关、模型、微信渠道和权限设置，以旧 Launcher 核对常用功能。由后端区分本机与微信来源，明确受信目录内的构建测试和越界审批。个人微信 iLink 的验收覆盖真实私聊收发及重启恢复，切换时同一账号由一个网关轮询。Wails v3 复用浏览器构建产物和 Go core，验证两种宿主打开同一会话时记录一致。

实施期间用可回退的方式切换前端。程序、运行数据、缓存和更新使用 I 盘，沿用 G 盘模型。账号令牌、一次性登录链接和私聊正文留在本机私有运行环境；提交的协议样例使用脱敏或合成内容。界面验收覆盖键盘展开、窄窗口、错误文本可读性和长日志滚动。

## English

### Goal and starting point

Submit one engineering request, leave the session, and return to see which files the agent wrote, what it ran, what failed, how it recovered, and whether the tests passed. The Wails v3 desktop window and the browser now use one frontend and one Go backend. The historical launcher remains a reference for comparing upstream changes. Maintain developer documentation in Simplified Chinese and English only, updating both together.

The toolbar switches directly between light and dark. Follow system appearance in More restores the system preference. The frontend imports a Design Lab palette, converts it to complete OKLCH colors and consumes its semantic variables.

The local workbench supports hot reload and proxies the APIs, media and WebSockets to the WebGUI backend. Vue 3 and Arco provide the shell. Chat and administration currently reuse the React routes, TanStack Router and Jotai to preserve authentication, the session controller and the existing forms. The Go distribution serves the assets and APIs from one origin. [Local workbench](http://127.0.0.1:5179/) · [WebGUI backend](http://127.0.0.1:18800/)

Start with the [build and host guide](../webgui/README.md), [frontend embedding entry point](../webgui/frontend/bundle.go), [current dependencies](../webgui/frontend/package.json), and [chat protocol handler](../webgui/frontend/src/features/chat/protocol.ts). The milestones below guide further migration.

| Local entry | Workbench features |
| --- | --- |
| Workspace | Chat, history search, groups and splits, attachments, voice, approvals, and tool output. The right pane opens workspace files, related conversations, agent activity, and captured web tool results. |
| Models | Model and credential pages. Model selection uses the Launcher configuration. |
| Tools and agents | Hub, skills, tools, subagents, MCP, and scheduled tasks. |
| Channels | The channel catalog supplies the available entries. Weixin iLink and Feishu retain their own binding or configuration flows. |
| General | Settings, raw configuration, and service logs. The toolbar provides gateway controls, language, appearance, and sign-out. |

For changes to task control, engineering session components or MCP extensions, consult the [agent iteration guide](agent-iteration-guide.md#english).

### Stack and module boundaries

Use Vue 3, strict TypeScript, Vite, Vue Router, Pinia, and pnpm. Prefer Arco Design Vue for forms, buttons, menus, and dialogs. Check whether existing components can be composed before adding a specialist library or writing a new component. The current frontend already includes Tailwind CSS and its Vite plugin. Reuse them for layout and responsive styling where useful. Share color, spacing, and typography tokens with Arco. Focus custom interaction design on conversations and tool execution records.

Use the Arco Design semantic palette for light and dark modes. Use Arco background, text, border, fill and semantic color variables. Appearance and the daytime theme pack are independent preferences. Light mode offers Coral Harbor, Liquid Glass, DigitForce and Arco Default. Dark mode always uses the original Arco dark theme. The Vue build bundles the compatible Design Lab Vue stylesheet as a separate asset. ConfigProvider supplies locale and control size. The offline review accepts an installed theme package through a single stylesheet entry so authors can compare their package with the default on the same page. [Arco style guidelines](https://arco.design/docs/spec/style-guideline) · [Design Lab theme packages](https://arco.design/docs/designlab/use-theme-package) · [Offline theme integration](../webgui/themes/README.md)

Place the tracked AFJ mascot beside the Launcher's blue PICO and coral CLAW lettering in the top bar. Extract the lettering from the transparent brand artwork and scale each asset proportionately. Prefer official Arco Design Vue components for interface icons. [AFJ mascot](https://github.com/afjcjsbx/picoclaw/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/assets/logo.webp) · [Launcher lettering source](../webgui/frontend/public/logo_with_text.png)

Use the Arco Pro Vue demo’s top bar, menu rows, icons and selection treatment. The workspace and configuration views use the space at the bottom. The top bar is 60 CSS px high with a 1 px bottom border. Menu rows are 40 px high, the circular toolbar buttons and navigation toggle measure 32×32 px. The default toolbar exposes search, language, light/dark, more actions and sign-out. [Live demo](https://vue-pro.arco.design/list/card) · [Application shell source](https://github.com/arco-design/arco-design-pro-vue/blob/27020819af653243b7b1a3e8e2481d6b3d798749/arco-design-pro-vite/src/layout/default-layout.vue)

Four columns sit beneath the top bar. The persistent 54 px rail centers 23×23 px icons in 42×42 px buttons. It puts the workspace at the top and model, tool, channel and general settings at the bottom. Below New Chat, an `IconUserGroup` disclosure shows the configured state of Weixin and Feishu and opens their management pages. The Launcher supplies Pico chat history. Retrieval of personal Weixin or Feishu conversations requires a channel history API. The 232 px conversation column and its collections fold independently. Use the entire group row to toggle its children. Show `IconFolderAdd` when a group can expand and `IconFolderDelete` when it can collapse, with a chevron at the far edge. Independent conversations and collection children use the 12 px Arco `IconDragDot`. Child conversations use indented 14 px text. The selection fill and a medium weight identify the current conversation. Group names use secondary 13 px text. The magnifier beside the workspace heading or Ctrl+Shift+F opens conversation content search in a floating panel. Ctrl+K opens the global command palette. Esc restores group state and focus. Configuration uses its own navigation. Returning to the workspace restores the conversation and drafts.

The secondary pane starts closed in new conversations. Opening a file, side chat or agent detail uses a 1.6fr to 1fr split in wide windows. Narrow windows show details in the same column. Center the transcript and composer on the same axis with a maximum width of 48rem. Actions beside the main title address the current conversation. Lead with the request, result or outstanding blocker. Commands and exit codes live in a collapsed activity summary. Both runs can stay open for comparison. The secondary tab strip ends with controls for opening a view, closing a tab and collapsing the pane. Side chat, file, agent and web views each own their reading area. Anchor each composer to the bottom of its column with `IconVoice` on the left of `IconSend`. An empty draft has a neutral send button. Enter sends, Shift+Enter inserts a new line, and confirming an IME candidate preserves the draft. CSS Grid, container queries and custom properties own sizing and breakpoints. Runtime JavaScript tracks selection, disclosure and drafts. [Interactive prototype](design/four-column-day.html) · [Dark file diff](design/four-column-night-1080p.png) · [1080p overview](design/four-column-day-1080p.png) · [QHD side chat](design/four-column-day-qhd.png)

Place the current location and a single navigation toggle beside the brand in the top bar. Join the conversation surface to the navigation beneath it. The transcript and right context panel share the same surface color. Small icons and aligned filenames and exit codes support scanning. Use fine borders around logs, inputs and actionable boundaries. Use the workplace example for grouping information about the same task. [Arco Design Pro Vue workplace](https://vue-pro.arco.design/dashboard/workplace)
Use SoybeanAdmin as a layout reference for grouping a few task status indicators near the title. Keep Arco as the baseline for visual styling and shared components. [SoybeanAdmin home](https://antd.soybeanjs.cn/home)

| Module | Responsibility and dependencies |
| --- | --- |
| Go core, gateway, host | The core provides the same-origin management API, dashboard authentication, WebSocket proxy, and gateway lifecycle. The gateway calls Basalt, runs tools, and enforces permissions by request origin. The desktop host owns the window and native actions such as opening a local directory. |
| Launcher client | Own HTTP, WebSocket, and reconnection. Validate incoming data at the boundary and translate known fields into typed events. The connection outlives individual views. |
| Session domain logic | Use plain TS to correlate events by session, message, and tool-call identifiers where available. Separate existing protocol logic from store writes and notifications. Use sanitized fixtures for streaming, duplicate delivery, retries, and late results. |
| Feature modules and state | Sessions, gateway, settings, and channels each expose their own operations. Pinia owns shared UI state. The backend owns persisted history. Drafts are scoped per session; views own disclosure and scroll state. Vue components use feature interfaces. |

### Milestones and acceptance

1. **Verify the protocol and browser path.** Sign in through the Go core and send a real Vue request to the existing local Basalt model, `qwen4-basalt`. Capture reply deltas, tool calls and results, and any exposed reasoning, usage, or finish reason. Distinguish model `finish_reason`, PicoClaw message completion, and process exit code. Omit unavailable fields or label them unknown. Keep production assets consumable by `frontend.Bundle()`. Run `vue-tsc`, the Vite build, and the existing Go build entry point.
2. **Deliver the engineering session view.** Open the most recent session by default. Show requests, tools, errors, and the final answer in order. Give each build its own entry so failed and successful output can stay open together. Show backend-supplied displayable reasoning separately and load long output on demand. Preserve the reading position while streaming. Switch from A to B during a build and verify that A retains its results. Reconcile persisted history after reconnect, identify unrecoverable gaps, and verify that reconnecting does not resubmit work.

   Give users familiar with engineering tools direct access to files, original commands, and exit codes, with long output revealed progressively on demand. In wide windows, a collapsible panel on the right shows session status and context. Its overview leads to side chat, agent progress, files, and output details. In narrow windows, open the same panel on demand. Side chat uses the existing session protocol. The prototype uses sample data. The live workspace displays the sessions, tool events and files returned by the Launcher.

   Treat maximized 1080p (1920×1080) and 2K (2560×1440, QHD) as equally important desktop acceptance targets. Fill the available width and height at both sizes, keep the same reading font size and constrain body text line lengths. Use the extra QHD space to show details side by side and display more output. Adapt to the effective width after system DPI scaling and support smaller windows as a compatibility mode. Resizing, maximizing, and restoring the window preserve the session draft, current selection, and reading position in the execution timeline.

3. **Run the engineering acceptance task.** Start a single primary agent in a new empty directory under `G:\LocalAI_CodeWorker` with the exact Chinese prompt in milestone 3 above. Verify files on disk, working directory, build and test commands, successful test exit, and the explanation of the queue design. Record time from submission to passing tests, available input and cached tokens, invalid calls or retries, and manual interventions. A failed run must still expose the command and original error.
4. **Migrate management views, then add the desktop host.** Cover gateway, model, Weixin channel, and permission settings against the reference Launcher. Enforce local and Weixin permissions in the backend, including trusted-directory builds and approval for operations outside that boundary. Verify private iLink send and receive and recovery after restart. Allow one polling gateway per account during cutover. Have Wails v3 reuse the browser assets and Go core, then compare the same session in both hosts.

Keep frontend cutover reversible. Store programs, runtime data, caches, and updates on drive I and reuse the models on drive G. Keep account tokens, one-time sign-in links, and private message bodies in the private runtime environment. Commit only sanitized or synthetic protocol fixtures. Check keyboard disclosure, narrow windows, readable error text, and scroll behavior with long logs.

## Planned plugin for local model services / 本地模型服务插件计划

**Available in the desktop and web backend.** To enable Basalt auto-start, install `basalt-service.json` beside the workbench executable, or set `PICOCLAW_BASALT_PROFILE` to its absolute path. The profile names the model alias, the installed Basalt executable and its existing configuration. Optional fields select the Python interpreter and an extra runtime library directory. For example:

```json
{
  "model": "qwen4-basalt",
  "executable": "I:/Basalt/bin/basalt.exe",
  "config": "G:/Models/Basalt/basalt.json",
  "python": "I:/Basalt/venv/Scripts/python.exe",
  "runtime_bin": "I:/Basalt/cuda/bin"
}
```

Use paths on the backend host. Keep the profile and Basalt configuration writable only by trusted local users. At startup the backend checks the loopback address in the Basalt configuration and looks for the alias in `/v1/models`. It starts `basalt serve` only when the port refuses the connection. The Models page shows the service state and offers a retry from an authenticated local workbench. Closing the workbench leaves Basalt available to other clients. Removing the profile disables automatic startup on the next launch.

**桌面端和网页后端已支持 Basalt 自动启动。** 把上例中的路径替换为实际安装路径，将 `basalt-service.json` 放在工作台可执行文件旁，也可用 `PICOCLAW_BASALT_PROFILE` 指定其绝对路径。模型别名须与 Basalt 配置一致；`python` 和 `runtime_bin` 可选。配置文件只应允许本机受信用户写入。工作台启动时读取 Basalt 配置的回环地址，通过 `/v1/models` 核对模型，端口拒绝连接时才启动服务。「模型」页显示服务状态，本机登录后可重试。退出工作台后服务继续供其他客户端使用。移走启动配置后，下次启动工作台即停用此功能。

### Further plugin design / 后续插件设计

A future plugin host can generalize the built-in Basalt driver to other model servers. Keep its lifecycle contract separate from the channel Wasm ABI. Before adding stop or unload, define how the host proves ownership across restarts. The chat transport must not grant process control. The first-message path should eventually wait for model readiness and surface the original startup error.

后续可以把内置 Basalt 驱动抽成通用模型服务插件，独立于渠道 Wasm ABI。在增加停止或卸载之前，先定义宿主重启后如何验证进程归属。聊天连接不能授予进程控制权限。首条消息也应能等待模型就绪，并向用户反馈启动错误。
