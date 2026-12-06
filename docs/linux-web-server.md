# PicoClaw WebGUI on a Linux server

[简体中文](#简体中文)

Run `picoclaw-web` on the server and open the workbench in a browser. The Web host serves the bundled frontend and starts the companion `picoclaw` process. Core communicates with the host over a Unix-domain socket. A display server and a model are optional for starting the workbench.

### Binary deployment

Download the Linux amd64 or arm64 tarball matching your server from the [releases page](https://github.com/sky5454/picoclaw_skygui/releases). Alternatively, run `bash webgui/build.sh` in a Linux checkout with Go, Node 22 and Corepack. The archive for the host architecture is written to `webgui/build/`. [WebGUI release packages](webgui-release.md) lists the filenames and the pre-release verification workflow.

From the directory containing the tarball, run these commands in Bash as the account that will own the service. Substitute `arm64` for `amd64` when using the arm64 archive. Choose a private data directory on a volume with enough space.

```bash
tar -xzf PicoClaw-WebGUI-linux-amd64.tar.gz
install -d -m 700 "$HOME/.config/picoclaw-server" "$HOME/.local/share/picoclaw-server"
export PICOCLAW_PASSWORD_FILE="$HOME/.config/picoclaw-server/dashboard-password"
(umask 077; read -rsp 'Initial dashboard password: ' password && printf '%s\n' "$password" > "$PICOCLAW_PASSWORD_FILE")
printf '\n'
./PicoClaw-WebGUI-linux-amd64/bin/picoclaw-web \
    -home "$HOME/.local/share/picoclaw-server" -password-file "$PICOCLAW_PASSWORD_FILE"
```

Use a single-line password of at least 8 characters and at most 72 UTF-8 bytes. The server listens on `127.0.0.1:18800` by default. From your workstation, run `ssh -L 18800:127.0.0.1:18800 user@server`, then open <http://127.0.0.1:18800/> and sign in. Configure a model in the dashboard when you are ready to run an agent.

Keep both executables together. Stop the foreground service with Ctrl+C or send SIGTERM. To upgrade, stop the service, replace both executables, and start again with the same `-home`. On subsequent starts the password is read from the profile's stored hash and you can omit `-password-file`.

### Docker Compose

From the repository root, create the password file as above. Compose mounts that file as a secret. For a standard Linux Docker installation the container runs as UID 10001 and must be able to read the file. The example keeps its parent directory private while granting read access to the mounted file.

```bash
export PICOCLAW_PASSWORD_FILE="$HOME/.config/picoclaw-server/dashboard-password"
chmod 700 "$(dirname "$PICOCLAW_PASSWORD_FILE")"
chmod 444 "$PICOCLAW_PASSWORD_FILE"
docker compose -f webgui/compose.yaml up -d --build
docker compose -f webgui/compose.yaml logs --tail=50
```

Use the same SSH tunnel and browser address. Compose publishes the dashboard on host loopback and keeps the profile in a named volume at `/var/lib/picoclaw`. Use `docker compose -f webgui/compose.yaml down` to stop and retain the volume. Keep the secret file available for Compose when recreating the container.

The dashboard login currently grants access to configuration and gateway management. Bind this service to a trusted administration endpoint. A chat-only connection with independent credentials and a separately trusted control IPC is planned; this server currently retains the same management interface as the desktop. The contract design calls for a versioned HTTP description (such as OpenAPI), separate WebSocket event schemas, build-time client checks, CI breaking-change detection, and negotiation between separately installed versions.

Native installers such as `.deb` can reuse the two executables and the same data layout. This deployment ships a tarball and a Docker build recipe.

## 简体中文

在服务器上运行 `picoclaw-web`，用户在浏览器里打开工作台。Web 服务内嵌前端，并启动配套的 `picoclaw`。Core 通过 Unix 域套接字与 Web 服务通信。无图形桌面、尚未配置模型时也可以启动工作台。

### 二进制部署

从[发布页](https://github.com/sky5454/picoclaw_skygui/releases)下载与服务器架构匹配的 Linux amd64 或 arm64 tar.gz。使用 arm64 时，将上方命令的 `amd64` 替换为 `arm64`。也可以在装有 Go、Node 22 和 Corepack 的 Linux 源码目录执行 `bash webgui/build.sh`，本机架构的压缩包会生成在 `webgui/build/`。[发布包说明](webgui-release.md#简体中文)列出了文件名和验收入口。

在 tar.gz 所在目录，用运行服务的普通账号执行上方 **Binary deployment** 的 Bash 命令。将 `-home` 设在空间充足的盘上。首次启动时从 `-password-file` 读取面板密码，要求单行、至少 8 个字符、UTF-8 编码最多 72 字节。默认监听 `127.0.0.1:18800`。在自己的电脑运行下列命令，随后打开 <http://127.0.0.1:18800/>，用刚才设置的密码登录。需要执行 Agent 任务时，再到面板里配置模型。

```bash
ssh -L 18800:127.0.0.1:18800 user@server
```

两个可执行文件放在同一目录。按 Ctrl+C 或发送 SIGTERM 可停止服务。升级时停服，同时替换两个可执行文件，沿用原来的 `-home` 重启。已有密码的实例可以省略 `-password-file`。

### Docker 部署

从源码仓库根目录执行上方 **Docker Compose** 的命令。容器以 UID 10001 运行，从挂载的 secret 读取初始密码；示例通过限制宿主机密码目录的访问权限保护该文件。Compose 仅在宿主机回环地址发布 18800 端口，可使用同一个 SSH 隧道访问。数据保存在挂载到 `/var/lib/picoclaw` 的命名卷中。`docker compose -f webgui/compose.yaml down` 停服后保留数据，下次创建容器时仍需向 Compose 提供 secret 文件。

当前面板登录后可以更改配置并管理网关，部署时应放在可信管理入口。后续将分别设计聊天连接及独立凭据、专用受信控制 IPC；这属于连接和授权边界，同一个界面可以在分别获授权后使用两条连接。HTTP 接口可用 OpenAPI 等契约描述，WebSocket 消息另用版本化 schema，由生成客户端在编译期检查签名，CI 检查破坏性变更，运行时处理已安装版本之间的协商。

后续的 `.deb` 等原生安装包可复用同一对二进制和数据布局。本次提供 tar.gz 和 Docker 构建方式。
