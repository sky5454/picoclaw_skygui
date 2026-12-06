//go:build !custom_channels || channel_weixin

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/health"
	"github.com/sipeed/picoclaw/pkg/pid"
)

func TestWeixinFlowUsesIPCAndKeepsContinuationPrivate(t *testing.T) {
	resetGatewayTestState(t)
	configPath := filepath.Join(t.TempDir(), "isolated-config.json")
	if err := config.SaveConfig(configPath, config.DefaultConfig()); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(configPath)
	listener, err := gatewayipc.Listen(h.gatewayHome)
	if err != nil {
		t.Fatal(err)
	}
	record, err := pid.WriteIPCPidFile(h.gatewayHome)
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { pid.RemovePidFileIfMatch(h.gatewayHome, record.PID, record.Token) })

	var polls, reloads atomic.Int32
	var current atomic.Pointer[health.ReloadStatus]
	current.Store(&health.ReloadStatus{})
	ipcServer := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/health" {
			_ = json.NewEncoder(w).Encode(health.StatusResponse{PID: os.Getpid(), Status: "ok"})
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+record.Token {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/reload/status":
			_ = json.NewEncoder(w).Encode(current.Load())
		case "/reload":
			now := time.Now()
			reloads.Add(1)
			current.Store(&health.ReloadStatus{Generation: 1, StartedAt: &now, FinishedAt: &now})
			w.WriteHeader(http.StatusAccepted)
		case weixinCorePath:
			var request weixinCoreRequest
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Errorf("decode core request: %v", err)
				http.Error(w, "invalid JSON", http.StatusBadRequest)
				return
			}
			switch request.Action {
			case "info":
				_, _ = w.Write([]byte(`{"status":"ok","adapter":{"id":"weixin-ilink","abi":1,"token":"private-qr"},"state":{"key":"private-qr"}}`))
			case "start":
				_ = json.NewEncoder(w).Encode(weixinCoreReply{
					Status: weixinStatusWait, QRContent: "fixture-display",
					State: json.RawMessage(`{"fixture":"private-qr-first"}`),
				})
			case "poll":
				if polls.Add(1) == 1 {
					if !bytes.Contains(request.State, []byte("private-qr-first")) {
						t.Error("first private continuation did not reach the core")
					}
					_ = json.NewEncoder(w).Encode(weixinCoreReply{
						Status: weixinStatusScanned, State: json.RawMessage(`{"fixture":"private-qr-next"}`),
					})
					return
				}
				if !bytes.Contains(request.State, []byte("private-qr-next")) {
					t.Error("updated private continuation did not reach the core")
				}
				_ = json.NewEncoder(w).Encode(weixinCoreReply{Status: weixinStatusConfirmed, AccountID: "fixture-account"})
			default:
				t.Errorf("unexpected QR action %q", request.Action)
				http.Error(w, "invalid action", http.StatusBadRequest)
			}
		default:
			http.NotFound(w, r)
		}
	})}
	go ipcServer.Serve(listener)
	t.Cleanup(func() {
		h.gatewayTransport.CloseIdleConnections()
		_ = ipcServer.Close()
		_ = listener.Close()
	})

	mux := http.NewServeMux()
	h.registerWeixinRoutes(mux)
	info := httptest.NewRecorder()
	mux.ServeHTTP(info, httptest.NewRequest(http.MethodGet, "/api/weixin/adapter", nil))
	if info.Code != http.StatusOK || info.Header().Get("Cache-Control") != "no-store" ||
		strings.TrimSpace(info.Body.String()) != `{"id":"weixin-ilink","abi":1}` {
		t.Fatal("adapter response should expose only the driver ID and ABI")
	}
	call := func(method, path string) weixinFlowResponse {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		if w.Code != http.StatusOK {
			t.Fatalf("%s returned HTTP %d", path, w.Code)
		}
		if strings.Contains(w.Body.String(), "private-qr") || strings.Contains(w.Body.String(), "qr_content") {
			t.Fatal("internal continuation or QR payload leaked into the browser response")
		}
		var reply weixinFlowResponse
		if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
			t.Fatal(err)
		}
		return reply
	}

	started := call(http.MethodPost, "/api/weixin/flows")
	if started.Status != weixinStatusWait || !strings.HasPrefix(started.QRDataURI, "data:image/png;base64,") {
		t.Fatal("browser did not receive a waiting QR image")
	}
	route := "/api/weixin/flows/" + started.FlowID
	scanned := call(http.MethodGet, route)
	if scanned.Status != weixinStatusScanned || scanned.QRDataURI != started.QRDataURI {
		t.Fatal("scanned response did not keep the QR image")
	}
	for range 2 {
		confirmed := call(http.MethodGet, route)
		if confirmed.Status != weixinStatusConfirmed || confirmed.AccountID != "fixture-account" || confirmed.QRDataURI != "" {
			t.Fatal("confirmed reply should keep the account and drop the QR image")
		}
	}
	if polls.Load() != 2 || reloads.Load() != 1 {
		t.Fatalf("polls=%d reloads=%d, want 2 and 1", polls.Load(), reloads.Load())
	}
}

func TestWeixinFlowUsesStdioWhenOffline(t *testing.T) {
	resetGatewayTestState(t)
	h := NewHandler(filepath.Join(t.TempDir(), "isolated-config.json"))
	t.Setenv("PICOCLAW_TEST_WEIXIN_CONFIG", h.configPath)
	t.Setenv("PICOCLAW_TEST_WEIXIN_HOME", h.gatewayHome)
	original := weixinCoreExecCommand
	weixinCoreExecCommand = func(ctx context.Context, _ string, args ...string) *exec.Cmd {
		if strings.Join(args, " ") != "auth weixin --json" {
			t.Fatalf("unexpected core args %q", args)
		}
		return exec.CommandContext(ctx, os.Args[0], "-test.run=^TestWeixinStdioCoreHelper$")
	}
	t.Cleanup(func() { weixinCoreExecCommand = original })

	reply, err := h.requestWeixinCore(t.Context(), weixinCoreRequest{
		Action: "poll", State: json.RawMessage(`{"test":"offline-continuation"}`),
	})
	if err != nil || reply.Status != weixinStatusExpired {
		t.Fatalf("offline poll = %q, %v", reply.Status, err)
	}
}

func TestWeixinStdioCoreHelper(t *testing.T) {
	expected := os.Getenv("PICOCLAW_TEST_WEIXIN_CONFIG")
	if expected == "" {
		return
	}
	if configPath := os.Getenv(config.EnvConfig); configPath != expected ||
		os.Getenv(config.EnvHome) != os.Getenv("PICOCLAW_TEST_WEIXIN_HOME") {
		os.Exit(2)
	}
	var input weixinCoreRequest
	if json.NewDecoder(os.Stdin).Decode(&input) != nil || input.Action != "poll" ||
		!bytes.Contains(input.State, []byte("offline-continuation")) {
		os.Exit(3)
	}
	fmt.Print(`{"status":"expired"}`)
	os.Exit(0)
}
