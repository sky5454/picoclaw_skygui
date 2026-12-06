package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/health"
	ppid "github.com/sipeed/picoclaw/pkg/pid"
)

func serveTestGatewayIPC(t *testing.T, pid int, handler http.Handler) {
	t.Helper()

	listener, err := gatewayipc.Listen(globalConfigDir())
	if err != nil {
		t.Fatalf("listen on test home IPC: %v", err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(health.StatusResponse{Status: "ok", PID: pid})
	})
	mux.Handle("/", handler)
	server := &http.Server{Handler: mux}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	t.Cleanup(func() {
		_ = server.Close()
		if err := <-done; err != http.ErrServerClosed {
			t.Errorf("serve test IPC gateway: %v", err)
		}
	})
}

func TestGatewayTransportRemainsBoundToHandlerHome(t *testing.T) {
	handlers := make(map[string]*Handler)
	for _, name := range []string{"one", "two"} {
		home := t.TempDir()
		t.Setenv(config.EnvHome, home)
		serveTestGatewayIPC(t, 1, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, name)
		}))
		h := NewHandler(filepath.Join(home, "config.json"))
		t.Cleanup(h.gatewayTransport.CloseIdleConnections)
		handlers[name] = h
	}

	for name, h := range handlers {
		for i := 0; i < 2; i++ {
			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, gatewayipc.BaseURL+"/probe", nil)
			if err != nil {
				t.Fatal(err)
			}
			resp, err := h.doGatewayRequest(req, time.Second)
			if err != nil {
				t.Fatal(err)
			}
			body, err := io.ReadAll(resp.Body)
			_ = resp.Body.Close()
			if err != nil || string(body) != name {
				t.Fatalf("response for home %s = %q, %v", name, body, err)
			}
			h.gatewayTransport.CloseIdleConnections()
		}
	}
}

func TestAgentRuntimeStatusesUseIPCAndGatewayBearer(t *testing.T) {
	resetGatewayTestState(t)
	writeTestPidFile(t, ppid.PidFileData{
		PID: os.Getpid(), Token: "agent-status-token", Transport: gatewayTransportIPC,
	})
	serveTestGatewayIPC(t, os.Getpid(), http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer agent-status-token" {
			http.Error(w, "missing gateway bearer", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case gatewayMCPStatusPath:
			_, _ = io.WriteString(w, `{"runtime_available":true,"servers":[]}`)
		case gatewaySubagentsStatusPath:
			_, _ = io.WriteString(w, `{"runtime_available":true,"active":[]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	h := NewHandler(filepath.Join(globalConfigDir(), "config.json"))
	t.Cleanup(h.gatewayTransport.CloseIdleConnections)

	req := httptest.NewRequest(http.MethodGet, "http://browser.example/status", nil)
	mcp, ok := h.fetchGatewayMCPStatus(req, nil)
	if !ok || !mcp.RuntimeAvailable {
		t.Fatalf("MCP status = %#v, ok=%t", mcp, ok)
	}
	if agents := h.fetchGatewaySubagentStatus(req); !agents.RuntimeAvailable {
		t.Fatalf("subagents status = %#v", agents)
	}
}
