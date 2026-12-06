package api

import (
	"net/http"
	"sync"

	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/launcherconfig"
)

// Handler serves HTTP API requests.
type Handler struct {
	configPath                 string
	serverPort                 int
	serverPublic               bool
	gatewayHome                string
	gatewayTransport           *http.Transport
	serverCIDRs                []string
	serverAllowLocalhostBypass bool
	serverTrustedProxyCIDRs    []string
	debug                      bool
	updateSelf                 func(string, string) error
	// Serializes model and config writes with gateway startup.
	configMu sync.Mutex
	// Enabled by the launcher before it starts serving requests.
	gatewayAutoStart bool
	// Protected by gateway.lifecycleMu.
	gatewayAutoStartSuppressed bool
	gatewayClosed              bool
	oauthMu                    sync.Mutex
	oauthFlows                 map[string]*oauthFlow
	oauthState                 map[string]string
	weixinMu                   sync.Mutex
	weixinFlows                map[string]*weixinFlow
	wecomMu                    sync.Mutex
	wecomFlows                 map[string]*wecomFlow
}

// NewHandler creates an instance of the API handler.
func NewHandler(configPath string) *Handler {
	home := globalConfigDir()
	return &Handler{
		gatewayHome:                home,
		gatewayTransport:           gatewayipc.Transport(home),
		configPath:                 configPath,
		serverPort:                 launcherconfig.DefaultPort,
		serverAllowLocalhostBypass: launcherconfig.Default().AllowLocalhostBypass,
		oauthFlows:                 make(map[string]*oauthFlow),
		oauthState:                 make(map[string]string),
		weixinFlows:                make(map[string]*weixinFlow),
		wecomFlows:                 make(map[string]*wecomFlow),
	}
}

// SetServerOptions stores current backend listen options for fallback behavior.
func (h *Handler) SetServerOptions(port int, public bool, allowedCIDRs []string) {
	h.serverPort = port
	h.serverPublic = public
	h.serverCIDRs = append([]string(nil), allowedCIDRs...)
}

func (h *Handler) SetServerAccessOptions(allowLocalhostBypass bool, trustedProxyCIDRs []string) {
	h.serverAllowLocalhostBypass = allowLocalhostBypass
	h.serverTrustedProxyCIDRs = append([]string(nil), trustedProxyCIDRs...)
}

func (h *Handler) SetDebug(debug bool) {
	h.debug = debug
}

// EnableGatewayAutoStart lets the launcher start the gateway in limited mode
// during initial setup, and retry startup after a configuration save.
// Call before serving requests.
func (h *Handler) EnableGatewayAutoStart() {
	h.gatewayAutoStart = true
}

// RegisterRoutes binds all API endpoint handlers to the ServeMux.
func (h *Handler) RegisterRoutes(mux *http.ServeMux) {
	// Config CRUD
	h.registerConfigRoutes(mux)

	// Pico Channel (WebSocket chat)
	h.registerPicoRoutes(mux)

	// Gateway process lifecycle
	h.registerGatewayRoutes(mux)

	// Session history
	h.registerSessionRoutes(mux)
	h.registerFileRoutes(mux)

	// OAuth login and credential management
	h.registerOAuthRoutes(mux)

	// Model list management
	h.registerModelRoutes(mux)

	// Channel catalog (for frontend navigation/config pages)
	h.registerChannelRoutes(mux)

	// Skills and tools support/actions
	h.registerSkillRoutes(mux)
	h.registerToolRoutes(mux)
	h.registerMCPRoutes(mux)
	h.registerSubagentRoutes(mux)

	// Cron job management (proxied to the gateway scheduler)
	h.registerCronRoutes(mux)

	// Slash command metadata for the chat composer palette
	h.registerCommandRoutes(mux)

	// OS startup / launch-at-login
	h.registerStartupRoutes(mux)

	// Launcher service parameters (port/public)
	h.registerLauncherConfigRoutes(mux)

	// Self-update endpoint (requires dashboard auth)
	h.registerUpdateRoutes(mux)

	// Runtime build/version metadata
	h.registerVersionRoutes(mux)

	// WeChat QR login flow
	h.registerWeixinRoutes(mux)

	// WeCom QR login flow
	h.registerWecomRoutes(mux)
}
