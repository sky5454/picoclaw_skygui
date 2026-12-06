//go:build !windows

package api

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"syscall"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
)

func launcherExecCommand(name string, args ...string) *exec.Cmd {
	return utils.LauncherExecCommand(name, args...)
}

func applyLauncherProcAttrs(cmd *exec.Cmd) {
	utils.ApplyLauncherProcAttrs(cmd)
}

func isGatewayProcessAlive(process *os.Process) bool {
	err := process.Signal(syscall.Signal(0))
	return err == nil || errors.Is(err, syscall.EPERM)
}

func gatewayProcessCommand(ctx context.Context, pid int) (string, []string, error) {
	if runtime.GOOS == "linux" {
		proc := fmt.Sprintf("/proc/%d/", pid)
		executable, err := os.Readlink(proc + "exe")
		if err != nil {
			return "", nil, err
		}
		cmdline, err := os.ReadFile(proc + "cmdline")
		if err != nil {
			return "", nil, err
		}
		args := strings.Split(strings.TrimSuffix(string(cmdline), "\x00"), "\x00")
		return strings.TrimSuffix(executable, " (deleted)"), args, nil
	}

	pidArg := strconv.Itoa(pid)
	path, err := exec.CommandContext(ctx, "ps", "-p", pidArg, "-o", "comm=").Output()
	if err != nil {
		return "", nil, err
	}
	cmdline, err := exec.CommandContext(ctx, "ps", "-p", pidArg, "-o", "command=").Output()
	if err != nil {
		return "", nil, err
	}
	executable := strings.TrimSpace(string(path))
	command := strings.TrimSpace(string(cmdline))
	if suffix, ok := strings.CutPrefix(command, executable+" "); ok {
		return executable, append([]string{executable}, strings.Fields(suffix)...), nil
	}
	return executable, strings.Fields(command), nil
}
