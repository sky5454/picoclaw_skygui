# PicoClaw 桌面版与 WebGUI

[English](README.en.md) · 简体中文

PicoClaw 桌面版使用 Wails v3 提供原生窗口和系统托盘。桌面窗口与浏览器共用 Go 服务、面板登录、会话、管理 API 和 WebSocket。聊天和工具执行由配套的 `picoclaw.exe gateway` 提供。

WebGUI 仓库维护前端和后端，Agent 引擎由本体仓库的 `webgui_core` 分支维护。Windows 后端通过当前用户专用的命名管道访问引擎，Unix 平台使用 Unix 域套接字。聊天、附件和健康检查都经过这条连接。浏览器和桌面窗口都访问面板地址。升级时请成对替换两个程序，先从旧版托盘退出以释放原网关。

启用 LINE 时，请把回调 URL 指向 WebGUI 面板的地址，并保留配置的回调路径。启用 A2A 服务端或 MaixCam 时，由 WebGUI 后端监听对应渠道配置的端口，再通过本地 IPC 转给引擎。

| 目录 | 职责 |
| --- | --- |
| `backend/` | 绑定监听地址，加载配置，挂载管理 API 和认证中间件，管理网关子进程 |
| `cmd/picoclaw-desktop/` | 原生窗口、系统托盘、单实例管理、浏览器模式和程序更新 |
| `desktopbridge/` | 为受信任的桌面窗口提供原生文件对话框和一次性文件传输 |
| `frontend/` | Vue 3 与 Arco 工作台外壳，复用 React 会话和管理页面。Vite 产物嵌入桌面程序 |

## 第一次对话

