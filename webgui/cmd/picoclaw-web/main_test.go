package main

import (
	"io"
	"path/filepath"
	"testing"

	"github.com/sipeed/picoclaw/pkg/config"
)

func TestOptionsUseAnIndependentDataDirectory(t *testing.T) {
	userHome := t.TempDir()
	t.Setenv("HOME", userHome)
	t.Setenv("USERPROFILE", userHome)
	t.Setenv(config.EnvHome, "")
	t.Setenv(config.EnvConfig, "")
	opts, home, err := parseOptions(nil, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	wantHome := filepath.Join(userHome, ".picoclaw-web")
	if home != wantHome || opts.ConfigPath != filepath.Join(wantHome, "config.json") {
		t.Fatalf("resolved data home and config = %q, %q", home, opts.ConfigPath)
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
	opts, home, err := parseOptions(nil, io.Discard)
	if err != nil || home != envHome || opts.ConfigPath != envConfig {
		t.Fatalf("environment paths = %q, %q, %v", home, opts.ConfigPath, err)
	}
	flagHome := filepath.Join(dir, "flag-home")
	flagConfig := filepath.Join(dir, "flag.json")
	passwordFile := filepath.Join(dir, "secret-file")
	opts, home, err = parseOptions([]string{
		"-home", flagHome, "-config", flagConfig, "-password-file", passwordFile,
		"-host", "0.0.0.0", "-port", "18801",
	}, io.Discard)
	if err != nil || home != flagHome || opts.ConfigPath != flagConfig || opts.DashboardPasswordFile != passwordFile ||
		*opts.Host != "0.0.0.0" || *opts.Port != 18801 {
		t.Fatalf("explicit service options did not take precedence: %v", err)
	}
}
