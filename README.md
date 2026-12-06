# PicoClaw Desktop and WebGUI

[简体中文](#简体中文)

PicoClaw provides an engineering workbench in a Windows desktop window and a browser. Both connect to the same local service, so you can continue a conversation from either entry point.

![English workbench with a demonstration conversation, tool activity, and the session overview](docs/screenshots/desktop-workspace-en.png)

## Get started

1. Download the Windows x64 installer, `PicoClaw-WebGUI-windows-amd64-setup.exe`, from the [releases page](https://github.com/sky5454/picoclaw_skygui/releases). Choose an installation directory, such as `I:\Apps\PicoClaw`.
2. Open `bin\picoclaw-desktop.exe` and set a dashboard password. To use the same instance in a browser, open the [local workbench](http://127.0.0.1:18800/).
3. Go to **Models → Add Model**, configure your provider or local endpoint, and set a default model. Return to **Workspace → New Chat** to start a conversation. For command execution, see [Local workbench shell](webgui/README.en.md#local-workbench-shell).

The installer includes the desktop/web host and the agent executable. Download the standalone `picoclaw.exe` from the same release for CLI use. To upgrade, quit from the tray and select your existing installation directory so the installer preserves your data.

The optional Weixin iLink Wasm driver supports QR binding, direct text messaging, and recovery after a gateway restart. See the [Extism channel plugin guide](docs/extism-channel-plugins.md#english).

[Pure Web downloads for Windows and Linux, x64 and ARM64](docs/webgui-release.md) · [Linux server deployment and Docker Compose](docs/linux-web-server.md).

## Build from source

From the repository root, run `.\webgui\build.ps1` to build the workbench and the companion agent on Windows. The [English user and development guide](webgui/README.en.md) covers the interface, build options, data location, native file dialogs, and frontend development.

The engine lives in [picoclaw_afj · webgui_core](https://github.com/sky5454/picoclaw_afj/tree/webgui_core). The historical Flutter client is archived under [bak/flutter](bak/README.md). The former bundled launcher is preserved in the [GUI archive branch](https://github.com/sky5454/picoclaw_skygui/tree/feature/archive/bak/legacy-launcher).

---

## 简体中文

PicoClaw 为 Windows 桌面端和浏览器提供同一个工程工作台。两个入口连接同一本机服务，可从任一入口继续会话。

![中文工作台，展示演示会话、工具活动和会话概览](docs/screenshots/desktop-workspace-zh.png)

### 快速开始

1. 从[发布页](https://github.com/sky5454/picoclaw_skygui/releases)下载 Windows x64 安装包 `PicoClaw-WebGUI-windows-amd64-setup.exe`，选择安装目录，例如 `I:\Apps\PicoClaw`。
2. 打开 `bin\picoclaw-desktop.exe` 并设置面板密码。也可以在浏览器中打开同一实例的[本机工作台](http://127.0.0.1:18800/)。
3. 打开「模型 → 添加模型」，填写服务商或本机端点并设置默认模型。回到「工作台 → 新建对话」即可开始。需要执行命令时，参见[本机工作台 Shell](webgui/README.md#本机工作台-shell)。

安装包包含桌面/Web 宿主和 Agent 程序。仅使用命令行时，可从同一发布页下载独立的 `picoclaw.exe`。升级前从托盘退出，再用新版安装包选择原安装目录，即可保留已有数据。

可选用微信 iLink Wasm 驱动扫码绑定、私聊收发文本，并在网关重启后恢复。具体步骤见 [Extism 渠道插件指南](docs/extism-channel-plugins.md#中文)。

[Windows 和 Linux 纯 Web 下载（x64 与 ARM64）](docs/webgui-release.md#简体中文) · [Linux 服务器与 Docker Compose 部署](docs/linux-web-server.md#简体中文)。

### 从源码构建

在 Windows 上，从仓库根目录运行 `.\webgui\build.ps1` 即可构建工作台和配套 Agent。[中文使用与开发手册](webgui/README.md)介绍界面、构建选项、数据目录、原生文件对话框和前端开发。

引擎由 [picoclaw_afj · webgui_core](https://github.com/sky5454/picoclaw_afj/tree/webgui_core) 维护，历史 Flutter 客户端存档于 [bak/flutter](bak/README.md)，旧版内置工作台源码归档在 [GUI 仓库的历史分支](https://github.com/sky5454/picoclaw_skygui/tree/feature/archive/bak/legacy-launcher)。
