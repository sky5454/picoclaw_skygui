package api

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
)

func isGatewayProcess(ctx context.Context, pid int) bool {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	executable, args, err := gatewayProcessCommand(ctx, pid)
	if err != nil || len(args) < 2 {
		return false
	}
	name := filepath.Base(executable)
	expected := "picoclaw"
	if runtime.GOOS == "windows" {
		name = strings.ToLower(name)
		expected = "picoclaw.exe"
	}
	if name != expected {
		configuredPath, err := exec.LookPath(utils.FindPicoclawBinary())
		if err != nil {
			return false
		}
		configured, configErr := os.Stat(configuredPath)
		running, runningErr := os.Stat(executable)
		if configErr != nil || runningErr != nil || !os.SameFile(configured, running) {
			return false
		}
	}

	for _, arg := range args[1:] {
		// Cobra accepts this persistent boolean flag before the subcommand.
		if arg == "--no-color" || strings.HasPrefix(arg, "--no-color=") {
			continue
		}
		return arg == "gateway" || arg == "g"
	}
	return false
}
