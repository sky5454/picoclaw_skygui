package localmodel

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const testModel = "qwen4-basalt"

func TestBasaltCheckExistingService(t *testing.T) {
	for _, tc := range []struct {
		name, model, modelStatus, want string
	}{
		{name: "reuse matching model", model: testModel, want: "ready"},
		{name: "occupied by different model", model: "another-model", want: "error"},
		{name: "model failed", model: testModel, modelStatus: "failed", want: "error"},
		{name: "model starting", model: testModel, modelStatus: "starting", want: "starting"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(modelListHandler(tc.model, tc.modelStatus))
			defer server.Close()
			b := &Basalt{
				model: testModel, endpoint: server.URL + "/v1/models",
				command: func() *exec.Cmd {
					t.Fatal("must not start a process on an occupied port")
					return nil
				},
			}
			for _, start := range []bool{false, true} {
				if got := b.Check(t.Context(), start); got.State != tc.want {
					t.Fatalf("Check(start=%t) = %+v, want %s", start, got, tc.want)
				}
			}
		})
	}
}

func TestBasaltCheckConcurrentColdStart(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	processContext, stopProcess := context.WithCancel(t.Context())
	starts := 0
	b := &Basalt{
		model: testModel, endpoint: "http://" + addr + "/v1/models",
		command: func() *exec.Cmd {
			starts++
			cmd := exec.CommandContext(processContext, exe, "-test.run=^TestBasaltModelProcess$")
			cmd.Env = append(cmd.Environ(), "PICOCLAW_TEST_MODEL_ADDR="+addr)
			return cmd
		},
	}
	t.Cleanup(func() {
		stopProcess()
		deadline := time.Now().Add(5 * time.Second)
		for time.Now().Before(deadline) {
			b.mu.Lock()
			stopped := b.started.IsZero()
			b.mu.Unlock()
			if stopped {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
		t.Error("fake model process did not exit")
	})
	if got := b.Check(t.Context(), false); got.State != "stopped" {
		t.Fatalf("cold status check = %+v, want stopped", got)
	}

	const callers = 8
	begin := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < callers; i++ {
		wg.Go(func() {
			<-begin
			if got := b.Check(t.Context(), true); got.State != "starting" && got.State != "ready" {
				t.Errorf("concurrent start = %+v, want starting or ready", got)
			}
		})
	}
	close(begin)
	wg.Wait()

	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		got := b.Check(ctx, false)
		if got.State == "ready" {
			break
		}
		if got.State != "starting" {
			t.Fatalf("waiting for readiness: %+v", got)
		}
		select {
		case <-ctx.Done():
			t.Fatal("fake model did not become ready")
		case <-ticker.C:
		}
	}
	if got := b.Check(ctx, true); got.State != "ready" {
		t.Errorf("start after readiness = %+v, want ready", got)
	}
	if starts != 1 {
		t.Errorf("started %d processes, want one", starts)
	}
}

func TestBasaltModelProcess(t *testing.T) {
	addr := os.Getenv("PICOCLAW_TEST_MODEL_ADDR")
	if addr == "" {
		return
	}
	if err := http.ListenAndServe(addr, modelListHandler(testModel, "")); err != nil {
		t.Fatal(err)
	}
}

func modelListHandler(model, status string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/models", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		entry := map[string]any{"id": model}
		if status != "" {
			entry["status"] = map[string]string{"value": status}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": []map[string]any{entry}})
	})
	return mux
}

func TestLoadBasaltProfile(t *testing.T) {
	dir := t.TempDir()
	p := profile{
		Executable: filepath.Join(dir, "Basalt server.exe"),
		Config:     filepath.Join(dir, "Basalt service config.json"),
		Python:     filepath.Join(dir, "Python runtime", "python.exe"),
		RuntimeBin: filepath.Join(dir, "Basalt runtime bin"),
		Model:      testModel,
	}
	profilePath := filepath.Join(dir, "basalt-service.json")
	write := func(t *testing.T, path string, data []byte) {
		t.Helper()
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name, host, alias, wantError string
		change                       func(*profile)
	}{
		{name: "absolute paths with spaces", host: "127.0.0.1", alias: testModel},
		{name: "relative executable", change: func(p *profile) { p.Executable = "basalt.exe" }, wantError: "absolute Basalt paths"},
		{name: "relative config", change: func(p *profile) { p.Config = "config.json" }, wantError: "absolute Basalt paths"},
		{name: "relative python", change: func(p *profile) { p.Python = "python.exe" }, wantError: "absolute Basalt paths"},
		{name: "relative runtime bin", change: func(p *profile) { p.RuntimeBin = "bin" }, wantError: "absolute Basalt paths"},
		{name: "nonloopback listener", host: "0.0.0.0", alias: testModel, wantError: "loopback address"},
		{name: "missing alias", host: "127.0.0.1", alias: "other-model", wantError: "alias missing"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			config := fmt.Sprintf(`{"server":{"host":%q,"port":18182},"models":[{"alias":%q}]}`, tc.host, tc.alias)
			write(t, p.Config, []byte(config))
			current := p
			if tc.change != nil {
				tc.change(&current)
			}
			data, err := json.Marshal(current)
			if err != nil {
				t.Fatal(err)
			}
			write(t, profilePath, data)
			b, err := load(profilePath)
			if tc.wantError != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantError) {
					t.Fatalf("load() error = %v, want %q", err, tc.wantError)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if b.model != testModel || b.endpoint != "http://127.0.0.1:18182/v1/models" {
				t.Fatalf("model = %q, endpoint = %q", b.model, b.endpoint)
			}
			cmd := b.command()
			wantArgs := []string{p.Executable, "serve", "--python", p.Python, "--config", p.Config}
			if cmd.Path != p.Executable || !slices.Equal(cmd.Args, wantArgs) || cmd.Dir != dir {
				t.Errorf("command path = %q, args = %q, dir = %q; want %q, %q, %q", cmd.Path, cmd.Args, cmd.Dir, p.Executable, wantArgs, dir)
			}
			wantPath := "PATH=" + p.RuntimeBin + string(os.PathListSeparator) + os.Getenv("PATH")
			if !slices.Contains(cmd.Env, wantPath) {
				t.Error("command environment does not prepend the configured runtime bin")
			}
		})
	}
}

func TestInstalledBasaltRejectsRelativeProfilePath(t *testing.T) {
	t.Setenv("PICOCLAW_BASALT_PROFILE", "basalt-service.json")
	b := Installed()
	if b.configError == nil || !strings.Contains(b.configError.Error(), "profile path must be absolute") {
		t.Fatalf("Installed() configuration error = %v, want absolute path requirement", b.configError)
	}
	if got := b.Check(t.Context(), true); got.State != "error" {
		t.Errorf("Check(start=true) = %+v, want error", got)
	}
}
