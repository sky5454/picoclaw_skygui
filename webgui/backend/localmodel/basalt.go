// Package localmodel starts an explicitly installed Basalt service on the backend host.
package localmodel

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
)

// The host administrator installs this profile beside the binary, outside the agent workspace.
// No dashboard API writes it or accepts process arguments.
type profile struct {
	Executable string `json:"executable"`
	Config     string `json:"config"`
	Python     string `json:"python,omitempty"`
	RuntimeBin string `json:"runtime_bin,omitempty"`
	Model      string `json:"model"`
}

type Status struct {
	State   string `json:"state"`
	Message string `json:"message,omitempty"`
}

type Basalt struct {
	model, endpoint string
	command         func() *exec.Cmd
	configError     error
	mu              sync.Mutex
	started         time.Time
	lastError       string
}

func Installed() *Basalt {
	path := os.Getenv("PICOCLAW_BASALT_PROFILE")
	if path == "" {
		exe, err := os.Executable()
		if err != nil {
			return &Basalt{configError: err}
		}
		path = filepath.Join(filepath.Dir(exe), "basalt-service.json")
		if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
			return &Basalt{}
		}
	} else if !filepath.IsAbs(path) {
		return &Basalt{configError: errors.New("Basalt profile path must be absolute")}
	}
	b, err := load(path)
	if err != nil {
		return &Basalt{configError: err}
	}
	return b
}

func load(path string) (*Basalt, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var p profile
	if err := json.Unmarshal(data, &p); err != nil {
		return nil, err
	}
	if p.Model == "" || !filepath.IsAbs(p.Executable) || !filepath.IsAbs(p.Config) ||
		(p.Python != "" && !filepath.IsAbs(p.Python)) || (p.RuntimeBin != "" && !filepath.IsAbs(p.RuntimeBin)) {
		return nil, errors.New("model and absolute Basalt paths are required")
	}
	data, err = os.ReadFile(p.Config)
	if err != nil {
		return nil, err
	}
	var config struct {
		Server struct {
			Host string
			Port int
		}
		Models []struct{ Alias string }
	}
	if err := json.Unmarshal(data, &config); err != nil {
		return nil, err
	}
	addr, err := netip.ParseAddr(config.Server.Host)
	if err != nil || !addr.IsLoopback() || config.Server.Port < 1 || config.Server.Port > 65535 {
		return nil, errors.New("Basalt must listen on a loopback address and valid port")
	}
	found := false
	for _, m := range config.Models {
		if m.Alias == p.Model {
			found = true
			break
		}
	}
	if !found {
		return nil, errors.New("configured model alias missing from Basalt configuration")
	}
	args := []string{"serve"}
	if p.Python != "" {
		args = append(args, "--python", p.Python)
	}
	args = append(args, "--config", p.Config)
	return &Basalt{
		model: p.Model, endpoint: "http://" + net.JoinHostPort(addr.String(), strconv.Itoa(config.Server.Port)) + "/v1/models",
		command: func() *exec.Cmd {
			cmd := utils.LauncherExecCommand(p.Executable, args...)
			cmd.Dir = filepath.Dir(p.Config)
			if p.RuntimeBin != "" {
				cmd.Env = append(cmd.Environ(), "PATH="+p.RuntimeBin+string(os.PathListSeparator)+os.Getenv("PATH"))
			}
			return cmd
		},
	}, nil
}

var probeClient = &http.Client{
	Transport:     &http.Transport{Proxy: nil},
	Timeout:       2 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// probe distinguishes a free port from an occupied but incompatible service.
func (b *Basalt) probe(ctx context.Context) Status {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, b.endpoint, nil)
	if err != nil {
		return Status{State: "error", Message: "Invalid Basalt endpoint"}
	}
	resp, err := probeClient.Do(req)
	if err != nil {
		if errors.Is(err, syscall.ECONNREFUSED) || (runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(10061))) {
			return Status{State: "stopped"}
		}
		return Status{State: "error", Message: "Basalt endpoint is unreachable or did not respond"}
	}
	defer resp.Body.Close()
	var list struct {
		Data []struct {
			ID     string
			Status struct{ Value string }
		}
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&list) != nil {
		return Status{State: "error", Message: "The configured port is occupied but has no usable model list"}
	}
	for _, m := range list.Data {
		if m.ID == b.model {
			switch m.Status.Value {
			case "failed":
				return Status{State: "error", Message: "Basalt could not load the configured model. Check the service configuration."}
			case "starting", "loading":
				return Status{State: "starting"}
			}
			// A lazy Basalt instance accepts inference requests while unloaded.
			return Status{State: "ready"}
		}
	}
	return Status{State: "error", Message: "The configured port serves a different model"}
}

// Check starts at most one child, even when the startup hook and dashboard race.
// The model is shared across clients and can outlive the workbench.
func (b *Basalt) Check(ctx context.Context, start bool) Status {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.configError != nil {
		return Status{State: "error", Message: "Invalid local Basalt profile. Check basalt-service.json and its model configuration."}
	}
	if b.command == nil {
		return Status{State: "unconfigured"}
	}
	status := b.probe(ctx)
	if status.State == "ready" {
		b.lastError = ""
		return status
	}
	if status.State == "error" {
		return status
	}
	if !b.started.IsZero() {
		if time.Since(b.started) < 2*time.Minute {
			return Status{State: "starting"}
		}
		return Status{State: "error", Message: "Basalt is running but the configured model is not ready. Check the Basalt service."}
	}
	if status.State != "stopped" {
		return status
	}
	if !start || ctx.Err() != nil {
		if b.lastError != "" {
			return Status{State: "error", Message: b.lastError}
		}
		return status
	}
	cmd := b.command()
	if err := cmd.Start(); err != nil {
		b.lastError = "Could not start Basalt. Check its executable and installation."
		return Status{State: "error", Message: b.lastError}
	}
	b.started = time.Now()
	b.lastError = ""
	go func() {
		err := cmd.Wait()
		b.mu.Lock()
		defer b.mu.Unlock()
		b.started = time.Time{}
		if err != nil {
			b.lastError = fmt.Sprintf("Basalt exited with %s. Check the Basalt configuration.", strings.TrimSpace(err.Error()))
		}
	}()
	return Status{State: "starting"}
}
