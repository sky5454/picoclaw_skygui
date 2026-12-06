package backend

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
)

type channelIngress struct {
	transport *http.Transport
	config    string
	line      atomic.Pointer[lineIngressRoutes]
}

type lineIngressRoutes struct {
	channels  map[string]string
	callbacks map[string]http.Handler
	cancel    context.CancelFunc
}

func newChannelIngress(home, configPath string) *channelIngress {
	return &channelIngress{transport: gatewayipc.Transport(home), config: configPath}
}

// Only an exact configured LINE POST enters the webhook handler. All other
// dashboard requests keep their original IP allowlist, auth and CSRF checks.
func (i *channelIngress) serveLine(w http.ResponseWriter, r *http.Request) {
	routes := i.line.Load()
	if routes == nil || routes.callbacks[r.URL.Path] == nil {
		http.NotFound(w, r)
		return
	}
	routes.callbacks[r.URL.Path].ServeHTTP(w, r)
}

func (i *channelIngress) dashboard(next, line http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		middleware.StripLocalWorkbenchHeader(r)
		switch ingressPathRoot(path.Clean(r.URL.Path)) {
		case "_ipc", "a2a", ".well-known":
			http.NotFound(w, r)
			return
		}
		if r.Method == http.MethodPost && r.URL.RawPath == "" {
			if routes := i.line.Load(); routes != nil && routes.callbacks[r.URL.Path] != nil {
				line.ServeHTTP(w, r)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func ingressPathRoot(route string) string {
	root, _, _ := strings.Cut(strings.TrimPrefix(route, "/"), "/")
	return strings.ToLower(root)
}

func validLineIngressPath(route string) bool {
	if route == "/" || !strings.HasPrefix(route, "/") ||
		path.Clean(route) != strings.TrimSuffix(route, "/") {
		return false
	}
	for _, c := range route {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' ||
			c >= '0' && c <= '9' || strings.ContainsRune("/-._~!$&'()*+,;=:@", c)) {
			return false
		}
	}
	switch ingressPathRoot(route) {
	case "api", "pico", "_ipc", "a2a", ".well-known", "oauth", "login", "logout",
		"launcher-login", "launcher-setup", "launcher-auto-login", "assets", "config",
		"agent", "models", "logs", "credentials", "channels", "index.html", "favicon.ico",
		"favicon.svg", "favicon-96x96.png", "apple-touch-icon.png", "site.webmanifest", "robots.txt":
		return false
	}
	return true
}

type ingressPlan struct {
	line map[string]string
	tcp  map[string]ingressEndpoint
}

func loadIngressPlan(cfg *config.Config) (ingressPlan, error) {
	plan := ingressPlan{line: make(map[string]string), tcp: make(map[string]ingressEndpoint)}
	var planErr error
	for name, channel := range cfg.Channels {
		if channel == nil || !channel.Enabled {
			continue
		}
		switch channel.Type {
		case config.ChannelLINE, config.ChannelA2A, config.ChannelMaixCam:
		default:
			continue
		}
		decoded, err := channel.GetDecoded()
		if err != nil {
			planErr = errors.Join(planErr, err)
			continue
		}
		switch settings := decoded.(type) {
		case *config.LINESettings:
			route := settings.WebhookPath
			if route == "" {
				route = "/webhook/line"
			}
			if !validLineIngressPath(route) {
				planErr = errors.Join(planErr, fmt.Errorf("LINE channel %q has an invalid or reserved webhook path", name))
				continue
			}
			if _, duplicate := plan.line[route]; duplicate {
				plan.line[route] = ""
				planErr = errors.Join(planErr, fmt.Errorf("LINE webhook path %q is shared by multiple enabled channels", route))
			} else {
				plan.line[route] = name
			}
		case *config.A2ASettings:
			endpoint, err := newA2AEndpoint(name, settings)
			if err != nil {
				planErr = errors.Join(planErr, err)
			} else {
				plan.tcp[name] = endpoint
			}
		case *config.MaixCamSettings:
			if settings.Port < 0 || settings.Port > 65535 {
				planErr = errors.Join(planErr, fmt.Errorf("MaixCam channel %q uses an invalid port", name))
				continue
			}
			plan.tcp[name] = newMaixCamEndpoint(name, settings)
		default:
			planErr = errors.Join(planErr, fmt.Errorf("channel %q has no decoded ingress settings", name))
		}
	}
	return plan, planErr
}

func (i *channelIngress) applyLine(ctx context.Context, channels map[string]string) {
	if old := i.line.Load(); old != nil {
		if maps.Equal(old.channels, channels) {
			return
		}
		old.cancel()
	}
	ctx, cancel := context.WithCancel(ctx)
	routes := &lineIngressRoutes{
		channels: channels, callbacks: make(map[string]http.Handler), cancel: cancel,
	}
	for route, channel := range channels {
		if channel == "" {
			continue
		}
		proxy := i.proxy(channel, "/_ipc/line", false)
		routes.callbacks[route] = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Header.Get("X-Line-Signature") == "" {
				http.Error(w, "Forbidden", http.StatusForbidden)
				return
			}
			deadline := time.Now().Add(30 * time.Second)
			controller := http.NewResponseController(w)
			if controller.SetReadDeadline(deadline) == nil {
				defer controller.SetReadDeadline(time.Time{})
			}
			reqCtx, stop := context.WithDeadline(r.Context(), deadline)
			defer stop()
			detach := context.AfterFunc(ctx, stop)
			defer detach()
			if ctx.Err() != nil {
				http.NotFound(w, r)
				return
			}
			proxy.ServeHTTP(w, r.WithContext(reqCtx))
		})
	}
	i.line.Store(routes)
}

