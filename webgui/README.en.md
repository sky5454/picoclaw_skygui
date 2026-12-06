# PicoClaw WebGUI

English · [简体中文](README.md)

`webgui/core` is an embeddable Go service. A browser launcher and a desktop window can share dashboard authentication, the management API, sessions, the WebSocket proxy, and gateway lifecycle management. The companion `picoclaw.exe gateway` process calls the model and runs tools.

| Directory | Responsibility |
| --- | --- |
| `core/` | Bind listeners, load configuration, serve authenticated management routes, and manage the gateway process |
| `cmd/picoclaw-launcher/` | Own the browser and tray entry point, command-line flags, signals, logging, and executable updates |
| `frontend/` | Vue 3 and Arco workbench hosting the existing React chat and administration pages. Go embeds the Vite build |

## Build and run on Windows

Install Git, Go 1.27.4 or newer, and Node.js with Corepack available. If your Node.js distribution omits Corepack, install it separately. Supported Node.js versions and the pinned pnpm version appear in [package.json](frontend/package.json).

Run these commands from the repository root. The script installs the locked frontend dependencies, builds the web assets, and compiles both Windows executables.

```powershell
.\webgui\build.ps1
.\webgui\build\picoclaw-launcher.exe
```

The default dashboard address is `http://127.0.0.1:18800`. Set `PICOCLAW_HOME` to select the runtime data directory. Set the dashboard password on first launch. Exit the existing launcher before reusing its data directory. A parallel preview needs a separate directory, dashboard port, and gateway port.

## Embed in a desktop window

For local development, keep the Launcher running and run `corepack pnpm dev --port 5179 --strictPort` from `webgui/frontend`. Vite forwards the management API, media and WebSockets from the new workbench to port 18800. Sign in with the existing dashboard password. Saving source changes triggers a browser update. [Workbench](http://127.0.0.1:5179/) · [Theme packages](themes/README.md)

`core.Start` returns the URL to open in the local window. API requests and the WebSocket share the dashboard origin and authentication. The host owns the window, logging, and shutdown. Share one service instance per process. The example fits a desktop entry point in this Go module. A host in a separate Go module must carry over the replacement directives from this module's go.mod.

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

`LaunchURL` can contain a single-use login credential. Pass it directly to the local view. Use `URL` when displaying the ordinary address. A host can supply its own `fs.FS` or omit `Frontend` for API-only use. Closing the service releases its listeners and reaps a gateway it started. An externally started gateway remains under its original owner's control. A host that supports executable updates supplies `Options.UpdateSelf`.

## WebGUI branch origin

The GUI rewrite began with the `v0.1.4` snapshot of this repository's `main` branch. The `webgui` branch has its own Git history. Its root commit preserves the files from that snapshot and adds the embeddable Web Launcher. See the [original main commit d689c94c1b67f625f70ec4111a9aa3f01be9cbb3](https://github.com/sky5454/picoclaw_skygui/commit/d689c94c1b67f625f70ec4111a9aa3f01be9cbb3).

## Track engine changes

The launcher sources come from [sky5454/picoclaw_afj at 3d6142cf89d1](https://github.com/sky5454/picoclaw_afj/tree/3d6142cf89d1e04692f35c82d651d15d511b4d76/web). The engine retains the Go module name `github.com/sipeed/picoclaw`. This module pins it to the personal fork in [go.mod](go.mod). Module versions and checksums allow a standalone GUI checkout to build both binaries.

After the engine fork syncs with [afjcjsbx/picoclaw](https://github.com/afjcjsbx/picoclaw), update the engine's `require` and `replace` versions, then compare dependency replacements. Diff `web/backend` and `web/frontend` against the last imported revision, select the applicable changes, run `go mod tidy`, and rebuild.

From `webgui`, run the Go and frontend suites with the following commands.

```powershell
go test -p=2 -tags goolm,stdjson ./...
Push-Location frontend
corepack.cmd pnpm exec vitest run --maxWorkers=1
Pop-Location
```

See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md) for licensing and attribution.
