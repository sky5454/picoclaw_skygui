// Package backend runs the PicoClaw management API and WebSocket proxy for a GUI host.
package backend

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sipeed/picoclaw/pkg/netbind"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/api"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/dashboardauth"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/launcherconfig"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/localmodel"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
)

// Options configures the service for a browser or desktop host.
type Options struct {
	// ConfigPath defaults to PICOCLAW_CONFIG, then PICOCLAW_HOME/config.json.
	ConfigPath string
	// A nil override preserves launcher-config.json and PICOCLAW_LAUNCHER_HOST precedence.
	Host   *string
	Port   *int
	Public *bool
	Debug  bool
	// LocalAutoLogin enables a short-lived login grant for a local, user-opened view.
	LocalAutoLogin bool
	// RequireDashboardPassword requires an initialized password store before serving HTTP.
	RequireDashboardPassword bool
	// DashboardPasswordFile supplies a single password for a new store in required-password mode.
	DashboardPasswordFile string
	// Frontend contains index.html and its assets. Nil serves only the API and proxy.
	Frontend fs.FS
	// DesktopTransfers serves one-use file selections from the native window, behind dashboard auth.
	DesktopTransfers http.Handler
	// UpdateSelf is provided by the executable that owns its release channel.
	UpdateSelf func(releaseURL, binary string) error
}

// Server owns the listeners and the gateway it starts. The host owns its window,
// signal handling and logging. The gateway controller and data home are process-wide.
type Server struct {
	URL string
	// LaunchURL may contain a single-use credential. Only hand it to the local view.
	LaunchURL  string
	PublicURL  string
	NeedsSetup bool

	handler   *api.Handler
	basalt    *localmodel.Basalt
	ingress   *channelIngress
	http      *http.Server
	store     *dashboardauth.Store
	ctx       context.Context
	stop      context.CancelCauseFunc
	done      chan struct{}
	restartMu sync.Mutex
	err       error
}

var running atomic.Bool

// Start binds the service, registers the same dashboard authentication as the
// standalone launcher, then starts or attaches to the gateway when configured.
func Start(opts Options) (*Server, error) {
	if !running.CompareAndSwap(false, true) {
		return nil, errors.New("a dashboard backend is already active in this process")
	}
	s, err := start(opts)
	if err != nil {
		running.Store(false)
	}
	return s, err
}

func start(opts Options) (*Server, error) {
	path := opts.ConfigPath
	if path == "" {
		path = utils.GetDefaultConfigPath()
	}
	configPath, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("resolve app config: %w", err)
	}
	launcherPath := launcherconfig.PathForAppConfig(configPath)
	cfg, err := launcherconfig.Load(launcherPath, launcherconfig.Default())
	if err != nil {
		logger.WarnCF("web", "Cannot load launcher config, using defaults", map[string]any{"error": err.Error()})
		cfg = launcherconfig.Default()
	}
	port, public := cfg.Port, cfg.Public
	if opts.Port != nil {
		port = *opts.Port
	}
	if port < 1 || port > 65535 {
		return nil, fmt.Errorf("invalid port %d (expected 1–65535)", port)
	}
	if opts.Public != nil {
		public = *opts.Public
	}
	var rawHost string
	if opts.Host != nil {
		rawHost = *opts.Host
	}
	host, override, err := resolveLauncherHostInput(rawHost, opts.Host != nil, os.Getenv(launcherconfig.EnvLauncherHost))
	if err != nil {
		return nil, fmt.Errorf("invalid launcher host: %w", err)
	}
	if override {
		public = false
	}
	if decision := launcherAllowlistBypassLogPolicy(host, public, cfg); decision.emit {
		if decision.level == logger.WARN {
			logger.WarnC("web", decision.message)
		} else {
			logger.InfoC("web", decision.message)
		}
	}
	listen, err := openLauncherListeners(host, public, strconv.Itoa(port))
	if err != nil {
		return nil, fmt.Errorf("open launcher listeners: %w", err)
	}
	for _, msg := range listen.Degraded {
		logger.WarnC("web", msg)
	}
	if err := utils.EnsureOnboarded(configPath); err != nil {
		logger.WarnC("web", fmt.Sprintf("Initialize app config: %v", err))
	}

	s, err := newServer(opts, configPath, launcherPath, cfg, listen, port, public)
	if err != nil {
		for _, ln := range listen.Listeners {
			_ = ln.Close()
		}
		return nil, err
	}
	s.serve(listen.Listeners)
	return s, nil
}

