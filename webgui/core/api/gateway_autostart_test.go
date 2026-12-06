package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	ppid "github.com/sipeed/picoclaw/pkg/pid"
)

func setupGatewayAutoStartTest(t *testing.T) (*Handler, *int) {
	t.Helper()
	h := newGatewayStartTestHandler(t)
	h.EnableGatewayAutoStart()
	var launches int
	gatewayExecCommand = func(_ string, args ...string) *exec.Cmd {
		launches++
		if len(args) != 2 || args[0] != "gateway" || args[1] != "-E" {
			t.Errorf("gateway args = %q, want [gateway -E]", args)
		}
		return exec.Command(os.Args[0], "-test.run=^TestWaitingGatewayHelper$", "--", "wait-for-launcher")
	}
	t.Cleanup(func() {
		if err := h.Shutdown(); err != nil {
			t.Errorf("shutdown: %v", err)
		}
	})
	return h, &launches
}

func TestGatewayAutoStartAcceptsEmptyOrUnreachableDefault(t *testing.T) {
	for _, model := range []string{"", "local"} {
		t.Run("default="+model, func(t *testing.T) {
			h, launches := setupGatewayAutoStartTest(t)
			cfg, err := config.LoadConfig(h.configPath)
			if err != nil {
				t.Fatal(err)
			}
			cfg.Agents.Defaults.ModelName = model
			cfg.ModelList = []*config.ModelConfig{{ModelName: "local", Model: "vllm/example", APIBase: "http://127.0.0.1:1/v1"}}
			if err := config.SaveConfig(h.configPath, cfg); err != nil {
				t.Fatal(err)
			}

			var starts sync.WaitGroup
			for range 3 {
				starts.Go(func() { h.TryAutoStartGateway(t.Context()) })
			}
			starts.Wait()

			gateway.mu.Lock()
			owned, bootModel := gateway.owned, gateway.bootDefaultModel
			gateway.mu.Unlock()
			if *launches != 1 || !owned || bootModel != model {
				t.Fatalf("launches = %d, owned = %v, default = %q; want 1, true, %q", *launches, owned, bootModel, model)
			}
		})
	}
}

func TestGatewayAutoStartAppliesFirstDefaultWhenIPCReady(t *testing.T) {
	h, launches := setupGatewayAutoStartTest(t)
	cfg, err := config.LoadConfig(h.configPath)
	if err != nil {
		t.Fatal(err)
	}
	cfg.Agents.Defaults.ModelName = ""
	cfg.ModelList = []*config.ModelConfig{openAIModelConfig("first")}
	if err := config.SaveConfig(h.configPath, cfg); err != nil {
		t.Fatal(err)
	}
	h.TryAutoStartGateway(t.Context())
	gateway.mu.Lock()
	child := gateway.cmd
	gateway.mu.Unlock()
	if child == nil || child.Process == nil {
		t.Fatal("no gateway child while the default model is empty")
	}

	const token = "temporary-test-token"
	fake := &fakeGatewayReloadServer{token: token}
	serveTestGatewayIPC(t, child.Process.Pid, fake)
	req := httptest.NewRequest(http.MethodPost, "/api/models/default", strings.NewReader(`{"model_name":"first"}`))
	rec := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.handleSetDefaultModel(rec, req)
	}()
	t.Cleanup(func() { <-done })

	// Let the save begin before the existing child publishes its IPC identity.
	deadline := time.Now().Add(3 * time.Second)
	for {
		saved, err := config.LoadConfig(h.configPath)
		if err == nil && saved.Agents.Defaults.GetModelName() == "first" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("default model was not saved")
		}
		time.Sleep(10 * time.Millisecond)
	}
	writeTestPidFile(t, ppid.PidFileData{PID: child.Process.Pid, Token: token, Transport: gatewayTransportIPC})
	<-done

	fake.mu.Lock()
	posts := fake.postCalls
	fake.mu.Unlock()
	gateway.mu.Lock()
	bootModel := gateway.bootDefaultModel
	gateway.mu.Unlock()
	if rec.Code != http.StatusOK || posts != 1 || *launches != 1 || bootModel != "first" {
		t.Fatalf("save status = %d, reloads = %d, launches = %d, applied default = %q", rec.Code, posts, *launches, bootModel)
	}
}

func TestFailedGatewayAutoStartRetriesOnlyUntilManualStop(t *testing.T) {
	h, launches := setupGatewayAutoStartTest(t)
	launch := gatewayExecCommand
	missing := filepath.Join(t.TempDir(), "missing-engine.exe")
	gatewayExecCommand = func(string, ...string) *exec.Cmd { return exec.Command(missing) }
	h.TryAutoStartGateway(t.Context())
	if got := h.gatewayStatusData(t.Context())["gateway_status"]; got != "error" {
		t.Fatalf("failed start status = %v, want error", got)
	}
	gatewayExecCommand = launch
	save := func() {
		req := httptest.NewRequest(http.MethodPatch, "/api/config", strings.NewReader(`{"agents":{"defaults":{"model_name":"fixed"}},"model_list":[{"model_name":"fixed","model":"vllm/example","api_base":"http://127.0.0.1:1/v1"}]}`))
		rec := httptest.NewRecorder()
		h.handlePatchConfig(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("save returned %d: %s", rec.Code, rec.Body)
		}
	}
	save()
	if *launches != 1 {
		t.Fatalf("launches after fixing config = %d, want 1", *launches)
	}
	stop := httptest.NewRecorder()
	h.handleGatewayStop(stop, httptest.NewRequest(http.MethodPost, "/api/gateway/stop", nil))
	if stop.Code != http.StatusOK {
		t.Fatalf("stop returned %d: %s", stop.Code, stop.Body)
	}
	save()
	h.TryAutoStartGateway(t.Context())
	if *launches != 1 {
		t.Fatalf("launches after manual stop and save = %d, want 1", *launches)
	}
	if err := h.Shutdown(); err != nil {
		t.Fatal(err)
	}
	reopened := NewHandler(h.configPath)
	reopened.EnableGatewayAutoStart()
	t.Cleanup(func() {
		if err := reopened.Shutdown(); err != nil {
			t.Errorf("shutdown reopened launcher: %v", err)
		}
	})
	reopened.TryAutoStartGateway(t.Context())
	if *launches != 2 {
		t.Fatalf("launches after reopening = %d, want 2", *launches)
	}
}
