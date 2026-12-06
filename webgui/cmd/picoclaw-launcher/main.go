package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sipeed/picoclaw/pkg/updater"
	"github.com/sky5454/picoclaw_skygui/webgui/core"
	"github.com/sky5454/picoclaw_skygui/webgui/core/utils"
	"github.com/sky5454/picoclaw_skygui/webgui/frontend"
)

const appName = "PicoClaw"

func shouldEnableLauncherFileLogging(console, debug bool) bool { return !console || debug }

func main() {
	if err := run(); err != nil {
		logger.Errorf("Launcher: %v", err)
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() error {
	port := flag.Int("port", 18800, "Port to listen on")
	host := flag.String("host", "", "Host to listen on (overrides -public when set)")
	public := flag.Bool("public", false, "Listen on all interfaces (IPv4 and IPv6) instead of localhost only")
	noBrowser := flag.Bool("no-browser", false, "Do not auto-open browser on startup")
	lang := flag.String("lang", "", "Language: en (English) or zh (Chinese). Default: auto-detect from system locale")
	console := flag.Bool("console", false, "Console mode, no GUI")

	var debug bool
	flag.BoolVar(&debug, "d", false, "Enable debug logging")
	flag.BoolVar(&debug, "debug", false, "Enable debug logging")

	flag.Usage = func() {
		fmt.Fprintf(os.Stderr, "%s Launcher - Web console and gateway manager\n\n", appName)
		fmt.Fprintf(os.Stderr, "Usage: %s [options] [config.json]\n\n", os.Args[0])
		fmt.Fprintf(os.Stderr, "Arguments:\n")
		fmt.Fprintf(os.Stderr, "  config.json    Path to the configuration file (default: ~/.picoclaw/config.json)\n\n")
		fmt.Fprintf(os.Stderr, "Options:\n")
		flag.PrintDefaults()
		fmt.Fprintf(os.Stderr, "\nExamples:\n")
		fmt.Fprintf(os.Stderr, "  %s\n", os.Args[0])
		fmt.Fprintf(os.Stderr, "      Use default config path in GUI mode\n")
		fmt.Fprintf(os.Stderr, "  %s ./config.json\n", os.Args[0])
		fmt.Fprintf(os.Stderr, "      Specify a config file\n")
		fmt.Fprintf(
			os.Stderr,
			"  %s -public ./config.json\n",
			os.Args[0],
		)
		fmt.Fprintf(os.Stderr, "      Allow access from other devices on the local network\n")
		fmt.Fprintf(os.Stderr, "  %s -host :: ./config.json\n", os.Args[0])
		fmt.Fprintf(os.Stderr, "      Bind launcher host explicitly with exact host semantics\n")
		fmt.Fprintf(os.Stderr, "  %s -console -d ./config.json\n", os.Args[0])
		fmt.Fprintf(os.Stderr, "      Run in the terminal with debug logs enabled\n")
	}
	flag.Parse()

	opts := core.Options{Debug: debug, LocalAutoLogin: !*noBrowser, UpdateSelf: updateLauncher}
	flag.Visit(func(f *flag.Flag) {
		switch f.Name {
		case "port":
			opts.Port = port
		case "host":
			opts.Host = host
		case "public":
			opts.Public = public
		}
	})
	opts.ConfigPath = utils.GetDefaultConfigPath()
	if flag.NArg() > 0 {
		opts.ConfigPath = flag.Arg(0)
	}
	data := utils.GetPicoclawHome()
	finish, err := logger.InitPanic(filepath.Join(data, "logs", "launcher_panic.log"))
	if err != nil {
		return err
	}
	defer finish()
	if shouldEnableLauncherFileLogging(*console, debug) {
		if !debug {
			logger.DisableConsole()
		}
		if err := logger.EnableFileLogging(filepath.Join(data, "logs", "launcher.log")); err != nil {
			return err
		}
		defer logger.DisableFileLogging()
	}
	if debug {
		logger.SetLevel(logger.DEBUG)
	} else {
		logger.SetLevelFromString(config.ResolveGatewayLogLevel(opts.ConfigPath))
	}
	if *lang != "" {
		SetLanguage(*lang)
	}

	opts.Frontend, err = frontend.Bundle()
	if err != nil {
		return err
	}
	service, err := core.Start(opts)
	if err != nil {
		return err
	}
	if *console || debug {
		fmt.Print(utils.Banner)
		if service.NeedsSetup {
			fmt.Println("First-time setup: open /launcher-setup to create the dashboard password.")
		}
		fmt.Println("Dashboard address:")
		fmt.Println("   ", service.URL)
		if service.PublicURL != "" {
			fmt.Println("   ", service.PublicURL)
		}
	}
	open := func() {
		if err := utils.OpenBrowser(service.LaunchURL); err != nil {
			logger.Errorf("Open browser: %v", err)
		}
	}
	if *console {
		if !*noBrowser {
			open()
		}
		return waitForStop(service)
	}
	runTray(service, !*noBrowser, open)
	return service.Close()
}

func waitForStop(service *core.Server) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	select {
	case <-ctx.Done():
	case <-service.Done():
	}
	return service.Close()
}

func updateLauncher(url, binary string) error {
	if url == "" {
		url = "https://api.github.com/repos/sky5454/picoclaw_skygui/releases/latest"
	}
	return updater.UpdateSelfFromRelease(url, "", "", binary)
}
