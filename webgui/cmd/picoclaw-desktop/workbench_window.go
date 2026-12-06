package main

import (
	"sync/atomic"
	"time"

	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/desktopsettings"
	"github.com/sky5454/picoclaw_skygui/webgui/desktopbridge"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// workbenchWindow owns the native window; the dashboard, gateway and bridge
// have the lifetime of the desktop process. Commands run on the Wails UI thread.
type workbenchWindow struct {
	app        *application.App
	bridge     *desktopbridge.Bridge
	configPath string
	firstURL   string
	reopenURL  string

	window        *application.WebviewWindow
	opening       bool
	hidden        bool
	releaseOnHide bool
	closing       bool
	reopen        bool
	closeWindowID atomic.Uint64 // read by Wails closing hooks off the UI thread
	releaseTimer  *time.Timer
	releaseID     uint64
}

func (w *workbenchWindow) onCreate(created application.Window) {
	window, ok := created.(*application.WebviewWindow)
	if !ok || window.Name() != windowName {
		return
	}
	w.window = window
	w.bridge.WindowOpening(window.ID())
	window.RegisterHook(events.Common.WindowClosing, func(event *application.WindowEvent) {
		if w.app.Context().Err() != nil || w.closeWindowID.Load() == uint64(window.ID()) {
			return
		}
		event.Cancel()
		application.InvokeAsync(func() {
			if w.window == window {
				w.hide(false)
			}
		})
	})
}

func (w *workbenchWindow) show() {
	if w.app.Context().Err() != nil {
		return
	}
	w.stopReleaseTimer()
	w.hidden = false
	if w.closing {
		w.reopen = true
		return
	}
	if w.opening {
		// WebView2 pumps UI messages while creating a controller.
		return
	}
	if window := w.window; window != nil {
		if window.IsMinimised() {
			window.UnMinimise()
		}
		if w.window == window && !w.hidden && !w.closing {
			window.Show()
			if w.window == window && !w.hidden && !w.closing {
				window.Focus()
			}
		}
		return
	}

	windowURL := w.firstURL
	if windowURL == "" {
		windowURL = w.reopenURL
	}
	w.firstURL = "" // A startup authentication grant can only be used once.
	w.opening = true
	w.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:      windowName,
		Title:     appName,
		URL:       w.bridge.WindowURL(windowURL),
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
	w.opening = false
	if w.hidden && w.app.Context().Err() == nil {
		w.hideNativeWindow()
	}
}

func (w *workbenchWindow) hide(release bool) {
	if w.app.Context().Err() != nil || w.window == nil {
		return
	}
	if w.closing {
		w.reopen = false
		return
	}
	if w.hidden && !release {
		return
	}
	w.hidden = true
	w.releaseOnHide = release
	if !w.opening {
		w.hideNativeWindow()
	}
}

func (w *workbenchWindow) hideNativeWindow() {
	w.window.Hide()
	if !w.hidden || w.closing || w.app.Context().Err() != nil {
		return
	}
	if w.releaseOnHide {
		w.release()
		return
	}
	settings, err := desktopsettings.LoadLightweight(w.configPath)
	if err != nil {
		logger.Warnf("Read desktop lightweight settings: %v", err)
		return
	}
	if settings.Enabled {
		w.scheduleRelease(time.Duration(settings.DelayMinutes) * time.Minute)
	}
}

func (w *workbenchWindow) stopReleaseTimer() {
	w.releaseID++
	if w.releaseTimer != nil {
		w.releaseTimer.Stop()
		w.releaseTimer = nil
	}
}

func (w *workbenchWindow) scheduleRelease(delay time.Duration) {
	w.stopReleaseTimer()
	if delay == 0 {
		w.release()
		return
	}
	id := w.releaseID
	w.releaseTimer = time.AfterFunc(delay, func() {
		if w.app.Context().Err() == nil {
			application.InvokeAsync(func() {
				if w.releaseID == id {
					w.release()
				}
			})
		}
	})
}

func (w *workbenchWindow) release() {
	if w.app.Context().Err() != nil || w.opening || w.closing || !w.hidden || w.window == nil {
		return
	}
	if !w.bridge.TryCloseWindow() {
		w.scheduleRelease(time.Second)
		return
	}
	w.stopReleaseTimer()
	w.closing = true
	id := w.window.ID()
	w.closeWindowID.Store(uint64(id))
	w.window.Close()
	go w.waitForClose(id)
}

func (w *workbenchWindow) waitForClose(id uint) {
	// Close queues the Wails event. The default listener removes the window
	// from the manager after running the platform close on the UI thread.
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-w.app.Context().Done():
			return
		case <-ticker.C:
			if _, exists := w.app.Window.GetByID(id); exists {
				continue
			}
			application.InvokeAsync(func() {
				if w.app.Context().Err() != nil {
					return
				}
				w.window = nil
				w.closing = false
				w.closeWindowID.Store(0)
				if w.reopen {
					w.reopen = false
					w.show()
				}
			})
			return
		}
	}
}
