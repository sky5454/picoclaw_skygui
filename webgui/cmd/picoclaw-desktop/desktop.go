package main

import (
	"crypto/sha256"
	_ "embed"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sky5454/picoclaw_skygui/webgui/backend"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
	"github.com/sky5454/picoclaw_skygui/webgui/desktopbridge"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed icon.png
var appIcon []byte

const windowName = "workbench"

func runDesktop(opts commandOptions) error {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	dataHome, err := filepath.Abs(utils.GetPicoclawHome())
	if err != nil {
		return fmt.Errorf("resolve PicoClaw data directory: %w", err)
	}
	if resolved, err := filepath.EvalSymlinks(dataHome); err == nil {
		dataHome = resolved
	}
	profilePath := filepath.Join(dataHome, "desktop", "webview2")
	profileID := desktopProfileID(dataHome)
	var showWindow func()
	var activeBackend atomic.Pointer[backend.Server]
	bridge := desktopbridge.New()
	closeBridge := sync.OnceFunc(func() { bridge.Close() })
	defer closeBridge()
	closeDesktop := func() {
		closeBridge()
		if service := activeBackend.Load(); service != nil {
			if err := service.Close(); err != nil {
				logger.Errorf("Close PicoClaw dashboard and gateway: %v", err)
			}
		}
	}
	app := application.New(application.Options{
		Name:        appName,
		Description: "PicoClaw desktop workbench",
		Icon:        appIcon,
		// The UI and API are already served by the authenticated loopback server.
		// The bare Wails asset origin must not expose an extra native runtime API.
		Assets: application.AssetOptions{
			Middleware:     func(http.Handler) http.Handler { return http.HandlerFunc(http.NotFound) },
			DisableLogging: true,
		},
		RawMessageHandler: bridge.Handle,
		ErrorHandler: func(err error) {
			var fatal *application.FatalError
			if errors.As(err, &fatal) {
				// Wails exits after a fatal error, including on the first tray-opened window.
				closeDesktop()
				message := errors.New("PicoClaw could not open or continue running its desktop window.")
				logger.Error(message.Error())
				showStartupError(message)
			}
		},
		Windows: application.WindowsOptions{
			WndClass:                      "PicoClawDesktop-" + profileID,
			WebviewUserDataPath:           profilePath,
			DisableQuitOnLastWindowClosed: true,
		},
		Linux: application.LinuxOptions{DisableQuitOnLastWindowClosed: true},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID:       "io.picoclaw.desktop." + profileID,
			AdditionalData: map[string]string{"startHidden": strconv.FormatBool(opts.startHidden)},
			OnSecondInstanceLaunch: func(data application.SecondInstanceData) {
				if data.AdditionalData["startHidden"] == "true" {
					return
				}
				application.InvokeAsync(func() {
					if showWindow != nil {
						showWindow()
					}
				})
			},
		},
	})
	if runtime.GOOS == "windows" {
		if err := os.MkdirAll(profilePath, 0o700); err != nil {
			return fmt.Errorf("create WebView2 profile directory: %w", err)
		}
	}
	opts.backend.DesktopTransfers = bridge
	return withBackend(opts, dataHome, func(service *backend.Server) error {
		activeBackend.Store(service)
		if !isLoopbackDashboard(service.URL, service.LaunchURL) {
			return errors.New("PicoClaw desktop requires a loopback dashboard listener; include 127.0.0.1 in -host or use -console")
		}
		bridge.SetOrigin(service.URL)
		window := &workbenchWindow{
			app: app, bridge: bridge, configPath: opts.backend.ConfigPath,
			firstURL: service.LaunchURL, reopenURL: service.URL,
		}
		app.Window.OnCreate(window.onCreate)
		showWindow = window.show
		if !opts.startHidden {
			application.InvokeAsync(showWindow)
		}
		defer window.stopReleaseTimer()
		configureTray(app, service, trayText(opts.language), window)
		app.OnShutdown(closeDesktop)
		go func() {
			select {
			case <-service.Done():
				application.InvokeAsync(func() {
					if app.Context().Err() == nil {
						app.Quit()
					}
				})
			case <-app.Context().Done():
			}
		}()
		return app.Run()
	})
}

