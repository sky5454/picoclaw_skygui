# Extism 渠道插件设计 / Extism channel plugin design

## 中文

这是后续迭代的接口草案。目标是让用户安装或替换一个 `.wasm` 就能升级渠道，首个插件支持微信 iLink 扫码、私聊文本收发和重启恢复。Go 网关先增加一次通用适配器，后续渠道复用它。

### 分工与接入位置

| 组件 | 负责的工作 |
| --- | --- |
| PicoClaw Go 网关 | 沿用插件包的发现与显式启用流程，新增专属的渠道声明，记录 ABI 主版本、渠道类型与包内 Wasm 路径。校验声明后，用 Extism Go SDK 加载模块，将适配器注册为现有 `Channel`。宿主管理每个账号的启动、停止、可取消 HTTP、超时与持久化，标记消息来源并执行发送者和工具权限检查。 |
| 微信 Wasm 插件 | 实现 iLink 协议。构造扫码、查状态、长轮询和发送文本的请求，解析服务端报文，提取入站消息、下一游标、回复所需的上下文和错误类型。处理微信自己的回复额度，给最终回复留出空间。 |
| CLI 与 WebGUI | 通过 Go 宿主的渠道能力发起登录，展示二维码、扫码进度和账号状态。首绑时用临时登录实例完成扫码，取得账号凭据后再启动轮询。WebGUI 现有登录入口委托给宿主。关闭界面后由网关继续收发。 |

在移植基线中，`picoclaw_afj` 的 Agent Plugins 1.0.0 提供 Skills、MCP 和可选 Hooks，微信通过编译进 Go 的工厂注册。WebGUI 的扫码入口现通过 IPC 或独立核心 CLI 调用引擎。第一版涵盖网关工厂、账号配置、CLI 登录和 WebGUI 登录。现有包沿用原来的加载方式。[插件包][pico-plugins] · [渠道接口][pico-channel] · [微信工厂与轮询][pico-weixin] · [CLI 登录][pico-cli] · [WebGUI 登录](../webgui/backend/api/weixin.go)

### 共同接口与调用时序

建议 ABI v1 使用一个导出函数 `channel_step`。输入、输出均为 UTF-8 JSON 字节。Go 从包声明核对 ABI 版本与必需导出。每次调用带 `v`、宿主生成的字符串 `id`、操作 `op`、阶段 `phase` 和 `data`。插件返回 `v`、原 `id`、结果类型 `kind` 和 `data`。账号和来源由宿主绑定，协议标识符在公共接口中使用字符串。

| 操作 | `prepare` 阶段 | `response` 阶段 |
| --- | --- | --- |
| `login.start` / `login.poll` | 按当前扫码流程生成 HTTP 请求 | 返回 `login`，包含二维码或登录状态。确认后凭据进入账号私有存储，界面只接收展示字段。过期可重新开始。 |
| `poll` | 从该账号的已提交游标生成一次 `getupdates` 请求 | 返回 `batch`，包括规范化消息列表、下一游标以及本批的私有回复上下文。 |
| `send.text` | 按目标会话、实际回复上下文和消息文本生成 `sendmessage` 请求 | 返回 `sent` 或 `error`。平台提供消息 ID 时才返回该 ID。 |

`prepare` 可以返回 `kind: "http"`，其数据描述方法、目标、头和请求体。Go 校验目标及重定向，按账号授权附加凭据、执行 HTTP，再以同一操作 ID 回调 `response`，传入 HTTP 状态和原始响应文本。插件按协议解析正文，保留数值型平台 ID 的精度。常规协议错误返回 `kind: "error"`，说明是否可重试、需重新登录或发送结果未知。调用陷阱、超时、无效 JSON 或 ID 不匹配由宿主记为调用失败。

Go 在两次短调用之间等待网络。一账号同时最多一个收信轮询，等待期间仍能发送回复。停止或换版时取消请求，按实例代次丢弃迟到回调。Go 限制调用耗时、内存、可访问的网络目标和账号状态范围。JS 插件启用所需 WASI，HTTP 由宿主执行。凭据、扫码数据和上下文令牌只流经授权操作和私有存储，日志及模型输入使用脱敏信息。[Go SDK][extism-go] · [JS PDK 的运行模型][extism-js]

### 微信一收一发与断点恢复

