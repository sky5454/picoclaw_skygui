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
	"strings"
	"sync"
	"sync/atomic"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sky5454/picoclaw_skygui/webgui/core"
	"github.com/sky5454/picoclaw_skygui/webgui/core/utils"
	"github.com/sky5454/picoclaw_skygui/webgui/desktopbridge"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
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
	var activeCore atomic.Pointer[core.Server]
	bridge := desktopbridge.New()
	closeBridge := sync.OnceFunc(func() { bridge.Close() })
	defer closeBridge()
	closeDesktop := func() {
		closeBridge()
		if service := activeCore.Load(); service != nil {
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
			UniqueID: "io.picoclaw.desktop." + profileID,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				// Incoming arguments and working directory have no effect on the active instance.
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
	opts.core.DesktopTransfers = bridge
	return withCore(opts, dataHome, func(service *core.Server) error {
		activeCore.Store(service)
		if !isLoopbackDashboard(service.URL, service.LaunchURL) {
			return errors.New("PicoClaw desktop requires a loopback dashboard listener; include 127.0.0.1 in -host or use -console")
		}
		bridge.SetOrigin(service.URL)
		app.Window.OnCreate(func(created application.Window) {
			w, ok := created.(*application.WebviewWindow)
			if !ok || w.Name() != windowName {
				return
			}
			w.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
				if app.Context().Err() == nil {
					event.Cancel()
					application.InvokeAsync(func() {
						if app.Context().Err() == nil {
							w.Hide()
						}
					})
				}
			})
		})
		var window *application.WebviewWindow
		var openingWindow bool
		newWindow := func() *application.WebviewWindow {
			return app.Window.NewWithOptions(application.WebviewWindowOptions{
				Name:      windowName,
				Title:     appName,
				URL:       bridge.WindowURL(service.LaunchURL),
				Width:     1350,
				Height:    900,
				MinWidth:  640,
				MinHeight: 480,
				Permissions: map[application.PermissionType]application.Permission{
					application.PermissionCamera:        application.PermissionDeny,
					application.PermissionMicrophone:    application.PermissionDefault,
					application.PermissionGeolocation:   application.PermissionDeny,
					application.PermissionNotifications: application.PermissionDeny,
				},
			})
		}
		if !opts.startHidden {
			window = newWindow()
		}
		showWindow = func() {
			if app.Context().Err() != nil || openingWindow {
				return
			}
			if window == nil {
				// WebView2 can process queued window messages while creating its controller.
				openingWindow = true
				defer func() { openingWindow = false }()
				window = newWindow()
				return
			}
			if window.IsMinimised() {
				window.UnMinimise()
			}
			window.Show().Focus()
		}
		hideWindow := func() {
			if window != nil && app.Context().Err() == nil {
				window.Hide()
			}
		}
		configureTray(app, service, trayText(opts.language), showWindow, hideWindow)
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

func configureTray(app *application.App, service *core.Server, labels trayLabels, showWindow, hideWindow func()) {
	tray := app.SystemTray.New().SetIcon(appIcon)
	tray.SetTooltip(appName)
	tray.OnClick(func() { application.InvokeAsync(showWindow) })
	menu := app.NewMenu()
	openBrowser := func(destination string) func(*application.Context) {
		return func(*application.Context) {
			if err := app.Browser.OpenURL(destination); err != nil {
				logger.Errorf("Open external link: %v", err)
			}
		}
	}
	menu.Add(labels.open).OnClick(func(*application.Context) { application.InvokeAsync(showWindow) })
	menu.Add(labels.web).OnClick(openBrowser(service.URL))
	menu.Add(labels.hide).OnClick(func(*application.Context) { application.InvokeAsync(hideWindow) })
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
	open, web, hide, about, version, docs, docsURL, restart, quit string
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
			open: "打开 PicoClaw", web: "在浏览器中打开", hide: "隐藏窗口", about: "关于", version: "版本 %s",
			docs: "文档", docsURL: "https://docs.picoclaw.io/zh-Hans/docs/", restart: "重启网关", quit: "退出",
		}
	}
	return trayLabels{
		open: "Open PicoClaw", web: "Open in Browser", hide: "Hide Window", about: "About", version: "Version %s",
		docs: "Documentation", docsURL: "https://docs.picoclaw.io/docs/", restart: "Restart Gateway", quit: "Quit",
	}
}
