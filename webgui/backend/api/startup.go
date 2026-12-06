package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/startupprefs"
)

type autoStartRequest struct {
	Enabled *bool `json:"enabled"`
	Silent  *bool `json:"silent"`
}

type autoStartResponse struct {
	Enabled     bool   `json:"enabled"`
	Silent      bool   `json:"silent"`
	Supported   bool   `json:"supported"`
	Platform    string `json:"platform"`
	NeedsUpdate bool   `json:"needs_update"`
}

// An empty entry represents missing OS registration. Login registration is shared
// by all profiles of this OS user. A user must explicitly save to update it.
type loginEntry struct {
	read   func() (string, error)
	write  func(string) error
	format func(string, []string) string
}

var autoStartMu sync.Mutex

func (h *Handler) registerStartupRoutes(mux *http.ServeMux) {
	h.registerStartupRoutesWithEntry(mux, platformLoginEntry)
}

func (h *Handler) registerStartupRoutesWithEntry(mux *http.ServeMux, resolve func() (loginEntry, error)) {
	mux.HandleFunc("GET /api/system/autostart", h.autoStartHandler(resolve, false))
	mux.HandleFunc("PUT /api/system/autostart", h.autoStartHandler(resolve, true))
}

func (h *Handler) autoStartHandler(resolve func() (loginEntry, error), update bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req autoStartRequest
		if update {
			decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
			decoder.DisallowUnknownFields()
			if err := decoder.Decode(&req); err != nil ||
				decoder.Decode(new(any)) != io.EOF || (req.Enabled == nil && req.Silent == nil) {
				writeAutoStartError(w, http.StatusBadRequest, "Expected a JSON object with enabled or silent")
				return
			}
		}

		entry, err := resolve()
		if err != nil {
			writeAutoStartError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if update && entry.read == nil {
			writeAutoStartError(w, http.StatusBadRequest, "Launch at login is not supported on this platform")
			return
		}
		autoStartMu.Lock()
		defer autoStartMu.Unlock()
		status, err := h.applyAutoStart(entry, req)
		if err != nil {
			writeAutoStartError(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, status)
	}
}

func writeAutoStartError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func (h *Handler) applyAutoStart(entry loginEntry, req autoStartRequest) (autoStartResponse, error) {
	status := autoStartResponse{Platform: runtime.GOOS, Silent: startupprefs.DefaultSilent, Supported: entry.read != nil}
	if !status.Supported {
		return status, nil
	}
	current, err := entry.read()
	if err != nil {
		return status, fmt.Errorf("read PicoClaw login entry: %w", err)
	}
	status.Enabled = current != ""
	status.Silent, err = startupprefs.LoadSilent(h.gatewayHome)
	if err != nil {
		return status, fmt.Errorf("read PicoClaw startup preference: %w", err)
	}
	enabled := status.Enabled
	if req.Enabled != nil {
		enabled = *req.Enabled
	}
	var desired string
	if enabled {
		executable, args, err := h.resolveLaunchCommand()
		if err != nil {
			return status, err
		}
		desired = entry.format(executable, args)
	}
	if req.Enabled == nil && req.Silent == nil {
		status.NeedsUpdate = status.Enabled && current != desired
		return status, nil
	}

	silentChanged := req.Silent != nil && *req.Silent != status.Silent
	if silentChanged {
		if err := startupprefs.SaveSilent(h.gatewayHome, *req.Silent); err != nil {
			return status, fmt.Errorf("save PicoClaw startup preference: %w", err)
		}
	}
	if current != desired {
		if err := entry.write(desired); err != nil {
			if silentChanged {
				err = errors.Join(err, startupprefs.SaveSilent(h.gatewayHome, status.Silent))
			}
			return status, fmt.Errorf("update PicoClaw login entry: %w", err)
		}
	}
	status.Enabled = enabled
	if silentChanged {
		status.Silent = *req.Silent
	}
	return status, nil
}

func (h *Handler) resolveLaunchCommand() (string, []string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", nil, fmt.Errorf("resolve PicoClaw executable: %w", err)
	}
	home, err := filepath.Abs(h.gatewayHome)
	if err != nil {
		return "", nil, fmt.Errorf("resolve PicoClaw data directory: %w", err)
	}
	args := []string{"-login", "-home", home}
	if h.debug {
		args = append(args, "-d")
	}
	if h.configPath != "" {
		configPath, err := filepath.Abs(h.configPath)
		if err != nil {
			return "", nil, fmt.Errorf("resolve PicoClaw configuration: %w", err)
		}
		args = append(args, "--", configPath)
	}
	return executable, args, nil
}
