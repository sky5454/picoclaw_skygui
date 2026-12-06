# PicoClaw Desktop and WebGUI

English · [简体中文](README.md)

PicoClaw Desktop uses Wails v3 for its native window and system tray. The desktop window and browser share the same Go service, dashboard authentication, sessions, management API, and WebSocket. The companion `picoclaw.exe gateway` process calls the model and runs tools.

The WebGUI repository owns the frontend and backend. The engine lives on the engine repository’s `webgui_core` branch. The backend reaches it over a per-user Windows named pipe or a Unix domain socket. Chat, attachments and health checks use this connection. Both the browser and the desktop window connect to the dashboard address. To upgrade, quit the old tray application and replace the two binaries together.

For LINE, point the callback URL at the WebGUI dashboard address and keep the configured callback path. When the A2A server or MaixCam is enabled, the WebGUI backend listens on that channel’s configured port and forwards incoming connections to the engine over local IPC.

| Directory | Responsibility |
| --- | --- |
| `backend/` | Bind listeners, load configuration, serve authenticated management routes, and manage the gateway process |
| `cmd/picoclaw-desktop/` | Native window, system tray, single-instance handling, browser mode, and executable updates |
| `desktopbridge/` | Native file dialogs and one-use file transfers for the trusted desktop window |
| `frontend/` | Vue 3 and Arco workbench hosting the existing React chat and administration pages. The desktop executable embeds the Vite build |

## First conversation

