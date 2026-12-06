package main

import (
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/portable"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/startupprefs"
)

func TestPortableInstallPathPrecedence(t *testing.T) {
	root := t.TempDir()
	data := filepath.Join(root, "data")
	tmp := filepath.Join(root, "cache", "tmp")
	executable := filepath.Join(root, "bin", "picoclaw-desktop.exe")
	for _, dir := range []string{data, tmp, filepath.Dir(executable)} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(data, "config.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(executable, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	incomplete := t.TempDir()
	if err := os.MkdirAll(filepath.Join(incomplete, "data"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(incomplete, "data", "config.json"), []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	noData := t.TempDir()
	if err := os.MkdirAll(filepath.Join(noData, "cache", "tmp"), 0o700); err != nil {
		t.Fatal(err)
	}
	reset := t.TempDir()
	if err := os.Mkdir(filepath.Join(reset, "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(reset, "bin", "picoclaw.exe"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	marked := t.TempDir()
	if err := os.Mkdir(filepath.Join(marked, "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(marked, portable.MarkerName), []byte(portable.MarkerContents), 0o600); err != nil {
		t.Fatal(err)
	}
	fresh := t.TempDir()
	freshData := filepath.Join(fresh, "data")
	freshTemp := filepath.Join(fresh, "cache", "tmp")
	for _, dir := range []string{freshData, freshTemp} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	tests := []struct {
		name, executable, home, config, wantHome, wantTemp string
	}{
		{name: "existing portable installation", executable: executable, wantHome: data, wantTemp: tmp},
		{name: "explicit home", executable: executable, home: filepath.Join(root, "custom")},
		{name: "explicit configuration", executable: executable, config: filepath.Join(root, "other.json")},
		{name: "outside bin directory", executable: filepath.Join(root, "picoclaw-desktop.exe")},
		{name: "no installation cache", executable: filepath.Join(incomplete, "bin", "picoclaw-desktop.exe")},
		{name: "no installation data directory", executable: filepath.Join(noData, "bin", "picoclaw-desktop.exe")},
		{name: "paired installation after profile and cache reset", executable: filepath.Join(reset, "bin", "picoclaw-desktop.exe"), wantHome: filepath.Join(reset, "data"), wantTemp: filepath.Join(reset, "cache", "tmp")},
		{name: "marked installation after profile and cache reset", executable: filepath.Join(marked, "bin", "picoclaw-desktop.exe"), wantHome: filepath.Join(marked, "data"), wantTemp: filepath.Join(marked, "cache", "tmp")},
		{name: "fresh installation without config", executable: filepath.Join(fresh, "bin", "picoclaw-desktop.exe"), wantHome: freshData, wantTemp: freshTemp},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			home, tempDir := portableInstallPaths(test.executable, test.home, test.config)
			if home != test.wantHome || tempDir != test.wantTemp {
				t.Fatalf("portable paths = (%q, %q), want (%q, %q)", home, tempDir, test.wantHome, test.wantTemp)
			}
		})
	}
}

func TestCommandOptionsPreserveCoreDefaults(t *testing.T) {
	opts, err := parseCommandOptions(nil, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if opts.backend.Host != nil || opts.backend.Port != nil || opts.backend.Public != nil || opts.startHidden || !opts.backend.LocalAutoLogin {
		t.Fatalf("unexpected default dashboard or startup overrides: %+v", opts)
	}

	opts, err = parseCommandOptions([]string{"-host", "::1", "-port", "18916", "-public=false", "-no-browser", "test.json"}, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if opts.backend.Host == nil || *opts.backend.Host != "::1" || opts.backend.Port == nil || *opts.backend.Port != 18916 ||
		opts.backend.Public == nil || *opts.backend.Public || opts.backend.ConfigPath != "test.json" || !opts.startHidden || opts.backend.LocalAutoLogin {
		t.Fatalf("explicit dashboard or startup options were lost: %+v", opts)
	}
}

func TestLoginLaunchUsesSavedPreferenceAndExplicitDataHome(t *testing.T) {
	home := filepath.Join(t.TempDir(), "本地数据 PicoClaw")
	t.Setenv(config.EnvHome, t.TempDir())
	t.Setenv(config.EnvConfig, "")
	configPath := filepath.Join(t.TempDir(), "PicoClaw settings.json")
	for _, test := range []struct {
		name   string
		flags  []string
		hidden bool
	}{
		{name: "manual", flags: nil},
		{name: "login defaults to tray", flags: []string{"-login"}, hidden: true},
		{name: "legacy login alias", flags: []string{"-no-browser"}, hidden: true},
		{name: "explicit window overrides login", flags: []string{"-login", "-start-hidden=false"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			args := append(test.flags, "-home", home, "--", configPath)
			opts, err := parseCommandOptions(args, io.Discard)
			if err != nil || opts.startHidden != test.hidden || opts.backend.LocalAutoLogin == test.hidden ||
				opts.home != home || opts.backend.ConfigPath != configPath {
				t.Fatalf("parseCommandOptions(%q) = %+v, %v", args, opts, err)
			}
		})
	}
	if err := startupprefs.SaveSilent(home, false); err != nil {
		t.Fatal(err)
	}
	opts, err := parseCommandOptions([]string{"-login", "-home", home}, io.Discard)
	if err != nil || opts.startHidden || !opts.backend.LocalAutoLogin || opts.backend.ConfigPath != filepath.Join(home, "config.json") {
		t.Fatalf("visible login options = %+v, error = %v", opts, err)
	}
	opts, err = parseCommandOptions([]string{"-no-browser", "-home", home}, io.Discard)
	if err != nil || !opts.startHidden {
		t.Fatalf("old explicit hide option should still hide: %+v, %v", opts, err)
	}
}

func TestNativeDashboardLaunchOrigin(t *testing.T) {
	tests := []struct {
		origin    string
		launchURL string
		allowed   bool
	}{
		{"http://127.0.0.1:18800", "http://127.0.0.1:18800/launcher-auto-login?nonce=test", true},
		{"http://[::1]:18800", "http://[::1]:18800/launcher-setup", true},
		{"http://127.0.0.1:18800", "http://127.0.0.1:18801/launcher-setup", false},
		{"http://127.0.0.1:18800", "http://127.0.0.1:18800@example.org/", false},
		{"http://192.0.2.1:18800", "http://192.0.2.1:18800/launcher-setup", false},
	}
	for _, test := range tests {
		if allowed := isLoopbackDashboard(test.origin, test.launchURL); allowed != test.allowed {
			t.Errorf("isLoopbackDashboard(%q, %q) = %t, want %t", test.origin, test.launchURL, allowed, test.allowed)
		}
	}
}
