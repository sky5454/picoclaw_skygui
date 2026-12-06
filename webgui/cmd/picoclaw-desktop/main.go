package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sipeed/picoclaw/pkg/portable"
	"github.com/sky5454/picoclaw_skygui/webgui/backend"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/startupprefs"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
	"github.com/sky5454/picoclaw_skygui/webgui/frontend"
)

const appName = "PicoClaw"

type commandOptions struct {
	backend     backend.Options
	console     bool
	startHidden bool
	home        string
	tempDir     string
	language    string
}

func main() {
	opts, err := parseCommandOptions(os.Args[1:], os.Stderr)
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err == nil {
		if opts.home != "" {
			err = os.Setenv(config.EnvHome, opts.home)
		}
		if err == nil && opts.tempDir != "" {
			if err = os.MkdirAll(opts.tempDir, 0o700); err == nil {
				err = errors.Join(os.Setenv("TEMP", opts.tempDir), os.Setenv("TMP", opts.tempDir))
			}
		}
	}
	if err == nil {
		if opts.console {
			err = runConsole(opts)
		} else {
			err = runDesktop(opts)
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		if !opts.console {
			showStartupError(err)
		}
		os.Exit(1)
	}
}

func portableInstallPaths(executable, explicitHome, explicitConfig string) (dataHome, tempDir string) {
	bin := filepath.Dir(executable)
	if explicitHome != "" || explicitConfig != "" || !filepath.IsAbs(executable) || !strings.EqualFold(filepath.Base(bin), "bin") {
		return "", ""
	}
	if dataHome, tempDir := portable.Paths(executable); dataHome != "" {
		return dataHome, tempDir
	}
	root := filepath.Dir(bin)
	dataHome = filepath.Join(root, "data")
	tempDir = filepath.Join(root, "cache", "tmp")
	// Preserve the old layout for an executable that the user renamed.
	if info, err := os.Stat(filepath.Join(bin, "picoclaw.exe")); err == nil && info.Mode().IsRegular() {
		return dataHome, tempDir
	}
	data, err := os.Stat(dataHome)
	if err != nil || !data.IsDir() {
		return "", ""
	}
	cache, err := os.Stat(tempDir)
	if err != nil || !cache.IsDir() {
		return "", ""
	}
	return dataHome, tempDir
}

func parseCommandOptions(args []string, output io.Writer) (commandOptions, error) {
	flags := flag.NewFlagSet("picoclaw-desktop", flag.ContinueOnError)
	flags.SetOutput(output)
	flags.Usage = func() {
		fmt.Fprintln(output, "Usage: picoclaw-desktop [options] [config.json]")
		flags.PrintDefaults()
	}
	opts := commandOptions{}
	port := flags.Int("port", 18800, "Dashboard port override")
	host := flags.String("host", "", "Dashboard bind host override")
	public := flags.Bool("public", false, "Listen on all interfaces unless -host is set")
	login := flags.Bool("login", false, "Apply the saved behavior for launch at login")
	flags.StringVar(&opts.home, "home", "", "PicoClaw data directory override")
	flags.BoolVar(&opts.startHidden, "start-hidden", false, "Start in the system tray (with -console, keep the browser closed)")
	flags.BoolVar(&opts.startHidden, "no-browser", false, "Alias for -start-hidden")
	flags.BoolVar(&opts.console, "console", false, "Run the web dashboard without the native window or system tray")
	flags.StringVar(&opts.language, "lang", "", "Tray language (en or zh); defaults to the system locale")
	flags.BoolVar(&opts.backend.Debug, "d", false, "Enable debug logging")
	flags.BoolVar(&opts.backend.Debug, "debug", false, "Enable debug logging")
	if err := flags.Parse(args); err != nil {
		return opts, err
	}
	if flags.NArg() > 1 {
		return opts, errors.New("expected at most one configuration file")
	}
	hiddenExplicit := false
	flags.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "port":
			opts.backend.Port = port
		case "host":
			opts.backend.Host = host
		case "public":
			opts.backend.Public = public
		case "start-hidden", "no-browser":
			hiddenExplicit = true
		}
	})
	if opts.home == "" && flags.NArg() == 0 {
		if executable, err := os.Executable(); err == nil {
			opts.home, opts.tempDir = portableInstallPaths(executable, os.Getenv(config.EnvHome), os.Getenv(config.EnvConfig))
		}
	}
	effectiveHome := utils.GetPicoclawHome()
	if opts.home != "" {
		absoluteHome, err := filepath.Abs(opts.home)
		if err != nil {
			return opts, fmt.Errorf("resolve PicoClaw data directory: %w", err)
		}
		opts.home = absoluteHome
		effectiveHome = absoluteHome
	}
	opts.backend.ConfigPath = os.Getenv(config.EnvConfig)
	if opts.backend.ConfigPath == "" {
		opts.backend.ConfigPath = filepath.Join(effectiveHome, "config.json")
	}
	if flags.NArg() == 1 {
		opts.backend.ConfigPath = flags.Arg(0)
	}
	if *login && !hiddenExplicit {
		silent, err := startupprefs.LoadSilent(effectiveHome)
		if err != nil {
			logger.Warnf("Cannot load desktop startup preference, using silent startup: %v", err)
		}
		opts.startHidden = silent
	}
	opts.backend.LocalAutoLogin = !opts.startHidden
	opts.backend.UpdateSelf = updateDesktop
	return opts, nil
}

func withBackend(opts commandOptions, dataHome string, use func(*backend.Server) error) (err error) {
	finishPanicLog, err := logger.InitPanic(filepath.Join(dataHome, "logs", "launcher_panic.log"))
	if err != nil {
		return err
	}
	defer finishPanicLog()
	if !opts.console || opts.backend.Debug {
		if !opts.backend.Debug {
			logger.DisableConsole()
		}
		if err := logger.EnableFileLogging(filepath.Join(dataHome, "logs", "launcher.log")); err != nil {
			return err
		}
		defer logger.DisableFileLogging()
	}
	defer func() {
		if err != nil {
			logger.Errorf("PicoClaw desktop: %v", err)
		}
	}()
	if opts.backend.Debug {
		logger.SetLevel(logger.DEBUG)
	} else {
		logger.SetLevelFromString(config.ResolveGatewayLogLevel(opts.backend.ConfigPath))
	}
	opts.backend.Frontend, err = frontend.Bundle()
	if err != nil {
		return err
	}
	service, err := backend.Start(opts.backend)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, service.Close()) }()
	if opts.console || opts.backend.Debug {
		fmt.Print(utils.Banner)
		fmt.Fprintln(os.Stdout, "Dashboard:", service.URL)
		if service.PublicURL != "" {
			fmt.Fprintln(os.Stdout, "Network address:", service.PublicURL)
		}
		if service.NeedsSetup {
			fmt.Fprintln(os.Stdout, "Open /launcher-setup to create the dashboard password.")
		}
	}
	return use(service)
}

func runConsole(opts commandOptions) error {
	return withBackend(opts, utils.GetPicoclawHome(), func(service *backend.Server) error {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		if !opts.startHidden {
			if err := utils.OpenBrowser(service.LaunchURL); err != nil {
				// Some platform launch errors quote the argument. LaunchURL can contain a grant.
				logger.Error("Could not open the dashboard in the browser")
			}
		}
		select {
		case <-ctx.Done():
		case <-service.Done():
		}
		return nil
	})
}