1. After launching the installed app, create a dashboard password. Use the same dashboard password to sign in from the browser at [127.0.0.1:18800](http://127.0.0.1:18800/).
2. In **Models → Add Model**, choose the provider, enter a **Model Alias** and **Model ID**, and set the endpoint's base URL or credentials as required. Select **Default Model** to use it when you save. For an existing OpenAI-compatible service, use its base URL ending in `/v1` and the model ID advertised by that service.
3. Open **Workspace → New Chat**. The composer shows the selected model. The left sidebar lists **Project history** and **Archived chats**. Use the toolbar’s **Language** menu to switch the interface language.

![English workbench with project history, a final reply, and tool activity in Session Overview](../docs/screenshots/desktop-workspace-en.png)

The **Reasoning · Tool calls** section expands when the backend supplies those records. Tool inputs and results appear in the execution record when available. The final reply appears below it. Open **Session Overview** on the right to find files referenced by tools, agent activity, and recent tool calls. The screenshots use a demonstration session and configuration.


## Build and run on Windows

The build script supports Windows x64 and ARM64. Install Git, Go 1.27.4 or newer, and Node.js with Corepack. The desktop window requires the Microsoft Edge WebView2 Runtime. The Go module pins Wails v3. Supported Node.js versions and the pinned pnpm version appear in [package.json](frontend/package.json).

Run these commands from the repository root. The script installs the locked frontend dependencies, builds the web assets, and compiles both Windows executables.

```powershell
.\webgui\build.ps1
.\webgui\build\picoclaw-desktop.exe
```

Set a dashboard password the first time you open the workbench. Closing the window leaves the app running in the system tray. Use the tray to reopen the window, open the web UI in your browser, or restart the gateway. Both clients can connect to the same running service simultaneously. **Quit** stops the desktop service and any gateway it started. Launching the executable again with the same data directory brings up the existing window.

### Package and install the Windows x64 release

Run `.\webgui\build.ps1 -PackageRelease` from the repository root on Windows x64. `webgui/build/release` contains the standalone `picoclaw.exe`, `PicoClaw-WebGUI-windows-amd64-setup.exe` and both [pure Web archives for Windows](../docs/webgui-release.md).

Double-click the setup file and choose or create an installation folder. Open `bin\picoclaw-desktop.exe` in the selected folder to start the workbench. It initializes `data` on the first launch. To upgrade, quit the desktop app from its tray and stop any PicoClaw programs running from that folder. Run the new setup file and select the existing installation folder. Setup replaces the two executables in `bin` together and preserves existing data, cache and other files.

For unattended installation, use PowerShell to wait for setup and check its exit code.

```powershell
$setup = Start-Process -FilePath '.\PicoClaw-WebGUI-windows-amd64-setup.exe' `
    -ArgumentList '-dir "I:\Apps\PicoClaw Workbench"' -Wait -PassThru -WindowStyle Hidden
$setup.ExitCode
```

### Startup modes and data directory

```powershell
# Set the data directory and open the desktop window
$env:PICOCLAW_HOME = 'I:\PicoClaw\data'
.\webgui\build\picoclaw-desktop.exe

# Start in the system tray and open the window later
.\webgui\build\picoclaw-desktop.exe -start-hidden

# Run the browser service and open the dashboard manually
.\webgui\build\picoclaw-desktop.exe -console -no-browser
```

The dashboard defaults to `http://127.0.0.1:18800`. Use `-console` for browser mode, which opens the default browser unless you pass `-no-browser`. In desktop mode, `-no-browser` is an alias for `-start-hidden`. Use `-host` and `-port` to override the listener. The desktop window requires a loopback dashboard address.

For direct launch and launch at sign-in, an executable in `bin` uses the installation's `data` directory and puts temporary files in `cache/tmp` when those directories exist alongside `bin`. An explicit data directory or config path takes precedence.

Standard installations use `~/.picoclaw`. Set `PICOCLAW_HOME` to choose the data directory. The config file defaults to `config.json` in that directory. Use `PICOCLAW_CONFIG` or the final positional argument to select another config. Windows stores the WebView2 profile and cache in `desktop/webview2` under the data directory. Set `PICOCLAW_BINARY` to use a specific gateway executable. The default is `picoclaw.exe` next to the desktop executable. A parallel preview needs a separate data directory and dashboard port. Each data directory has its own gateway IPC endpoint.

### Building the desktop independently

Run `.\webgui\build.ps1 -DesktopOnly` from the repository root to build the workbench. Place the matching agent executable next to it or set `PICOCLAW_BINARY`. To package an independently built core, run `.\webgui\build.ps1 -PackageRelease -CoreBinary 'I:\build\picoclaw.exe'`. The packager checks the Go command path, OS, architecture and pinned revision before copying the binary unchanged.

### Native file actions and the browser

The desktop window uses Wails native dialogs to select files and folders and choose where to save exports. File transfers use expiring, single-use credentials and require both dashboard authentication and the desktop window credential. Browser mode uses browser file selection, clipboard, and downloads where supported.

`backend.Start` returns the ordinary dashboard `URL` and a `LaunchURL` for the local view. The latter may contain a one-time login grant. The desktop host also adds an in-process credential to its window launch URL. Use the ordinary `URL` for logging and display.

New Go hosts import `github.com/sky5454/picoclaw_skygui/webgui/backend`. The original `webgui/core` root package keeps `Start`, `Options`, and `Server` available for existing hosts. [Backend entry point](backend/server.go)

## Local workbench shell

In **General → Config**, set **Workspace Directory** and enable **Restrict to Workspace** for the project. Under **Run Commands**, **Allow Commands** is the master switch. **Allow Local Workbench Commands** is off by default and applies to the desktop window and authenticated browsers connecting directly to the loopback dashboard. **Allow Remote Commands** (`allow_remote`) controls remote sessions separately, including messaging channels. Save the configuration and follow any prompt to restart the gateway. Workspace restrictions and command approval rules continue to apply. Use the backend address to verify local permissions, since the Vite development server forwards requests through a proxy.

![Local command execution enabled for the workbench with remote access disabled, using demo settings](../docs/screenshots/local-exec-settings-en.png)

On Windows, silent startup opens the tray at sign-in. Lightweight mode releases the WebView after the configured delay when the window is closed. The gateway keeps running, and opening the workbench from the tray creates the window again.

## Frontend development

Start `picoclaw-desktop.exe -console -no-browser`, then run `corepack.cmd pnpm dev --port 5179 --strictPort` from `webgui/frontend`. Vite forwards the management API, media, and WebSocket to port 18800. Sign in to preview the workbench. Saving source changes triggers a browser update. [Workbench](http://127.0.0.1:5179/) · [Theme packages](themes/README.md)

## WebGUI branch origin

The GUI rewrite began with the `v0.1.4` snapshot of this repository's `main` branch. The `webgui` branch has its own Git history. Its root commit preserves the files from that snapshot and adds the embeddable Web Launcher. See the [original main commit d689c94c1b67f625f70ec4111a9aa3f01be9cbb3](https://github.com/sky5454/picoclaw_skygui/commit/d689c94c1b67f625f70ec4111a9aa3f01be9cbb3).

## Track engine changes

The launcher sources come from [sky5454/picoclaw_afj at 3d6142cf89d1](https://github.com/sky5454/picoclaw_afj/tree/3d6142cf89d1e04692f35c82d651d15d511b4d76/web). The engine retains the Go module name `github.com/sipeed/picoclaw`. This module pins it to the personal fork in [go.mod](go.mod). Module versions and checksums allow a standalone GUI checkout to build both binaries.

After syncing the engine fork, pin the GUI module to the tested Core revision in both `require` and `replace`, review the dependency replacements and run `go mod tidy`. Compare upstream launcher fixes against the last imported revision before applying them in this repository. The Core branch preserves the old launcher under `bak/legacy-launcher/`. [Engine upstream](https://github.com/afjcjsbx/picoclaw)

From `webgui`, run the Go and frontend suites with the following commands.

```powershell
go test -p=2 -tags production,goolm,stdjson ./...
Push-Location frontend
corepack.cmd pnpm exec vitest run --maxWorkers=1
Pop-Location
```

See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for licensing and attribution.