func newServer(opts Options, configPath, launcherPath string, cfg launcherconfig.Config, listen netbind.OpenResult, port int, public bool) (_ *Server, err error) {
	cookie, err := middleware.NewLauncherDashboardSessionCookie()
	if err != nil {
		return nil, fmt.Errorf("dashboard session cookie: %w", err)
	}
	store, storeErr := dashboardauth.New(utils.GetPicoclawHome())
	var passwordStore api.PasswordStore
	switch {
	case storeErr == nil:
		passwordStore = store
		defer func() {
			if err != nil {
				_ = store.Close()
			}
		}()
	case errors.Is(storeErr, dashboardauth.ErrUnsupportedPlatform):
		passwordStore = launcherconfig.NewPasswordStore(launcherPath, cfg)
		storeErr = nil
	default:
		// Auth handlers return a service error while the password store is unavailable.
		logger.ErrorC("web", fmt.Sprintf("Open dashboard password store: %v", storeErr))
	}
	migrated, err := launcherconfig.MigrateLegacyLauncherToken(context.Background(), passwordStore, launcherPath, cfg)
	if err != nil {
		return nil, fmt.Errorf("migrate legacy dashboard login: %w", err)
	}
	if migrated.CleanupErr != nil {
		logger.WarnC("web", fmt.Sprintf("Clean legacy launcher config: %v", migrated.CleanupErr))
	}
	var grant *middleware.LauncherDashboardLocalAutoLogin
	var setup bool
	if opts.RequireDashboardPassword {
		if storeErr != nil {
			return nil, fmt.Errorf("open required dashboard password store: %w", storeErr)
		}
		if err := initializeDashboardPassword(context.Background(), passwordStore, opts.DashboardPasswordFile); err != nil {
			return nil, err
		}
	} else if passwordStore != nil {
		initialized, initErr := passwordStore.IsInitialized(context.Background())
		if initErr != nil {
			logger.ErrorC("web", fmt.Sprintf("Read dashboard password state: %v", initErr))
		} else if !initialized {
			setup = true
		} else if shouldEnableLocalAutoLogin(!opts.LocalAutoLogin, listen.ProbeHost) {
			grant, err = middleware.NewLauncherDashboardLocalAutoLogin(5 * time.Minute)
			if err != nil {
				return nil, fmt.Errorf("local dashboard login: %w", err)
			}
		}
	}
	mux := http.NewServeMux()
	api.RegisterLauncherAuthRoutes(mux, api.LauncherAuthRouteOpts{
		SessionCookie:       cookie,
		PasswordStore:       passwordStore,
		StoreError:          storeErr,
		DisableInitialSetup: opts.RequireDashboardPassword,
	})
	h := api.NewHandler(configPath)
	h.SetDebug(opts.Debug)
	h.EnableGatewayAutoStart()
	h.SetSelfUpdater(opts.UpdateSelf)
	h.SetServerOptions(port, public, cfg.AllowedCIDRs)
	h.SetServerAccessOptions(cfg.AllowLocalhostBypass, cfg.TrustedProxyCIDRs)
	h.RegisterRoutes(mux)
	basalt := localmodel.Installed()
	modelService := func(w http.ResponseWriter, r *http.Request) {
		canStart := middleware.IsLocalWorkbench(r)
		start := r.Method == http.MethodPost
		if start && !canStart {
			http.Error(w, "Starting a model requires a directly connected local workbench", http.StatusForbidden)
			return
		}
		status := basalt.Check(r.Context(), start)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(w).Encode(struct {
			localmodel.Status
			CanStart bool `json:"canStart"`
		}{status, canStart})
	}
	mux.HandleFunc("GET /api/local-model/status", modelService)
	mux.HandleFunc("POST /api/local-model/start", modelService)
	if opts.DesktopTransfers != nil {
		mux.Handle("/api/desktop/transfers/{id}", opts.DesktopTransfers)
	}
	if opts.Frontend != nil {
		registerEmbedRoutes(mux, opts.Frontend)
	}
	ipPolicy := middleware.IPAllowlistConfig{
		AllowedCIDRs:         cfg.AllowedCIDRs,
		AllowLocalhostBypass: cfg.AllowLocalhostBypass,
		TrustedProxyCIDRs:    cfg.TrustedProxyCIDRs,
	}
	allowed, err := middleware.IPAllowlist(ipPolicy, mux)
	if err != nil {
		return nil, fmt.Errorf("launcher address policy: %w", err)
	}
	localWorkbench, err := middleware.LocalWorkbenchPolicy(cfg.TrustedProxyCIDRs)
	if err != nil {
		return nil, fmt.Errorf("local workbench address policy: %w", err)
	}
	auth := middleware.LauncherDashboardAuth(middleware.LauncherDashboardAuthConfig{
		ExpectedCookie:   cookie,
		IsLocalWorkbench: localWorkbench,
		LocalAutoLogin:   grant,
	}, allowed)
	ingress := newChannelIngress(utils.GetPicoclawHome(), configPath)
	webhook, err := middleware.IPAllowlist(ipPolicy, http.HandlerFunc(ingress.serveLine))
	if err != nil {
		return nil, fmt.Errorf("LINE webhook address policy: %w", err)
	}
	dashboard := middleware.CSRF(middleware.JSONContentType(auth))
	handler := middleware.Recoverer(middleware.Logger(middleware.SecurityHeaders(
		middleware.ReferrerPolicyNoReferrer(ingress.dashboard(dashboard, webhook)),
	)))
	if _, err := h.EnsurePicoChannel(); err != nil {
		logger.WarnC("web", fmt.Sprintf("Configure Pico channel: %v", err))
	}
	addr := "http://" + net.JoinHostPort(listen.ProbeHost, strconv.Itoa(port))
	ctx, cancel := context.WithCancelCause(context.Background())
	s := &Server{
		URL:        addr,
		LaunchURL:  addr + launcherBrowserLaunchSuffix(setup, grant),
		NeedsSetup: setup,
		handler:    h,
		basalt:     basalt,
		ingress:    ingress,
		store:      store,
		ctx:        ctx,
		stop:       cancel,
		done:       make(chan struct{}),
		http:       &http.Server{Handler: handler, BaseContext: func(net.Listener) context.Context { return ctx }},
	}
	if ip := advertiseIPForWildcardBindHosts(listen.BindHosts); ip != "" {
		s.PublicURL = "http://" + net.JoinHostPort(ip, strconv.Itoa(port))
	}
	return s, nil
}

