package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"syscall"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/fileutil"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sipeed/picoclaw/pkg/portable"
	"github.com/sky5454/picoclaw_skygui/webgui/backend"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/launcherconfig"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
	"github.com/sky5454/picoclaw_skygui/webgui/frontend"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Stderr); err != nil && !errors.Is(err, flag.ErrHelp) {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, output io.Writer) error {
	var executable string
	if runtime.GOOS == "windows" {
		executable, _ = os.Executable()
	}
	opts, err := parseOptions(args, output, executable)
	if err != nil {
		return err
	}
	opts.Frontend, err = frontend.Bundle()
	if err != nil {
		return err
	}
	if _, err := exec.LookPath(utils.FindPicoclawBinary()); err != nil {
		return fmt.Errorf("find companion picoclaw executable; place it beside picoclaw-web or set %s: %w", config.EnvBinary, err)
	}
	if err := os.MkdirAll(opts.home, 0o700); err != nil {
		return fmt.Errorf("create PicoClaw data directory: %w", err)
	}
	if err := os.Setenv(config.EnvHome, opts.home); err != nil {
		return err
	}
	if opts.tempDir != "" {
		if err := os.MkdirAll(opts.tempDir, 0o700); err != nil {
			return fmt.Errorf("create portable temporary directory: %w", err)
		}
		if err := errors.Join(os.Setenv("TEMP", opts.tempDir), os.Setenv("TMP", opts.tempDir)); err != nil {
			return err
		}
	}
	if opts.Debug {
		logger.SetLevel(logger.DEBUG)
	}
	service, err := backend.Start(opts.Options)
	if err != nil {
		return err
	}
	fmt.Fprintln(output, "PicoClaw WebGUI listening at", service.URL)
	select {
	case <-ctx.Done():
	case <-service.Done():
	}
	return service.Close()
}

type commandOptions struct {
	backend.Options
	home    string
	tempDir string
}

func parseOptions(args []string, output io.Writer, executable string) (commandOptions, error) {
	var opts commandOptions
	flags := flag.NewFlagSet("picoclaw-web", flag.ContinueOnError)
	flags.SetOutput(output)
	flags.StringVar(&opts.ConfigPath, "config", os.Getenv(config.EnvConfig), "Core config file (default: <home>/config.json)")
	flags.StringVar(&opts.DashboardPasswordFile, "password-file", "", "Read the initial dashboard password from a file")
	flags.BoolVar(&opts.Debug, "debug", false, "Enable debug logging")
	flags.StringVar(&opts.home, "home", os.Getenv(config.EnvHome), "Data directory (default: portable data directory or ~/.picoclaw-web)")
	opts.Host = flags.String("host", "127.0.0.1", "Dashboard bind host")
	opts.Port = flags.Int("port", launcherconfig.DefaultPort, "Dashboard port")
	opts.RequireDashboardPassword = true
	if err := flags.Parse(args); err != nil {
		return opts, err
	}
	if flags.NArg() != 0 {
		return opts, errors.New("unexpected positional arguments")
	}
	if opts.home == "" && opts.ConfigPath == "" {
		opts.home, opts.tempDir = portable.Paths(executable)
	}
	if opts.home == "" {
		userHome, err := os.UserHomeDir()
		if err != nil {
			return opts, fmt.Errorf("resolve default data directory; provide -home: %w", err)
		}
		opts.home = filepath.Join(userHome, ".picoclaw-web")
	}
	dataDir, err := filepath.Abs(fileutil.ExpandHome(opts.home))
	if err != nil {
		return opts, fmt.Errorf("resolve PicoClaw data directory: %w", err)
	}
	opts.home = dataDir
	if opts.ConfigPath == "" {
		opts.ConfigPath = filepath.Join(dataDir, "config.json")
	}
	return opts, nil
}
