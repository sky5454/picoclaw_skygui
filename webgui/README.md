# PicoClaw WebGUI

[English](README.en.md) · 简体中文

`webgui/core` 是可嵌入的 Go 服务。浏览器启动器和未来的桌面窗口可以共用管理 API、面板登录、会话、WebSocket 代理和网关生命周期。聊天和工具执行由同目录的 `picoclaw.exe gateway` 提供。

| 目录 | 职责 |
| --- | --- |
| `core/` | 绑定监听地址，加载配置，挂载管理 API 和认证中间件，管理网关子进程 |
| `cmd/picoclaw-launcher/` | 浏览器和托盘入口，处理启动参数、信号、日志和程序更新 |
| `frontend/` | Vue 3 与 Arco 工作台外壳，复用 React 会话和管理页面。Vite 产物随 Go 启动器嵌入 |

## Windows 构建和启动

需要 Git、Go 1.27.4 或更高版本，以及附带 Corepack 的 Node.js，或已单独安装 Corepack 的 Node.js。前端支持的 Node.js 版本与锁定的 pnpm 版本见 [package.json](frontend/package.json)。

在仓库根目录运行以下命令。脚本会使用锁文件安装前端依赖，构建页面，再生成两个配套的 Windows 程序。

```powershell
.\webgui\build.ps1
.\webgui\build\picoclaw-launcher.exe
```

默认面板地址为 `http://127.0.0.1:18800`，启动器使用 `PICOCLAW_HOME` 指定的数据目录。首次启动可在面板设置密码。使用已有数据目录时应先退出使用同一目录的启动器。并行预览需要独立的数据目录、面板端口和网关端口。

## 嵌入桌面窗口

开发时可保留已有 Launcher，在 `webgui/frontend` 目录运行 `corepack pnpm dev --port 5179 --strictPort`。浏览器从新工作台发起请求，Vite 把管理 API、媒体和 WebSocket 转给 18800。登录使用现有面板密码；保存源码后页面会热更新。[工作台](http://127.0.0.1:5179/) · [主题包](themes/README.md)

`core.Start` 返回可供本地窗口打开的地址。业务 API 和 WebSocket 使用相同的源和面板登录。宿主控制窗口、日志和退出时机。一个进程共享一个服务实例。以下函数可放入同一 Go 模块的桌面入口。如果宿主使用独立的 go.mod，需要将本模块的 replace 项同步到宿主主模块。

```go
import (
    "github.com/sky5454/picoclaw_skygui/webgui/core"
    "github.com/sky5454/picoclaw_skygui/webgui/frontend"
)

func runWindow(showAndWait func(string) error) error {
    files, err := frontend.Bundle()
    if err != nil {
        return err
    }
    server, err := core.Start(core.Options{Frontend: files, LocalAutoLogin: true})
    if err != nil {
        return err
    }
    defer server.Close()
    return showAndWait(server.LaunchURL)
}
```

`LaunchURL` 可能携带一次性本地登录凭据，应直接传入窗口。展示普通地址时使用 `URL`。宿主也可传入自己的 `fs.FS`，或省略 `Frontend` 只使用服务。关闭服务会释放监听端口并回收它启动的网关，接管已运行网关时由原宿主管理退出。程序更新由宿主提供 `Options.UpdateSelf` 回调。

## WebGUI 分支起点

GUI 重构以本仓库 `main` 的 `v0.1.4` 快照为起点。`webgui` 使用独立的 Git 历史，首个提交保留了该快照的文件，并加入可嵌入的 Web Launcher。原始基线见 [main 提交 d689c94c1b67f625f70ec4111a9aa3f01be9cbb3](https://github.com/sky5454/picoclaw_skygui/commit/d689c94c1b67f625f70ec4111a9aa3f01be9cbb3)。

## 跟进引擎更新

本次移植自 [sky5454/picoclaw_afj 的 3d6142cf89d1](https://github.com/sky5454/picoclaw_afj/tree/3d6142cf89d1e04692f35c82d651d15d511b4d76/web)。引擎沿用原 Go 模块名 `github.com/sipeed/picoclaw`，本模块在 [go.mod](go.mod) 中将它固定到个人 fork。标准模块依赖和校验和使单独检出 GUI 仓库即可编译。

引擎 fork 同步 [afjcjsbx/picoclaw](https://github.com/afjcjsbx/picoclaw) 后，更新 `go.mod` 中引擎的 `require` 和 `replace` 版本，并核对引擎依赖的替换项。按上次移植提交对比 `web/backend` 和 `web/frontend`，选择适用改动，运行 `go mod tidy` 后重新构建。

在 `webgui` 中运行 Go 测试，在 `webgui/frontend` 中运行页面测试。

```powershell
go test -p=2 -tags goolm,stdjson ./...
Push-Location frontend
corepack.cmd pnpm exec vitest run --maxWorkers=1
Pop-Location
```

源代码的许可证和第三方声明见 [LICENSE](LICENSE) 和 [NOTICE.md](NOTICE.md)。