func (i *channelIngress) readPlan() ingressPlan {
	cfg, err := config.LoadConfig(i.config)
	if err != nil {
		logger.WarnC("web", fmt.Sprintf("Disable channel ingress until app config is readable: %v", err))
		return ingressPlan{}
	}
	plan, err := loadIngressPlan(cfg)
	if err != nil {
		logger.WarnC("web", fmt.Sprintf("Invalid channel ingress configuration: %v", err))
	}
	return plan
}

func (i *channelIngress) run(ctx context.Context, initial ingressPlan, stamp ingressConfigStamp) {
	active := make(map[string]*ingressBinding)
	defer func() {
		for _, binding := range active {
			binding.close()
		}
		if routes := i.line.Swap(nil); routes != nil {
			routes.cancel()
		}
		i.transport.CloseIdleConnections()
	}()

	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	plan := initial
	var lastBindError string
	for ctx.Err() == nil {
		currentBindError := ""
		if err := i.reconcile(ctx, active, plan.tcp); err != nil {
			currentBindError = err.Error()
			if currentBindError != lastBindError {
				logger.WarnC("web", currentBindError)
			}
		}
		lastBindError = currentBindError
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			nextStamp := readIngressConfigStamp(i.config)
			if !stamp.equal(nextStamp) {
				plan = i.readPlan()
				i.applyLine(ctx, plan.line)
				stamp = nextStamp
			}
		}
	}
}

type ingressConfigStamp [2]os.FileInfo

func readIngressConfigStamp(configPath string) ingressConfigStamp {
	cfg, _ := os.Stat(configPath)
	security, _ := os.Stat(filepath.Join(filepath.Dir(configPath), config.SecurityConfigFile))
	return ingressConfigStamp{cfg, security}
}

func (a ingressConfigStamp) equal(b ingressConfigStamp) bool {
	for index, info := range a {
		other := b[index]
		if info == nil && other == nil {
			continue
		}
		if info == nil || other == nil || info.Size() != other.Size() ||
			!info.ModTime().Equal(other.ModTime()) || !os.SameFile(info, other) {
			return false
		}
	}
	return true
}

func (i *channelIngress) reconcile(ctx context.Context, active map[string]*ingressBinding, desired map[string]ingressEndpoint) error {
	for name, binding := range active {
		endpoint, keep := desired[name]
		if !keep || !binding.endpoint.equal(endpoint) {
			binding.close()
			delete(active, name)
			continue
		}
		select {
		case <-binding.done:
			binding.close()
			delete(active, name)
		default:
		}
	}
	var bindErr error
	for _, name := range slices.Sorted(maps.Keys(desired)) {
		endpoint := desired[name]
		if active[name] == nil && ctx.Err() == nil {
			binding, err := i.bind(ctx, endpoint)
			if err != nil {
				bindErr = errors.Join(bindErr, fmt.Errorf("listen for %s channel %q: %w", endpoint.protocol, name, err))
				continue
			}
			active[name] = binding
		}
	}
	return bindErr
}