1. 打开已安装的桌面程序并设置面板密码。也可以访问 [127.0.0.1:18800](http://127.0.0.1:18800/)，用同一面板密码登录浏览器版。
2. 打开「模型 → 添加模型」，选择服务商，填写「模型别名」和「模型标识符」，并按服务要求填写基础 URL 或凭据。选中「默认模型」可在保存时将它设为默认。若已有兼容 OpenAI 的服务，请填写该服务以 `/v1` 结尾的基础 URL 和它提供的模型标识符。
3. 打开「工作台 → 新建对话」。输入区域显示当前模型，左栏可找回「工程历史」和「已归档聊天」。顶部工具栏的「语言」菜单可切换界面语言。

![中文工作台，展示工程历史、最终回复及会话概览中的工具活动](../docs/screenshots/desktop-workspace-zh.png)

后端提供思考内容或工具调用记录时，可展开「思考 · 工具调用」查看。工具执行记录会显示已提供的输入和结果，最终回复在记录下方。展开右侧的「会话概览」，可查阅工具涉及的文件、Agent 活动和近期工具调用。截图使用演示会话和配置。


## Windows 构建和启动

构建脚本支持 Windows x64 和 ARM64。需要 Git、Go 1.27.4 或更高版本，以及 Node.js 和 Corepack。运行桌面窗口需要 Microsoft Edge WebView2 Runtime。项目通过 Go 模块固定 Wails v3 版本。前端支持的 Node.js 版本与锁定的 pnpm 版本见 [package.json](frontend/package.json)。

在仓库根目录运行以下命令。脚本会使用锁文件安装前端依赖，构建页面，再生成两个配套的 Windows 程序。

```powershell
.\webgui\build.ps1
.\webgui\build\picoclaw-desktop.exe
```

首次打开工作台时设置面板密码。关闭窗口会将应用留在托盘。托盘菜单可打开桌面窗口或网页版，也可以重启网关。桌面和浏览器可以同时连接同一实例。选择「退出」会停止桌面服务及它启动的网关。同一个数据目录再次启动桌面程序时，会唤醒已有窗口。

用 `.\webgui\build.ps1 -DesktopOnly` 可以单独构建桌面和 Web 后端。运行时把相配的核心放在同目录，或通过 `PICOCLAW_BINARY` 指定。使用独立构建的核心打包时，运行 `.\webgui\build.ps1 -PackageRelease -CoreBinary 'I:\build\picoclaw.exe'`。脚本从 Go 二进制元数据核对命令、系统、架构和固定版本，原样打包该文件。

### 打包与安装 Windows x64 发布版

在 Windows x64 的仓库根目录运行 `.\webgui\build.ps1 -PackageRelease`。发布文件位于 `webgui/build/release`，包括独立的 `picoclaw.exe`、`PicoClaw-WebGUI-windows-amd64-setup.exe` 和两个 [Windows 纯 Web 压缩包](../docs/webgui-release.md#简体中文)。

双击安装包，选择或新建一个安装目录。打开该目录中的 `bin\picoclaw-desktop.exe` 即可启动工作台，首次启动会初始化 `data`。升级时先从托盘退出桌面版并停止该目录下运行的 PicoClaw，再用新版安装包选择原目录。安装包会成对替换 `bin` 内的两个程序，并保留已有数据、缓存及其他文件。

自动化安装可用 PowerShell 等待进程结束并获取退出码。

```powershell
$setup = Start-Process -FilePath '.\PicoClaw-WebGUI-windows-amd64-setup.exe' `
    -ArgumentList '-dir "I:\Apps\PicoClaw 工作台"' -Wait -PassThru -WindowStyle Hidden
$setup.ExitCode
```

### 启动模式与数据目录

```powershell
# 指定数据目录，再启动桌面窗口
$env:PICOCLAW_HOME = 'I:\PicoClaw\data'
.\webgui\build\picoclaw-desktop.exe

# 隐藏启动，之后从系统托盘打开窗口
.\webgui\build\picoclaw-desktop.exe -start-hidden

# 只启动浏览器版所需的服务，再手动打开面板
.\webgui\build\picoclaw-desktop.exe -console -no-browser
```

默认面板地址为 `http://127.0.0.1:18800`。`-console` 启动浏览器模式，默认打开系统浏览器。加 `-no-browser` 可手动打开面板。在桌面模式下，`-no-browser` 等同于 `-start-hidden`。可用 `-host` 和 `-port` 覆盖监听地址和端口，桌面窗口需要可用的本机回环地址。

直接启动或开机自启时，如果程序位于 `bin` 目录，其上一级已有 `data` 和 `cache/tmp` 目录，就默认使用这套安装的 `data`，并把临时文件放在 `cache/tmp`。显式设置的数据目录或配置路径优先。

一般安装使用 `~/.picoclaw`。可以用 `PICOCLAW_HOME` 指定数据目录。配置文件默认是该目录的 `config.json`，也可以使用 `PICOCLAW_CONFIG` 或最后一个位置参数指定。Windows 的 WebView2 配置和缓存位于数据目录下的 `desktop/webview2`。`PICOCLAW_BINARY` 可指定网关程序，默认使用同目录的 `picoclaw.exe`。并行预览使用独立的数据目录和面板端口。每个数据目录对应独立的引擎 IPC 地址。

### 原生文件操作与浏览器

桌面窗口使用 Wails 原生对话框选择文件和文件夹，以及选择导出的保存位置。选定的文件通过限时、一次性的传输凭据读写。传输同时要求面板登录和桌面窗口凭据。浏览器版在各项功能支持的范围内使用浏览器的文件选择、剪贴板与下载功能。

`backend.Start` 返回普通面板地址 `URL` 和用于本地启动的 `LaunchURL`。`LaunchURL` 可能携带一次性登录凭据，桌面窗口的启动地址还会附加进程内的原生桥接凭据。日志和对外展示使用普通的 `URL`。

新 Go 宿主从 `github.com/sky5454/picoclaw_skygui/webgui/backend` 导入后端。原 `webgui/core` 根包继续提供 `Start`、`Options` 和 `Server`，兼容已有的嵌入代码。[后端入口](backend/server.go)

## 本机工作台 Shell

在「通用 → 配置」中设置项目的「工作目录」，并启用「限制工作目录访问」。「运行命令」下的「允许命令执行」是总开关。「允许本机工作台执行命令」默认关闭，适用于桌面窗口和直接登录本机回环地址的浏览器。「允许远程命令执行」（`allow_remote`）独立控制消息渠道等远程会话。保存配置，若页面提示重启网关则按提示操作。工作目录限制和命令审批规则仍然生效。Vite 开发代理会转发请求，验证本机权限请访问实际后端地址。

![本机工作台允许执行命令，远程权限关闭，使用演示配置](../docs/screenshots/local-exec-settings-zh.png)

Windows 设置中可以选择登录时静默启动。开启轻量模式后，关闭窗口会在设置的等待时间后释放 WebView，网关继续接收消息；从托盘再次打开会重建窗口。

## 前端开发

先启动 `picoclaw-desktop.exe -console -no-browser`，再在 `webgui/frontend` 中运行 `corepack.cmd pnpm dev --port 5179 --strictPort`。Vite 将管理 API、媒体和 WebSocket 转给 18800。在浏览器登录后即可预览页面，保存源码会触发热更新。[工作台](http://127.0.0.1:5179/) · [主题包](themes/README.md)

## WebGUI 分支起点

GUI 重构以本仓库 `main` 的 `v0.1.4` 快照为起点。`webgui` 使用独立的 Git 历史，首个提交保留了该快照的文件，并加入可嵌入的 Web Launcher。原始基线见 [main 提交 d689c94c1b67f625f70ec4111a9aa3f01be9cbb3](https://github.com/sky5454/picoclaw_skygui/commit/d689c94c1b67f625f70ec4111a9aa3f01be9cbb3)。

## 跟进引擎更新

本次移植自 [sky5454/picoclaw_afj 的 3d6142cf89d1](https://github.com/sky5454/picoclaw_afj/tree/3d6142cf89d1e04692f35c82d651d15d511b4d76/web)。引擎沿用原 Go 模块名 `github.com/sipeed/picoclaw`，本模块在 [go.mod](go.mod) 中将它固定到个人 fork。标准模块依赖和校验和使单独检出 GUI 仓库即可编译。

引擎 fork 同步上游后，将 GUI 的 `require` 和 `replace` 固定到已验证的 Core 提交，核对其依赖替换项并运行 `go mod tidy`。上游 Launcher 的功能修复通过对比上次移植基线选择性移入本仓库。Core 分支的历史实现位于 `bak/legacy-launcher/`。[引擎上游](https://github.com/afjcjsbx/picoclaw)

在 `webgui` 中运行 Go 测试，在 `webgui/frontend` 中运行页面测试。

```powershell
go test -p=2 -tags production,goolm,stdjson ./...
Push-Location frontend
corepack.cmd pnpm exec vitest run --maxWorkers=1
Pop-Location
```

源代码的许可证和第三方声明见 [LICENSE](LICENSE) 和 [NOTICE.md](NOTICE.md)。
