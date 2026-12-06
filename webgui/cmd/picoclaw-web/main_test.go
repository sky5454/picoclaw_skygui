package main

import (
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/portable"
)

func TestOptionsUseAnIndependentDataDirectory(t *testing.T) {
	userHome := t.TempDir()
	t.Setenv("HOME", userHome)
	t.Setenv("USERPROFILE", userHome)
	t.Setenv(config.EnvHome, "")
	t.Setenv(config.EnvConfig, "")
	opts, err := parseOptions(nil, io.Discard, "")
	if err != nil {
		t.Fatal(err)
	}
	wantHome := filepath.Join(userHome, ".picoclaw-web")
	if opts.home != wantHome || opts.ConfigPath != filepath.Join(wantHome, "config.json") || opts.tempDir != "" {
		t.Fatalf("resolved data home and config = %q, %q", opts.home, opts.ConfigPath)
	}
	if *opts.Host != "127.0.0.1" || *opts.Port != 18800 || !opts.RequireDashboardPassword || opts.LocalAutoLogin {
		t.Fatal("default service exposure or authentication changed")
	}
}

func TestOptionsPreferExplicitPaths(t *testing.T) {
	dir := t.TempDir()
	envHome := filepath.Join(dir, "env-home")
	envConfig := filepath.Join(dir, "env.json")
	t.Setenv(config.EnvHome, envHome)
	t.Setenv(config.EnvConfig, envConfig)
	opts, err := parseOptions(nil, io.Discard, "")
	if err != nil || opts.home != envHome || opts.ConfigPath != envConfig {
		t.Fatalf("environment paths = %q, %q, %v", opts.home, opts.ConfigPath, err)
	}
	flagHome := filepath.Join(dir, "flag-home")
	flagConfig := filepath.Join(dir, "flag.json")
	passwordFile := filepath.Join(dir, "secret-file")
	opts, err = parseOptions([]string{
		"-home", flagHome, "-config", flagConfig, "-password-file", passwordFile,
		"-host", "0.0.0.0", "-port", "18801",
	}, io.Discard, "")
	if err != nil || opts.home != flagHome || opts.ConfigPath != flagConfig || opts.DashboardPasswordFile != passwordFile ||
		*opts.Host != "0.0.0.0" || *opts.Port != 18801 {
		t.Fatalf("explicit service options did not take precedence: %v", err)
	}
}

func TestOptionsUsePortableInstallationBeforeProfileExists(t *testing.T) {
	t.Setenv(config.EnvHome, "")
	t.Setenv(config.EnvConfig, "")
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, portable.MarkerName), []byte(portable.MarkerContents), 0o600); err != nil {
		t.Fatal(err)
	}
	executable := filepath.Join(root, "bin", "picoclaw-web.exe")
	opts, err := parseOptions(nil, io.Discard, executable)
	wantHome := filepath.Join(root, "data")
	wantTemp := filepath.Join(root, "cache", "tmp")
	if err != nil || opts.home != wantHome || opts.tempDir != wantTemp || opts.ConfigPath != filepath.Join(wantHome, "config.json") {
		t.Fatalf("portable paths = %q, %q, %q, %v", opts.home, opts.tempDir, opts.ConfigPath, err)
	}
	override := filepath.Join(root, "explicit")
	opts, err = parseOptions([]string{"-home", override}, io.Discard, executable)
	if err != nil || opts.home != override || opts.tempDir != "" {
		t.Fatalf("explicit data directory did not override portable paths: %q, %q, %v", opts.home, opts.tempDir, err)
	}
}
