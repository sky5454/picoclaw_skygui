# PicoClaw WebGUI release packages

[简体中文](#简体中文)

| Platform | Pure Web archive |
| --- | --- |
| Windows x64 | `PicoClaw-WebGUI-windows-amd64.zip` |
| Windows ARM64 | `PicoClaw-WebGUI-windows-arm64.zip` |
| Linux x64 | `PicoClaw-WebGUI-linux-amd64.tar.gz` |
| Linux ARM64 | `PicoClaw-WebGUI-linux-arm64.tar.gz` |

Each archive contains the Web server with its embedded frontend and the companion Core pinned by `webgui/go.mod` for the same platform and architecture. The [releases page](https://github.com/sky5454/picoclaw_skygui/releases) also provides the Windows x64 desktop installer, standalone `picoclaw.exe` and `SHA256SUMS.txt`.

### Run pure Web on Windows

Extract the whole ZIP into a writable directory. Create a private text file containing a single-line dashboard password of at least 8 characters and at most 72 UTF-8 bytes. Save it as UTF-8 without a BOM. From the extracted directory, run:

```powershell
.\bin\picoclaw-web.exe -password-file 'C:\path\to\dashboard-password.txt'
```

Open <http://127.0.0.1:18800/> and sign in. The server starts the sibling Core via local IPC. It runs in the foreground and uses the browser directly. Data and temporary files default to the extracted directory's `data` and `cache\tmp`. Stop with Ctrl+C. Once the profile has a password, omit `-password-file` on subsequent starts. For Linux and Docker instructions, see the [server guide](linux-web-server.md).

### Build and verify a release

On Windows x64, `.\webgui\build.ps1 -PackageRelease` makes both Windows Web archives alongside the installer and standalone Core. On Linux, `GOARCH=amd64 bash webgui/build.sh` or `GOARCH=arm64 bash webgui/build.sh` selects the matching archive. Both build scripts use the Go version and Core revision pinned in `webgui/go.mod`.

Run [WebGUI release](https://github.com/sky5454/picoclaw_skygui/actions/workflows/webgui-release.yml) manually on the candidate branch to build and download verified artifacts. The workflow builds the frontend once and reuses it for every package. It checks both executable architectures and the pinned Core in every archive, starts the Windows x64 and both Linux archives, and runs a browser smoke test on Linux x64. Pushing a new `webgui-*` tag runs the same checks and attaches the assets and checksums to a draft for review.

## 简体中文

| 平台 | 纯 Web 压缩包 |
| --- | --- |
| Windows x64 | `PicoClaw-WebGUI-windows-amd64.zip` |
| Windows ARM64 | `PicoClaw-WebGUI-windows-arm64.zip` |
| Linux x64 | `PicoClaw-WebGUI-linux-amd64.tar.gz` |
| Linux ARM64 | `PicoClaw-WebGUI-linux-arm64.tar.gz` |

每个压缩包都包含内嵌前端的 Web 服务和同平台同架构的配套 Core，版本由 `webgui/go.mod` 锁定。[发布页](https://github.com/sky5454/picoclaw_skygui/releases) 同时提供 Windows x64 桌面安装包、独立 `picoclaw.exe` 和 `SHA256SUMS.txt`。

### 在 Windows 上运行纯 Web

将整个 ZIP 解压到可写目录。新建仅自己可访问的文本文件，写入一行面板密码，至少 8 个字符，UTF-8 编码最多 72 字节，并以无 BOM 的 UTF-8 保存。然后在解压目录运行上方命令。

打开 <http://127.0.0.1:18800/> 并登录。Web 服务在前台运行，使用本机 IPC 启动同目录的 Core，界面直接在浏览器中打开。数据与临时文件默认保存在解压目录下的 `data` 和 `cache\tmp`。按 Ctrl+C 停止。面板已设置密码后，重启可省略 `-password-file`。Linux 和 Docker 用法见[服务器部署指南](linux-web-server.md#简体中文)。

### 构建与验收发布

在 Windows x64 运行 `.\webgui\build.ps1 -PackageRelease`，生成两个 Windows 纯 Web 包、桌面安装包和独立 Core。在 Linux 用 `GOARCH=amd64 bash webgui/build.sh` 或 `GOARCH=arm64 bash webgui/build.sh` 指定目标架构。两个脚本都沿用 `webgui/go.mod` 锁定的 Go 工具链和 Core 版本。

在候选分支手动运行 [WebGUI release](https://github.com/sky5454/picoclaw_skygui/actions/workflows/webgui-release.yml) 可构建、验收和下载构件。所有包复用一次前端构建。流程核对每个包内程序的架构和 Core 固定版本，并实际启动 Windows x64 和两个 Linux 包。Linux x64 还会跑浏览器测试。推送新的 `webgui-*` 标签后，流程会运行同样的检查，并将产物和校验值附到发布草稿。