1. 已登录账号从本地游标收取一批消息。插件从 iLink 的 `from_user_id`、消息标识和 `item_list` 提取私聊文本，把 `context_token` 作为回复状态单独交给宿主。消息总线只接收可路由的会话、发送者、文本和宿主标注的微信来源。
2. 宿主在同一次持久化提交中写入待投递消息、回复状态和新游标，再投递给消息总线。按账号与稳定平台消息键去重，下游按同一键识别重投。当前原生实现先保存游标再分发，并在 `client_id` 缺失时生成随机 ID。移植时优先验证平台 `message_id` 能否作为稳定后备键；两者均缺失时须单测并记录去重边界。[原生收信顺序][pico-cursor] · [iLink 报文字段][pico-wire]
3. Agent 的回复经同一渠道、账号和会话返回。插件生成发送请求，宿主跟踪发送状态。请求可能已送达而回执丢失时，保留“发送结果未知”；只有能确认未送达或平台可按同一标识去重时才重试。首次切换先停旧轮询器，再导入本地账号状态并启动插件。同一账号始终只有一个轮询方。[原生回复状态][pico-state] · [回复额度][pico-budget]

### 独立插件仓库与迁移 Skill

后续创建独立的插件仓库，集中维护各渠道的源码、构建方式、合成报文样例及 Wasm 发布物。Go 宿主与公共 ABI 的权威定义归 `picoclaw_afj`，插件仓库按 ABI 版本运行同一套契约测试。WebGUI 维护通用管理入口。以下路径相对于未来的插件仓库。

- `channels/weixin-ilink/` 放首个 JS 插件、包描述和 iLink 专用测试样例。
- `.agent/skills/openclaw-to-wasm/SKILL.md` 放 OpenClaw 插件迁移方法，Skill 名为 `openclaw-to-wasm`。输入是指定的源插件、版本和目标 ABI；输出是可加载的 Wasm 包、能力对应表、可复跑的构建与测试结果。首个可用目标为渠道 v1。

迁移时先读 `openclaw.plugin.json`、实际注册入口及其依赖，区分渠道、工具和 Hooks。沿一次收发追踪账号、网络、计时器、存储与消息投递。保留可移植的报文编解码，把 Node 专属能力逐项映射到 Go 提供的操作。没有对应宿主能力时，记录具体缺口。用同一组合成报文对照原插件和 Wasm 插件，验证登录状态、消息、回复请求和错误分类，再验证重启。iLink 以现有 PicoClaw Go 实现作协议对照；迁移 Skill 面向后续选定的 OpenClaw 源插件。[OpenClaw 插件清单][oc-manifest] · [OpenClaw 渠道入口][oc-channel]

### 首轮验收

