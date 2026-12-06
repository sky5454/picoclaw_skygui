package api

import (
	"slices"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

func TestWindowsCommandLineRoundTrip(t *testing.T) {
	args := []string{
		`I:\PicoClaw 应用\bin\picoclaw-desktop.exe`,
		"-login", "-home", `I:\PicoClaw 本地数据\`,
		"--", `I:\配置\PicoClaw 亮色.json`,
	}
	command := windowsCommandLine(args[0], args[1:])
	got, err := windows.DecomposeCommandLine(command)
	if err != nil || !slices.Equal(got, args) {
		t.Fatalf("split %q into %q with error %v, want %q", command, got, err, args)
	}
}

func TestWindowsLoginEntryRejectsOverlongCommands(t *testing.T) {
	// Validation runs before touching the registry.
	err := writeWindowsLoginEntry(strings.Repeat("桌", 261))
	if err == nil || !strings.Contains(err.Error(), "260") {
		t.Fatalf("expected command-length error, got %v", err)
	}
}
