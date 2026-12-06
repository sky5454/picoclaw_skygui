# PicoClaw WebGUI

Windows 桌面与浏览器共用一个工程工作台。Wails v3 提供桌面窗口、原生文件选择和托盘。两个入口共用 WebGUI 后端，使用同一个数据目录，可以从任一入口继续已有会话。

![PicoClaw 中文日间工作台，使用演示会话展示执行记录和会话概览](docs/screenshots/desktop-workspace.png)

## 安装

从[发布页](https://github.com/sky5454/picoclaw_skygui/releases)下载 `PicoClaw-WebGUI-windows-amd64-setup.exe`，选择安装目录，例如 `I:\Apps\PicoClaw`。打开 `bin\picoclaw-desktop.exe` 启动。首次设置面板密码和模型后，工作台自动启动配套引擎。浏览器可访问同一实例的 [本机工作台](http://127.0.0.1:18800/)。

安装包同时包含桌面、Web 服务和核心程序。单独下载 `picoclaw.exe` 可运行核心 CLI。覆盖升级前从托盘退出，重新选择原安装目录，即可保留模型配置、会话和工作区。

支持渠道 ABI v1 的配套核心可选用微信 iLink Wasm 驱动。扫码、私聊文本收发、重启恢复与驱动切换步骤见 [Extism 渠道插件](docs/extism-channel-plugins.md#中文)。

## 开发

| 部分 | 维护位置 |
| --- | --- |
| 桌面与浏览器、Go 后端、安装包 | 本仓库的 [webgui](webgui/README.md) |
| Agent、模型执行、渠道、命令权限、私有 IPC | [picoclaw_afj · webgui_core](https://github.com/sky5454/picoclaw_afj/tree/webgui_core) |
| 历史 Flutter 与 Android 等平台实践 | [bak/flutter](bak/README.md) |

在 Windows 上从仓库根目录运行 `.\webgui\build.ps1` 构建配套程序。工作台单独构建、指定核心打包、主题和调试说明见[中文手册](webgui/README.md)或 [English build and runtime guide](webgui/README.en.md)。

## English

PicoClaw WebGUI runs the same workbench in a Wails v3 desktop window and a browser. The Windows installer includes both the desktop/web host and the agent executable. Start `bin\picoclaw-desktop.exe` in the installation directory. For CLI use, download the standalone core from the same release. The screenshot shows a demonstration conversation. [Downloads](https://github.com/sky5454/picoclaw_skygui/releases) · [Build and runtime guide](webgui/README.en.md)

The optional Weixin iLink Wasm driver supports QR binding, direct text messaging, and recovery after a gateway restart. [Extism channel plugin setup](docs/extism-channel-plugins.md#english)
