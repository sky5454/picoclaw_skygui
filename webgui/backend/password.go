package backend

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"unicode/utf8"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/api"
)

func initializeDashboardPassword(ctx context.Context, store api.PasswordStore, filename string) error {
	if store == nil {
		return errors.New("dashboard password store is unavailable")
	}
	initialized, err := store.IsInitialized(ctx)
	if err != nil {
		return fmt.Errorf("read dashboard password state: %w", err)
	}
	if initialized {
		return nil
	}
	if filename == "" {
		return errors.New("dashboard password is required on first startup; provide -password-file")
	}
	password, err := readDashboardPassword(filename)
	if err != nil {
		return err
	}
	if err := store.SetPassword(ctx, password); err != nil {
		return fmt.Errorf("initialize dashboard password: %w", err)
	}
	return nil
}

func readDashboardPassword(filename string) (string, error) {
	info, err := os.Stat(filename)
	if err != nil {
		return "", fmt.Errorf("read dashboard password file: %w", err)
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("dashboard password file must be a regular file")
	}
	file, err := os.Open(filename)
	if err != nil {
		return "", fmt.Errorf("open dashboard password file: %w", err)
	}
	defer file.Close()
	const maxFileBytes = 4096
	data, err := io.ReadAll(io.LimitReader(file, maxFileBytes+1))
	if err != nil {
		return "", fmt.Errorf("read dashboard password file: %w", err)
	}
	if len(data) > maxFileBytes {
		return "", errors.New("dashboard password file is too large")
	}
	password := strings.TrimSpace(string(data))
	if !utf8.ValidString(password) || strings.ContainsAny(password, "\r\n") ||
		utf8.RuneCountInString(password) < 8 || len(password) > 72 {
		return "", errors.New("dashboard password file must contain one UTF-8 password of at least 8 characters and at most 72 bytes")
	}
	return password, nil
}
