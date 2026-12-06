package backend

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type bootstrapPasswordStore struct{ password string }

func (s *bootstrapPasswordStore) IsInitialized(context.Context) (bool, error) {
	return s.password != "", nil
}

func (s *bootstrapPasswordStore) SetPassword(_ context.Context, password string) error {
	s.password = password
	return nil
}

func (s *bootstrapPasswordStore) VerifyPassword(_ context.Context, password string) (bool, error) {
	return s.password == password, nil
}

func TestInitializeDashboardPassword(t *testing.T) {
	store := &bootstrapPasswordStore{}
	if err := initializeDashboardPassword(t.Context(), store, ""); err == nil || store.password != "" {
		t.Fatal("fresh profile did not require a password file")
	}
	path := filepath.Join(t.TempDir(), "dashboard-password")
	if err := os.WriteFile(path, []byte("fixture-dashboard-password\r\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := initializeDashboardPassword(t.Context(), store, path); err != nil || store.password != "fixture-dashboard-password" {
		t.Fatalf("fresh profile initialization returned %v", err)
	}
	if err := initializeDashboardPassword(t.Context(), store, path+".absent"); err != nil || store.password != "fixture-dashboard-password" {
		t.Fatalf("existing profile did not skip the password file: %v", err)
	}
}

func TestReadDashboardPasswordRejectsInvalidSecretFiles(t *testing.T) {
	for _, tc := range []struct{ name, data string }{
		{name: "short", data: "seven77\n"},
		{name: "multiple lines", data: "fixture-password\nextra-line"},
		{name: "bcrypt byte limit", data: strings.Repeat("界", 25)},
		{name: "oversized file", data: strings.Repeat("x", 4097)},
		{name: "invalid UTF-8", data: "fixture-password\xff"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "dashboard-password")
			if err := os.WriteFile(path, []byte(tc.data), 0o600); err != nil {
				t.Fatal(err)
			}
			if password, err := readDashboardPassword(path); err == nil || password != "" {
				t.Fatal("malformed secret file was accepted")
			}
		})
	}
}
