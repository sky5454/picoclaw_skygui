package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	mcpdashboard "github.com/sipeed/picoclaw/pkg/mcp/dashboard"
)

const gatewayMCPStatusPath = "/internal/mcp/status"

func (h *Handler) registerMCPRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/agents/mcp", h.handleGetMCPStatus)
}

func (h *Handler) handleGetMCPStatus(w http.ResponseWriter, r *http.Request) {
	cfg, err := config.LoadConfig(h.configPath)
	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to load config: %v", err), http.StatusInternalServerError)
		return
	}
	response := mcpdashboard.BuildConfiguredResponse(cfg)
	if upstream, ok := h.fetchGatewayMCPStatus(r, cfg); ok {
		response = reconcileMCPDashboardResponse(upstream, cfg)
	}
	mcpdashboard.SanitizeDashboardResponseWithServers(&response, cfg.Tools.MCP.Servers)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(response)
}

// reconcileMCPDashboardResponse overlays the current persisted configuration
// onto a potentially stale gateway snapshot. The gateway only adopts MCP
// changes after a reload, so using its server list directly would make a
// removed or disabled server reappear in the WebUI until then.
func reconcileMCPDashboardResponse(upstream mcpdashboard.DashboardResponse, cfg *config.Config) mcpdashboard.DashboardResponse {
	configured := mcpdashboard.BuildConfiguredResponse(cfg)
	configured.RuntimeAvailable = upstream.RuntimeAvailable

	liveServers := make(map[string]mcpdashboard.DashboardServer, len(upstream.Servers))
	for _, server := range upstream.Servers {
		liveServers[server.Name] = server
	}

	for i := range configured.Servers {
		server := &configured.Servers[i]
		live, ok := liveServers[server.Name]
		if !ok || !server.Enabled {
			continue
		}
		server.Status = live.Status
		server.Error = live.Error
		server.ToolCount = live.ToolCount
		server.Tools = live.Tools
	}

	return configured
}

func (h *Handler) fetchGatewayMCPStatus(
	ctxRequest *http.Request,
	cfg *config.Config,
) (mcpdashboard.DashboardResponse, bool) {
	pidData := h.gatewayPidForProxy(ctxRequest.Context())
	if pidData == nil || pidData.Token == "" {
		return mcpdashboard.DashboardResponse{}, false
	}
	req, err := http.NewRequestWithContext(ctxRequest.Context(), http.MethodGet, gatewayipc.BaseURL+gatewayMCPStatusPath, nil)
	if err != nil {
		return mcpdashboard.DashboardResponse{}, false
	}
	req.Header.Set("Authorization", "Bearer "+pidData.Token)
	resp, err := h.doGatewayRequest(req, 3*time.Second)
	if err != nil {
		return mcpdashboard.DashboardResponse{}, false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8<<10))
		return mcpdashboard.DashboardResponse{}, false
	}
	var result mcpdashboard.DashboardResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&result); err != nil {
		return mcpdashboard.DashboardResponse{}, false
	}
	if cfg != nil {
		mcpdashboard.SanitizeDashboardResponseWithServers(&result, cfg.Tools.MCP.Servers)
	} else {
		mcpdashboard.SanitizeDashboardResponse(&result)
	}
	return result, true
}

func redactMCPConfigForWeb(cfg *config.Config) *config.Config {
	if cfg == nil {
		return nil
	}
	clone := *cfg
	clone.Tools = cfg.Tools
	clone.Tools.MCP = cfg.Tools.MCP
	clone.Tools.MCP.Servers = make(map[string]config.MCPServerConfig, len(cfg.Tools.MCP.Servers))
	for name, serverCfg := range cfg.Tools.MCP.Servers {
		clone.Tools.MCP.Servers[name] = mcpdashboard.RedactServerConfig(serverCfg)
	}
	return &clone
}

func preserveMCPConfigRedactions(incoming, existing *config.Config) {
	if incoming == nil || existing == nil || len(incoming.Tools.MCP.Servers) == 0 {
		return
	}
	for name, serverCfg := range incoming.Tools.MCP.Servers {
		stored, ok := existing.Tools.MCP.Servers[name]
		if !ok {
			stored, ok = matchingRedactedMCPServer(serverCfg, existing.Tools.MCP.Servers)
		}
		if ok {
			incoming.Tools.MCP.Servers[name] = mcpdashboard.RestoreServerConfigRedactions(serverCfg, stored)
		}
	}
}

func matchingRedactedMCPServer(
	incoming config.MCPServerConfig,
	servers map[string]config.MCPServerConfig,
) (config.MCPServerConfig, bool) {
	var match config.MCPServerConfig
	found := false
	for _, candidate := range servers {
		if !reflect.DeepEqual(incoming, mcpdashboard.RedactServerConfig(candidate)) {
			continue
		}
		if found {
			return config.MCPServerConfig{}, false
		}
		match = candidate
		found = true
	}
	return match, found
}
