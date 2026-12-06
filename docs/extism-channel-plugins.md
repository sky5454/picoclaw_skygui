# Extism 渠道插件 / Extism channel plugins

## 中文

支持渠道 ABI v1 的配套核心可以显式启用微信 iLink Wasm 驱动。微信默认使用内置 Go 驱动。Wasm 驱动支持 CLI 与 WebGUI 扫码绑定、个人私聊文本收发，以及网关重启后从已提交的游标恢复。群聊和媒体传输不在当前支持范围内。

### 启用与恢复内置驱动

在现有安装目录打开 PowerShell，确认从托盘退出桌面端或停止独立网关。取得可信的 `weixin-ilink` 插件包，将 `plugin.json` 和 `channel.wasm` 保持在同一目录。将命令中的包目录换成解包后的实际路径。

```powershell
.\bin\picoclaw.exe plugin add weixin-ilink --path 'I:\Plugins\weixin-ilink' --enable
```

已登记的包使用 `.\bin\picoclaw.exe plugin enable weixin-ilink`。修改后重新启动桌面端或网关。已有账号沿用绑定，首次绑定或登录过期时，可在 WebGUI 微信渠道页面扫码，也可运行 `.\bin\picoclaw.exe auth weixin`。停掉其他也在轮询该账号的网关。显式启用的插件加载失败时，检查插件目录和网关错误。

恢复内置驱动时，停止网关，运行 `.\bin\picoclaw.exe plugin disable weixin-ilink` 后再启动。核心负责交接账号的轮询状态。

### 状态与验收

宿主把游标、待投递的私聊文本、回复上下文和发送结果保存在数据目录的 `plugin-data/.channel-state/` 下，按账号分存 SQLite。入站批次及其游标一同提交，重启后可继续投递待处理消息。发送结果未知时，宿主保留该状态并避免自动重发。账号凭据和回复上下文由宿主处理，保留在私有数据目录中。备份和诊断材料应避免包含账号凭据、回复令牌和私聊正文。

合成集成测试覆盖扫码、私聊文本收发和重启恢复。真实微信账号仍应单独验证扫码、一次收发、网关重启和再次收发。通用渠道管理界面、其他渠道与媒体能力属于后续草案。

## English

A companion core with channel ABI v1 can explicitly enable the Weixin iLink Wasm driver. Weixin uses the built-in Go driver by default. The Wasm driver supports QR binding through the CLI and WebGUI, direct text messaging, and resuming from a committed cursor after a gateway restart. Groups and media are outside the current scope.

### Enable the plugin or restore the built-in driver

Open PowerShell in the installation directory. Quit the desktop app from the tray or stop a standalone gateway. Obtain a trusted `weixin-ilink` package with `plugin.json` and `channel.wasm` in the same directory. Replace the example path with the unpacked package directory.

```powershell
.\bin\picoclaw.exe plugin add weixin-ilink --path 'I:\Plugins\weixin-ilink' --enable
```

For an existing entry, run `.\bin\picoclaw.exe plugin enable weixin-ilink`. Restart the desktop app or gateway after changing the selection. An existing account binding carries over. For first-time binding or an expired login, scan the code on the WebGUI Weixin channel page or run `.\bin\picoclaw.exe auth weixin`. Stop other gateways polling the same account. If an explicitly enabled driver fails to load, check the package directory and gateway error.

To restore the built-in driver, stop the gateway, run `.\bin\picoclaw.exe plugin disable weixin-ilink`, and start it again. The core hands the account's polling state over to the selected driver.

### State and verification

The host keeps cursors, queued direct text, reply context, and send outcomes in per-account SQLite databases under `plugin-data/.channel-state/` in the data directory. It commits inbound batches with their cursors so pending messages can resume after a restart. It records an unknown send outcome and avoids automatic retries in that case. The host manages account credentials and reply context as private data. Omit credentials, reply tokens, and direct message text from shared backups and diagnostic reports.

Synthetic integration tests cover QR login, direct text delivery and replies, and recovery after a restart. Verify the live account separately by scanning its QR code, exchanging texts, restarting the gateway, and exchanging texts again. A general-purpose channel manager, additional channels, and media capabilities remain proposals.

## Channel ABI v1

The package's `extensions["picoclaw.channel"]` declares `abi: 1`, `type: "weixin"`, and a package-relative Wasm filename. Extism exposes `channel_step`, which reads and writes UTF-8 JSON. The host calls `prepare` to get a request plan, performs account-scoped HTTP, and calls `response` with the same operation ID. Implemented operations are `login.start`, `login.poll`, `poll`, and `send.text`. The Go core defines the ABI and owns account policy, network I/O, and durable state. The Wasm package implements the iLink wire protocol. [Go host and ABI](https://github.com/sky5454/picoclaw_afj/tree/webgui_core/pkg/plugins/channelwasm) · [WebGUI QR integration](../webgui/backend/api/weixin.go)

### Synthetic ABI example

`scaned` is the iLink wire spelling. The host passes this input to `channel_step`.

```json
{
  "v": 1, "id": "sample-1", "op": "login.poll", "phase": "response",
  "data": { "http_status": 200, "body_text": "{\"status\":\"scaned\"}" }
}
```

The module returns this status for the host to display.

```json
{ "v": 1, "id": "sample-1", "kind": "login", "data": { "state": "scanned" } }
```
