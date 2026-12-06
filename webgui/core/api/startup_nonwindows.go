//go:build !windows

package api

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"

	"github.com/sipeed/picoclaw/pkg/fileutil"
)

func platformLoginEntry() (loginEntry, error) {
	var path string
	var format func(string, []string) string
	switch runtime.GOOS {
	case "darwin":
		home, err := os.UserHomeDir()
		if err != nil {
			return loginEntry{}, err
		}
		path = filepath.Join(home, "Library", "LaunchAgents", launchAgentLabel+".plist")
		format = buildDarwinPlist
	case "linux":
		dir, err := os.UserConfigDir()
		if err != nil {
			return loginEntry{}, err
		}
		path = filepath.Join(dir, "autostart", "picoclaw-web.desktop")
		format = buildLinuxDesktopEntry
	default:
		return loginEntry{}, nil
	}
	return loginEntry{
		read: func() (string, error) {
			data, err := os.ReadFile(path)
			if errors.Is(err, os.ErrNotExist) {
				return "", nil
			}
			return string(data), err
		},
		write: func(value string) error {
			if value != "" {
				return fileutil.WriteFileAtomic(path, []byte(value), 0o644)
			}
			if err := os.Remove(path); !errors.Is(err, os.ErrNotExist) {
				return err
			}
			return nil
		},
		format: format,
	}, nil
}