func desktopProfileID(dataHome string) string {
	if runtime.GOOS == "windows" {
		dataHome = strings.ToLower(dataHome)
	}
	// The leading letter also makes the ID valid as a D-Bus name component.
	return fmt.Sprintf("p%x", sha256.Sum256([]byte(dataHome)))
}

func isLoopbackDashboard(origin, launchURL string) bool {
	base, baseErr := url.Parse(origin)
	launch, launchErr := url.Parse(launchURL)
	if baseErr != nil || launchErr != nil || base.Scheme != "http" || launch.Scheme != base.Scheme ||
		base.Host != launch.Host || base.User != nil || launch.User != nil {
		return false
	}
	if strings.EqualFold(base.Hostname(), "localhost") {
		return true
	}
	ip, err := netip.ParseAddr(base.Hostname())
	return err == nil && ip.Unmap().IsLoopback()
}

func configureTray(app *application.App, service *backend.Server, labels trayLabels, window *workbenchWindow) {
	tray := app.SystemTray.New().SetIcon(appIcon)
	tray.SetTooltip(appName)
	tray.OnClick(func() { application.InvokeAsync(window.show) })
	menu := app.NewMenu()
	openBrowser := func(destination string) func(*application.Context) {
		return func(*application.Context) {
			if err := app.Browser.OpenURL(destination); err != nil {
				logger.Errorf("Open external link: %v", err)
			}
		}
	}
	menu.Add(labels.open).OnClick(func(*application.Context) { application.InvokeAsync(window.show) })
	menu.Add(labels.web).OnClick(openBrowser(service.URL))
	menu.Add(labels.hide).OnClick(func(*application.Context) {
		application.InvokeAsync(func() { window.hide(false) })
	})
	menu.Add(labels.lightweight).OnClick(func(*application.Context) {
		application.InvokeAsync(func() { window.hide(true) })
	})
	about := menu.AddSubmenu(labels.about)
	about.Add(fmt.Sprintf(labels.version, config.Version)).SetEnabled(false)
	about.Add("GitHub").OnClick(openBrowser("https://github.com/sky5454/picoclaw_skygui"))
	about.Add(labels.docs).OnClick(openBrowser(labels.docsURL))
	menu.AddSeparator()
	menu.Add(labels.restart).OnClick(func(*application.Context) {
		pid, err := service.RestartGateway()
		if err != nil {
			logger.Errorf("Restart gateway: %v", err)
			return
		}
		logger.Infof("Gateway restarted (PID: %d)", pid)
	})
	menu.AddSeparator()
	menu.Add(labels.quit).OnClick(func(*application.Context) { app.Quit() })
	tray.SetMenu(menu)
}

type trayLabels struct {
	open, web, hide, lightweight, about, version, docs, docsURL, restart, quit string
}

func trayText(language string) trayLabels {
	if language == "" {
		language = os.Getenv("LANG")
	}
	if language == "" {
		language = getSystemLocale()
	}
	language = strings.ToLower(strings.TrimSpace(language))
	language, _, _ = strings.Cut(language, ".")
	if language == "chinese" || language == "zh" || strings.HasPrefix(language, "zh-") || strings.HasPrefix(language, "zh_") {
		return trayLabels{
			open: "打开 PicoClaw", web: "在浏览器中打开", hide: "隐藏窗口", lightweight: "进入轻量模式", about: "关于", version: "版本 %s",
			docs: "文档", docsURL: "https://docs.picoclaw.io/zh-Hans/docs/", restart: "重启网关", quit: "退出",
		}
	}
	return trayLabels{
		open: "Open PicoClaw", web: "Open in Browser", hide: "Hide Window", lightweight: "Enter Lightweight Mode", about: "About", version: "Version %s",
		docs: "Documentation", docsURL: "https://docs.picoclaw.io/docs/", restart: "Restart Gateway", quit: "Quit",
	}
}
