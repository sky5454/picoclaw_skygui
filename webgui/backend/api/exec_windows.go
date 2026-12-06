//go:build windows

package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
	"golang.org/x/sys/windows"
)

func launcherExecCommand(name string, args ...string) *exec.Cmd {
	return utils.LauncherExecCommand(name, args...)
}

func applyLauncherProcAttrs(cmd *exec.Cmd) {
	utils.ApplyLauncherProcAttrs(cmd)
}

func isGatewayProcessAlive(process *os.Process) bool {
	handle, err := windows.OpenProcess(windows.SYNCHRONIZE, false, uint32(process.Pid))
	if err != nil {
		return errors.Is(err, windows.ERROR_ACCESS_DENIED)
	}
	defer windows.CloseHandle(handle)
	status, err := windows.WaitForSingleObject(handle, 0)
	return err == nil && status == uint32(windows.WAIT_TIMEOUT)
}

func gatewayProcessCommand(ctx context.Context, pid int) (string, []string, error) {
	query := fmt.Sprintf(
		"[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter 'ProcessId = %d' | Select-Object ExecutablePath,CommandLine | ConvertTo-Json -Compress",
		pid,
	)
	cmd := exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", query)
	applyLauncherProcAttrs(cmd)
	output, err := cmd.Output()
	if err != nil {
		return "", nil, err
	}
	var process struct {
		ExecutablePath string
		CommandLine    string
	}
	if err := json.Unmarshal(output, &process); err != nil {
		return "", nil, err
	}
	args, err := windows.DecomposeCommandLine(process.CommandLine)
	return process.ExecutablePath, args, err
}
