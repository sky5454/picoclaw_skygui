//go:build (darwin || freebsd || android) && !cgo

package main

import (
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sky5454/picoclaw_skygui/webgui/core"
	"runtime"
)

func runTray(service *core.Server, autoOpen bool, open func()) {
	logger.Infof("System tray is unavailable in %s builds without cgo; running without tray", runtime.GOOS)
	if autoOpen {
		open()
	}
	_ = waitForStop(service)
}