- 首轮用 Go 宿主运行 JS 插件，按[共享样例](#abi-v1-example)比较解析后的 JSON。以后增加语言时复用同一组契约测试。拒绝不支持的 ABI 主版本。单测扫码等待、已扫、确认、过期及错误响应。
- 用模拟 iLink 服务验证轮询挂起时仍能发送，取消后不接受旧回调。在批次提交前、提交后各模拟一次崩溃，检查消息可恢复且重复投递可识别。模拟发送回执丢失，检查未知结果保留。
- 真机用一个轮询方完成扫码、一次私聊收发、网关重启、再一次私聊收发。核对回复路由和本地状态恢复，运行材料只保留合成或脱敏数据。媒体能力后续按实际需求扩展。

## English

This is a proposed iteration contract. A user should be able to upgrade a channel by replacing its `.wasm` package after the Go gateway gains a common adapter. The first plugin covers Weixin iLink QR login, direct text messages and recovery after restart.

### Ownership and integration

| Component | Responsibilities |
| --- | --- |
| PicoClaw Go gateway | Extend existing package discovery and explicit activation with a channel declaration carrying its ABI major, channel type and package-local Wasm path. Validate and load the module with Extism, adapting it to the existing `Channel` interface. Own account lifecycles, cancellable HTTP, deadlines, storage, trusted origin labels, sender checks and tool permissions. |
| Weixin Wasm plugin | Implement iLink request construction and response parsing for QR login, status, polling and text delivery. Produce normalized messages, cursor updates, private reply context and protocol errors. Apply iLink reply limits and reserve capacity for the final reply. |
| CLI and WebGUI | Invoke the Go host's channel login capability and display the QR and account status. First-time setup uses a temporary login instance, starting the poller only after credentials are available. Delegate the existing WebGUI login endpoints to the host. The gateway keeps receiving messages after the UI closes. |

At the migration baseline, the fork supported Agent Plugins 1.0.0 for skills, MCP and optional hooks, and Weixin registered a compiled Go factory. WebGUI now sends QR login requests to the engine over IPC or through its standalone CLI. Integration covers the gateway factory, account configuration, CLI login and WebGUI login while preserving existing package behavior. [Plugin packages][pico-plugins] · [Channel interface][pico-channel] · [Weixin factory and poller][pico-weixin] · [CLI login][pico-cli] · [WebGUI login](../webgui/backend/api/weixin.go)

### Shared contract

ABI v1 proposes one export, `channel_step`, taking and returning UTF-8 JSON bytes through the Extism PDK. The host checks the major version and required export before activation. Input fields are `v`, a host-generated string `id`, `op`, `phase` and `data`. Outputs echo `v` and `id` and carry `kind` and `data`. The host binds account identity and origin. The shared contract represents identifiers as strings.

| Operation | `prepare` | `response` |
| --- | --- | --- |
| `login.start` / `login.poll` | Describe the next QR request. | Return `login` with a QR or status. Keep confirmed credentials in private account storage and expose display fields to the UI. An expired flow can restart. |
| `poll` | Build one `getupdates` request from the committed account cursor. | Return a `batch` of normalized messages with the next cursor and private reply-state updates. |
| `send.text` | Build `sendmessage` from the destination, actual reply context and text. | Return `sent` or `error`. Include a remote message ID only when observed. |

An `http` result describes method, destination, headers and body. Go validates destinations and redirects, applies account-scoped credentials and performs the request. It calls the `response` phase with the same operation ID, HTTP status and raw response text. The plugin preserves numeric platform identifiers when decoding. Protocol failures use `error` with a retry, reauthentication or unknown-delivery classification as applicable. Traps, deadlines, invalid JSON and mismatched IDs fail the host call.

Go waits for network I/O between short Wasm calls so a pending poll can coexist with a send. Allow one poll per account. Cancel in-flight requests on stop or replacement and discard late responses from a retired instance. The host bounds call time, memory, network destinations and account state. Enable the WASI support required for JS while routing HTTP through Go. Keep credentials, QR data and reply tokens in authorized operations and private storage. Redact logs and model-visible input. [Go SDK][extism-go] · [JS PDK execution model][extism-js]

### Receiving, replying and recovering

1. Poll from the saved cursor. The plugin maps `from_user_id`, a message identifier and `item_list` to a direct text message, returning `context_token` separately as private reply state. The bus receives routing information, sender, text and the host-assigned origin.
2. Commit the inbox entries, reply-state updates and cursor together before dispatch. Deduplicate by account and stable platform message key. Downstream consumers recognize redelivery by that same key. The native adapter advances its cursor before dispatch and generates a random ID when `client_id` is absent. Verify `message_id` as a stable fallback and document the delivery limit for inputs lacking both identifiers. [Native polling order][pico-cursor] · [iLink fields][pico-wire]
3. Route the agent's reply to the same account and conversation. The plugin builds the send request. If the receipt is lost after possible delivery, retain the unknown outcome. Retry only when non-delivery is known or the platform can deduplicate the same ID. During cutover, stop the old poller, import local account state and start the plugin with a single polling owner. [Native account state][pico-state] · [Reply limits][pico-budget]

### Future plugin repository and migration skill

A dedicated plugin repository will own channel source, builds, synthetic protocol fixtures and Wasm releases. `picoclaw_afj` owns the Go host and canonical public ABI. The plugin repository runs the contract suite for its supported ABI version. WebGUI owns the management interface. Paths below are relative to the future plugin repository.

- `channels/weixin-ilink/` holds the first JS plugin, its package declaration and iLink-specific fixtures.
- `.agent/skills/openclaw-to-wasm/SKILL.md` holds the `openclaw-to-wasm` migration method. Given a source plugin, revision and target ABI, produce a loadable package, a capability mapping and reproducible build and test results. Channel v1 is the first target.

Read the source `openclaw.plugin.json`, registration entrypoint and dependencies. Identify channels, tools and hooks, then trace an inbound message and its reply through account selection, network, timers, storage and delivery. Reuse portable protocol logic and map Node-specific dependencies to defined host operations. Record any missing capability. Replay identical synthetic fixtures against both implementations, compare login states, messages, send requests and errors, then check recovery. For iLink the existing Go adapter is the protocol reference. The migration skill applies to selected OpenClaw source plugins. [OpenClaw manifest][oc-manifest] · [Channel entrypoints][oc-channel]

### First acceptance run

- Start with the JS plugin in the Go host and compare decoded JSON against the [shared fixture](#abi-v1-example). Reuse the contract suite for each future language. Reject an unsupported ABI major. Cover waiting, scanned, confirmed, expired and erroneous QR responses.
- With an iLink simulator, send while polling, cancel and deliver a stale callback, and crash on either side of the batch commit. Check recovery and recognizable redelivery. Drop a send receipt and verify that its unknown outcome survives.
- With one active poller, complete QR login and a real direct text exchange, restart the gateway and complete another exchange. Verify routing and state recovery using only synthetic or redacted evidence. Extend to media when needed.

## ABI v1 example

以下为合成的扫码状态样例。`scaned` 是 iLink 的拼写。两个 JSON 块分别为 Go 交给 `channel_step` 的输入和期望输出。其他语言通过各自的 Extism PDK 导出同名函数、读取输入字节、写回结果字节，并用同一组合成样例验证。部署端只加载生成的 Wasm。[iLink 登录流程][pico-auth] · [Extism PDK 接口][extism-pdks]

This synthetic login fixture uses iLink's spelling `scaned`. The first JSON block is the host input, the second is the expected output. Any supported source language can export the same name with its Extism PDK, read and write the same bytes and pass the shared fixtures. Deploy the resulting Wasm module. [iLink login][pico-auth] · [Extism PDKs][extism-pdks]

```json
{
  "v": 1, "id": "sample-1", "op": "login.poll", "phase": "response",
  "data": { "http_status": 200, "body_text": "{\"status\":\"scaned\"}" }
}
```

```json
{ "v": 1, "id": "sample-1", "kind": "login", "data": { "state": "scanned" } }
```

JS 示例展示扫码等待、已扫和过期三个状态分支。确认登录要另外处理凭据和账号状态。JS 作者通过 `extism-js` 将脚本和 QuickJS 运行时打成 Wasm；部署端使用 Go SDK。下面的声明供 `extism-js` 生成导出绑定。[JS 构建示例][extism-js]

The JS excerpt handles waiting, scanned and expired. Confirmed login also requires the credential and account-state path. Build the script and its QuickJS runtime together with `extism-js` and load the module in the Go SDK. The declaration below defines the export for the JS build. [JS build example][extism-js]

```js
function channel_step() {
  const request = JSON.parse(Host.inputString());
  if (
    request.v !== 1 || typeof request.id !== "string" ||
    request.op !== "login.poll" || request.phase !== "response" ||
    request.data?.http_status !== 200
  ) {
    throw new Error("Input outside the login-status example");
  }
  const status = JSON.parse(request.data.body_text).status;
  const states = new Map([["wait", "waiting"], ["scaned", "scanned"], ["expired", "expired"]]);
  const state = states.get(status);
  if (!state) {
    throw new Error("Login status outside this example");
  }
  Host.outputString(JSON.stringify({ v: 1, id: request.id, kind: "login", data: { state } }));
}
module.exports = { channel_step };
```

```ts
declare module "main" {
  export function channel_step(): I32;
}
```

```sh
extism-js plugin.js -i plugin.d.ts -o weixin.wasm
```

[pico-plugins]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/docs/guides/plugins.md
[pico-channel]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/base.go#L25-L34
[pico-weixin]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/weixin/weixin.go
[pico-cli]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/cmd/picoclaw/internal/auth/weixin.go
[pico-cursor]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/weixin/weixin.go#L264-L295
[pico-state]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/weixin/state.go
[pico-budget]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/weixin/reply_budget.go
[pico-wire]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/weixin/types.go#L134-L169
[pico-auth]: https://github.com/sky5454/picoclaw_afj/blob/3d6142cf89d1e04692f35c82d651d15d511b4d76/pkg/channels/weixin/auth.go
[extism-go]: https://github.com/extism/go-sdk/blob/4e78694420e224825de7a26be50e5a811baaabff/README.md
[extism-js]: https://github.com/extism/js-pdk/blob/beacc9ad9e6bac6250143980b669d2e6c68aaa18/README.md
[extism-pdks]: https://extism.org/docs/quickstart/plugin-quickstart/
[oc-manifest]: https://docs.openclaw.ai/plugins/manifest
[oc-channel]: https://docs.openclaw.ai/plugins/sdk-channel-plugins