func (s *Server) serve(listeners []net.Listener) {
	var workers sync.WaitGroup
	stamp := readIngressConfigStamp(s.ingress.config)
	plan := s.ingress.readPlan()
	s.ingress.applyLine(s.ctx, plan.line)
	workers.Go(func() { s.ingress.run(s.ctx, plan, stamp) })
	for _, ln := range listeners {
		workers.Go(func() {
			if err := s.http.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
				s.stop(fmt.Errorf("serve %s: %w", ln.Addr(), err))
			}
		})
	}
	workers.Go(func() { s.handler.TryAutoStartGateway(s.ctx) })
	workers.Go(func() {
		status := s.basalt.Check(s.ctx, true)
		switch status.State {
		case "error":
			logger.WarnC("local-model", status.Message)
		case "ready":
			logger.InfoC("local-model", "Reusing the configured Basalt model service")
		case "starting":
			logger.InfoC("local-model", "Starting the configured Basalt model service")
		}
	})
	go func() {
		<-s.ctx.Done()
		cause := context.Cause(s.ctx)
		if errors.Is(cause, context.Canceled) {
			cause = nil
		}
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		err := s.http.Shutdown(ctx)
		cancel()
		if err != nil {
			_ = s.http.Close()
		}
		workers.Wait()
		s.restartMu.Lock()
		gatewayErr := s.handler.Shutdown()
		s.restartMu.Unlock()
		var storeErr error
		if s.store != nil {
			storeErr = s.store.Close()
		}
		s.err = errors.Join(cause, err, gatewayErr, storeErr)
		running.Store(false)
		close(s.done)
	}()
}

// Done closes after HTTP, owned gateway and password-store cleanup.
func (s *Server) Done() <-chan struct{} { return s.done }

// RestartGateway applies the launcher's normal restart policy.
func (s *Server) RestartGateway() (int, error) {
	s.restartMu.Lock()
	defer s.restartMu.Unlock()
	if s.ctx.Err() != nil {
		return 0, errors.New("launcher is closing")
	}
	return s.handler.RestartGateway()
}

// Close is safe to call more than once and reports serving and cleanup errors.
func (s *Server) Close() error {
	s.stop(context.Canceled)
	<-s.done
	return s.err
}
