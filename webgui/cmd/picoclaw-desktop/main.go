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
	"github.com/sipeed/picoclaw/pkg/updater"
	"github.com/sky5454/picoclaw_skygui/webgui/core"
	"github.com/sky5454/picoclaw_skygui/webgui/core/startupprefs"
	"github.com/sky5454/picoclaw_skygui/webgui/core/utils"
	"github.com/sky5454/picoclaw_skygui/webgui/frontend"
)

const appName = "PicoClaw"

type commandOptions struct {
	core        core.Options
	console     bool
	startHidden bool
	home        string
	language    string
}

func main() {
	if err := configurePortableInstall(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		showStartupError(err)
		os.Exit(1)
	}
	opts, err := parseCommandOptions(os.Args[1:], os.Stderr)
	if errors.Is(err, flag.ErrHelp) {
		return
	}
	if err == nil {
		if opts.home != "" {
			err = os.Setenv(config.EnvHome, opts.home)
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

func configurePortableInstall() error {
	executable, err := os.Executable()
	if err != nil {
		return nil
	}
	dataHome, tempDir := portableInstallPaths(executable, os.Getenv(config.EnvHome), os.Getenv(config.EnvConfig))
	if dataHome == "" {
		return nil
	}
	err = errors.Join(os.Setenv(config.EnvHome, dataHome), os.Setenv("TEMP", tempDir), os.Setenv("TMP", tempDir))
	if err != nil {
		return fmt.Errorf("configure portable PicoClaw installation: %w", err)
	}
	return nil
}

func portableInstallPaths(executable, explicitHome, explicitConfig string) (dataHome, tempDir string) {
	bin := filepath.Dir(executable)
	if explicitHome != "" || explicitConfig != "" || !filepath.IsAbs(executable) || !strings.EqualFold(filepath.Base(bin), "bin") {
		return "", ""
	}
	root := filepath.Dir(bin)
	dataHome = filepath.Join(root, "data")
	configFile, err := os.Stat(filepath.Join(dataHome, "config.json"))
	if err != nil || !configFile.Mode().IsRegular() {
		return "", ""
	}
	tempDir = filepath.Join(root, "cache", "tmp")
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
	flags.BoolVar(&opts.core.Debug, "d", false, "Enable debug logging")
	flags.BoolVar(&opts.core.Debug, "debug", false, "Enable debug logging")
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
			opts.core.Port = port
		case "host":
			opts.core.Host = host
		case "public":
			opts.core.Public = public
		case "start-hidden", "no-browser":
			hiddenExplicit = true
		}
	})
	effectiveHome := utils.GetPicoclawHome()
	if opts.home != "" {
		absoluteHome, err := filepath.Abs(opts.home)
		if err != nil {
			return opts, fmt.Errorf("resolve PicoClaw data directory: %w", err)
		}
		opts.home = absoluteHome
		effectiveHome = absoluteHome
	}
	opts.core.ConfigPath = os.Getenv(config.EnvConfig)
	if opts.core.ConfigPath == "" {
		opts.core.ConfigPath = filepath.Join(effectiveHome, "config.json")
	}
	if flags.NArg() == 1 {
		opts.core.ConfigPath = flags.Arg(0)
	}
	if *login && !hiddenExplicit {
		silent, err := startupprefs.LoadSilent(effectiveHome)
		if err != nil {
			logger.Warnf("Cannot load desktop startup preference, using silent startup: %v", err)
		}
		opts.startHidden = silent
	}
	opts.core.LocalAutoLogin = !opts.startHidden
	opts.core.UpdateSelf = updateDesktop
	return opts, nil
}

func withCore(opts commandOptions, dataHome string, use func(*core.Server) error) (err error) {
	finishPanicLog, err := logger.InitPanic(filepath.Join(dataHome, "logs", "launcher_panic.log"))
	if err != nil {
		return err
	}
	defer finishPanicLog()
	if !opts.console || opts.core.Debug {
		if !opts.core.Debug {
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
	if opts.core.Debug {
		logger.SetLevel(logger.DEBUG)
	} else {
		logger.SetLevelFromString(config.ResolveGatewayLogLevel(opts.core.ConfigPath))
	}
	opts.core.Frontend, err = frontend.Bundle()
	if err != nil {
		return err
	}
	service, err := core.Start(opts.core)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, service.Close()) }()
	if opts.console || opts.core.Debug {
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
	return withCore(opts, utils.GetPicoclawHome(), func(service *core.Server) error {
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

func updateDesktop(releaseURL, binary string) error {
	const defaultReleaseURL = "https://api.github.com/repos/sky5454/picoclaw_skygui/releases/latest"
	const desktopBinary = "picoclaw-desktop"
	switch binary {
	case "", desktopBinary, "picoclaw-launcher": // Older dashboard clients may still send the former name.
	default:
		return errors.New("the desktop updater only updates PicoClaw Desktop")
	}
	if releaseURL == "" {
		releaseURL = defaultReleaseURL
	}
	return updater.UpdateSelfFromRelease(releaseURL, "", "", desktopBinary)
}
