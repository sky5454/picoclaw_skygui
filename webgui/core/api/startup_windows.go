package api

import (
	"errors"
	"fmt"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

const (
	loginRunKey = `Software\Microsoft\Windows\CurrentVersion\Run`
	// Retain the original value name so upgrades replace the old entry in place.
	loginRunValue = "PicoClawLauncher"
)

func platformLoginEntry() (loginEntry, error) {
	return loginEntry{read: readWindowsLoginEntry, write: writeWindowsLoginEntry, format: windowsCommandLine}, nil
}

func windowsCommandLine(executable string, args []string) string {
	return windows.ComposeCommandLine(append([]string{executable}, args...))
}

func readWindowsLoginEntry() (string, error) {
	key, err := registry.OpenKey(registry.CURRENT_USER, loginRunKey, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	defer key.Close()
	value, _, err := key.GetStringValue(loginRunValue)
	if errors.Is(err, registry.ErrNotExist) {
		return "", nil
	}
	return value, err
}

func writeWindowsLoginEntry(value string) error {
	if value == "" {
		key, err := registry.OpenKey(registry.CURRENT_USER, loginRunKey, registry.SET_VALUE)
		if errors.Is(err, registry.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		defer key.Close()
		if err := key.DeleteValue(loginRunValue); !errors.Is(err, registry.ErrNotExist) {
			return err
		}
		return nil
	}

	// The Run key accepts at most 260 characters, measured in UTF-16 code units.
	encoded, err := windows.UTF16FromString(value)
	if err != nil {
		return err
	}
	if len(encoded)-1 > 260 {
		return fmt.Errorf("Windows limits the login command to 260 characters; shorten the installation or configuration path")
	}
	key, _, err := registry.CreateKey(registry.CURRENT_USER, loginRunKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer key.Close()
	return key.SetStringValue(loginRunValue, value)
}
