package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/health"
	"github.com/sipeed/picoclaw/pkg/logger"
	ppid "github.com/sipeed/picoclaw/pkg/pid"
)

var (
	gatewayReloadRequestTimeout = 5 * time.Second
	gatewayReloadWaitTimeout    = 15 * time.Second
	gatewayReloadPollInterval   = 100 * time.Millisecond
)

const gatewayReloadMaxAttempts = 3

// reloadGatewayAfterModelSave applies a saved model configuration to a running
// gateway. Failure to reload does not fail the save: the config is already
// persisted and the dashboard will keep showing the restart-required banner.
func (h *Handler) reloadGatewayAfterModelSave(ctx context.Context, cfg *config.Config) {
	if err := h.reloadGatewayAfterConfigSave(ctx, cfg); err != nil {
		logger.Warnf("gateway reload after model config change failed: %v", err)
	}
}

// reloadGatewayAfterConfigSave reloads a running gateway so model changes take
// effect without restarting the process. It waits for the gateway loop to
// report completion, then records the saved config as the new boot signature
// so the dashboard no longer shows a false "restart required" banner.
//
// If startup failed, a new child can read the saved config directly. The
// caller holds h.configMu so rapid saves are applied in order.
func (h *Handler) reloadGatewayAfterConfigSave(ctx context.Context, appliedCfg *config.Config) error {
	pidData := h.gatewayPIDForConfigReload(ctx)
	if pidData == nil {
		h.tryAutoStartGatewayLocked(ctx)
		return nil
	}
	if pidData.Token == "" {
		return nil
	}

	ctx, cancel := context.WithTimeout(ctx, gatewayReloadWaitTimeout)
	defer cancel()
	token := pidData.Token
	for attempt := 0; attempt < gatewayReloadMaxAttempts; attempt++ {
		before, err := h.fetchGatewayReloadStatus(ctx, token)
		if err != nil {
			// Older gateways expose /reload but not /reload/status. Trigger the
			// reload anyway; the banner stays visible until the next restart.
			_, _, _ = h.postGatewayReload(ctx, token)
			return fmt.Errorf("read gateway reload status: %w", err)
		}
		if before.InProgress {
			if err = h.waitForGatewayReloadIdle(ctx, token); err != nil {
				return err
			}
			continue
		}

		postAt := time.Now()
		statusCode, body, err := h.postGatewayReload(ctx, token)
		if err != nil {
			return fmt.Errorf("trigger gateway reload: %w", err)
		}
		if statusCode == http.StatusAccepted || statusCode == http.StatusOK {
			status, waitErr := h.waitForGatewayReloadAfter(
				ctx,
				token,
				before.Generation,
				postAt,
			)
			if waitErr != nil {
				return waitErr
			}
			if status.LastError != "" {
				return fmt.Errorf("gateway reload failed: %s", status.LastError)
			}
			h.markGatewayConfigApplied(appliedCfg, pidData)
			return nil
		}
		if statusCode == http.StatusInternalServerError && strings.Contains(body, "reload already in progress") {
			if err = h.waitForGatewayReloadIdle(ctx, token); err != nil {
				return err
			}
			continue
		}
		return fmt.Errorf("trigger gateway reload: status %d: %s", statusCode, body)
	}

	return fmt.Errorf("gateway reload did not start: another reload kept running")
}

// A save may arrive after the child loaded its original config and before it
// exposes reload over IPC. Wait for that child so the save can still take effect.
func (h *Handler) gatewayPIDForConfigReload(ctx context.Context) *ppid.PidFileData {
	if data := h.gatewayPidForProxy(ctx); data != nil {
		return data
	}

	gateway.mu.Lock()
	exited, deadline := gateway.exited, gateway.startupDeadline
	gateway.mu.Unlock()
	if exited == nil || deadline.IsZero() {
		return nil
	}

	ctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	ticker := time.NewTicker(gatewayReloadPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-exited:
			return nil
		case <-ticker.C:
			if data := h.gatewayPidForProxy(ctx); data != nil {
				return data
			}
		}
	}
}

func (h *Handler) markGatewayConfigApplied(cfg *config.Config, appliedTo *ppid.PidFileData) {
	if cfg == nil {
		return
	}

	gateway.mu.Lock()
	defer gateway.mu.Unlock()

	// Do not resurrect a stale signature if the gateway stopped while waiting.
	if gateway.pidData == nil || gateway.pidData.PID != appliedTo.PID || gateway.pidData.Token != appliedTo.Token {
		return
	}
	gateway.bootDefaultModel = strings.TrimSpace(cfg.Agents.Defaults.GetModelName())
	gateway.bootConfigSignature = computeConfigSignature(cfg)
}

func (h *Handler) fetchGatewayReloadStatus(ctx context.Context, token string) (*health.ReloadStatus, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, gatewayipc.BaseURL+"/reload/status", nil)
	if err != nil {
		return nil, err
	}
	setGatewayReloadAuth(req, token)

	resp, err := h.doGatewayRequest(req, gatewayReloadRequestTimeout)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("status %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var status health.ReloadStatus
	if err = json.NewDecoder(resp.Body).Decode(&status); err != nil {
		return nil, fmt.Errorf("decode response: %w", err)
	}
	return &status, nil
}

func (h *Handler) postGatewayReload(ctx context.Context, token string) (int, string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, gatewayipc.BaseURL+"/reload", nil)
	if err != nil {
		return 0, "", err
	}
	setGatewayReloadAuth(req, token)

	resp, err := h.doGatewayRequest(req, gatewayReloadRequestTimeout)
	if err != nil {
		return 0, "", err
	}
	defer resp.Body.Close()

	body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	return resp.StatusCode, strings.TrimSpace(string(body)), nil
}

func setGatewayReloadAuth(req *http.Request, token string) {
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
}

func (h *Handler) waitForGatewayReloadIdle(ctx context.Context, token string) error {
	for {
		status, err := h.fetchGatewayReloadStatus(ctx, token)
		if err == nil && !status.InProgress {
			return nil
		}
		if err := waitGatewayReloadPoll(ctx); err != nil {
			return err
		}
	}
}

func (h *Handler) waitForGatewayReloadAfter(
	ctx context.Context,
	token string,
	generation uint64,
	startedAfter time.Time,
) (*health.ReloadStatus, error) {
	for {
		status, err := h.fetchGatewayReloadStatus(ctx, token)
		if err == nil &&
			status.Generation > generation &&
			!status.InProgress &&
			status.StartedAt != nil &&
			!status.StartedAt.Before(startedAfter) {
			return status, nil
		}
		if err := waitGatewayReloadPoll(ctx); err != nil {
			return nil, err
		}
	}
}

func waitGatewayReloadPoll(ctx context.Context) error {
	timer := time.NewTimer(gatewayReloadPollInterval)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return fmt.Errorf("timed out waiting for gateway reload to finish: %w", ctx.Err())
		}
		return fmt.Errorf("wait for gateway reload: %w", ctx.Err())
	case <-timer.C:
		return nil
	}
}
