package api

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"reflect"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/health"
	"github.com/sipeed/picoclaw/pkg/logger"
	ppid "github.com/sipeed/picoclaw/pkg/pid"
	"github.com/sipeed/picoclaw/pkg/providers/modelconfig"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/utils"
)

// gateway holds the state for the managed gateway process.
var gateway = struct {
	lifecycleMu         sync.Mutex
	mu                  sync.Mutex
	cmd                 *exec.Cmd
	exited              chan struct{}
	owned               bool // true if we started the process, false if we attached to an existing one
	bootDefaultModel    string
	bootConfigSignature string
	runtimeStatus       string
	startupDeadline     time.Time
	logs                *LogBuffer
	pidData             *ppid.PidFileData // verified gateway identity from .picoclaw.pid
	picoToken           string            // cached raw pico token for upstream gateway proxy injection
}{
	runtimeStatus: "stopped",
	logs:          NewLogBuffer(200),
}

// refreshPicoTokensLocked reads the pico token from config and caches it.
// Caller must hold gateway.mu (or be sole writer).
func refreshPicoTokensLocked(configPath string) {
	cfg, err := config.LoadConfig(configPath)
	if err != nil {
		return
	}
	var picoCfg config.PicoSettings
	if bc := cfg.Channels.GetByType(config.ChannelPico); bc != nil {
		decoded, err := bc.GetDecoded()
		if err == nil && decoded != nil {
			if p, ok := decoded.(*config.PicoSettings); ok {
				picoCfg = *p
			}
		}
	}
	gateway.picoToken = picoCfg.Token.String()
}

// ensurePicoTokenCachedLocked lazily fills the in-memory pico token cache when
// the launcher has already discovered a running gateway via pidData, but has
// not yet refreshed the token into memory.
func ensurePicoTokenCachedLocked(configPath string) {
	if gateway.picoToken != "" {
		return
	}
	refreshPicoTokensLocked(configPath)
}

func (h *Handler) gatewayCommandArgs() []string {
	args := []string{"gateway", "-E"}
	if h.debug {
		args = append(args, "-d")
	}
	return args
}

const (
	protocolKey = "Sec-WebSocket-Protocol"
	tokenPrefix = "token."
)

// picoGatewayProtocol returns the gateway-facing pico subprotocol that the
// launcher should inject when proxying browser traffic upstream.
func picoGatewayProtocol() string {
	gateway.mu.Lock()
	defer gateway.mu.Unlock()
	if gateway.picoToken == "" {
		return ""
	}
	return tokenPrefix + gateway.picoToken
}

var (
	gatewayStartupWindow          = 15 * time.Second
	gatewayRestartGracePeriod     = 15 * time.Second
	gatewayRestartForceKillWindow = 3 * time.Second
	gatewayRestartPollInterval    = 100 * time.Millisecond
	gatewayExecCommand            = exec.Command
	gatewayKillProcessGroup       = utils.KillLauncherProcessGroup
	gatewayProcessIdentity        = isGatewayProcess
)

var gatewayHealthGet = func(h *Handler, ctx context.Context, timeout time.Duration) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, gatewayipc.BaseURL+"/health", nil)
	if err != nil {
		return nil, err
	}
	return h.doGatewayRequest(req, timeout)
}

func (h *Handler) validateGatewayPID(ctx context.Context, data *ppid.PidFileData) error {
	if data == nil || data.PID <= 0 {
		return errors.New("invalid gateway PID record")
	}
	if data.Transport != gatewayTransportIPC {
		return fmt.Errorf("gateway PID %d uses an older transport; stop it before starting the IPC gateway", data.PID)
	}

	resp, err := gatewayHealthGet(h, ctx, 800*time.Millisecond)
	if err != nil {
		return fmt.Errorf("gateway PID %d IPC health check: %w", data.PID, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("gateway IPC health check returned status %d", resp.StatusCode)
	}

	var status health.StatusResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&status); err != nil {
		return fmt.Errorf("decode gateway IPC health response: %w", err)
	}
	if status.PID != data.PID {
		return fmt.Errorf("gateway IPC health PID mismatch: file %d, IPC %d", data.PID, status.PID)
	}
	return nil
}

// readGatewayPID checks that the live process in the PID file is serving this
// home's IPC endpoint. Preserve live PID files so a concurrent or older gateway
// cannot accidentally be replaced or stopped by the launcher.
func (h *Handler) readGatewayPID(ctx context.Context) (*ppid.PidFileData, error) {
	data := ppid.ReadPidFileWithCheck(h.gatewayHome)
	if data == nil {
		return nil, nil
	}
	if err := h.validateGatewayPID(ctx, data); err != nil {
		return nil, err
	}
	return data, nil
}

// registerGatewayRoutes binds gateway lifecycle endpoints to the ServeMux.
func (h *Handler) registerGatewayRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/gateway/status", h.handleGatewayStatus)
	mux.HandleFunc("GET /api/gateway/logs", h.handleGatewayLogs)
	mux.HandleFunc("POST /api/gateway/logs/clear", h.handleGatewayClearLogs)
	mux.HandleFunc("POST /api/gateway/start", h.handleGatewayStart)
	mux.HandleFunc("POST /api/gateway/stop", h.handleGatewayStop)
	mux.HandleFunc("POST /api/gateway/restart", h.handleGatewayRestart)
}

// TryAutoStartGateway starts or attaches to the IPC gateway when the launcher opens.
func (h *Handler) TryAutoStartGateway(ctx context.Context) {
	h.configMu.Lock()
	defer h.configMu.Unlock()
	h.tryAutoStartGatewayLocked(ctx)
}

// tryAutoStartGatewayLocked also retries after a config save if a prior launch
// failed. The engine already supports startup without a default model via -E.
// The caller holds h.configMu.
func (h *Handler) tryAutoStartGatewayLocked(ctx context.Context) {
	if !h.gatewayAutoStart {
		return
	}
	gateway.lifecycleMu.Lock()
	defer gateway.lifecycleMu.Unlock()
	if h.gatewayAutoStartSuppressed || h.gatewayClosed || ctx.Err() != nil {
		return
	}

	pidData, err := h.readGatewayPID(ctx)
	if err != nil {
		logger.WarnC("gateway", fmt.Sprintf("Skip auto-starting gateway: %v", err))
		return
	}

	gateway.mu.Lock()
	defer gateway.mu.Unlock()

	if gateway.owned && isCmdProcessAliveLocked(gateway.cmd) {
		return
	}
	if ctx.Err() != nil {
		return
	}

	pid, err := h.startGatewayLocked("starting", pidData)
	if err != nil {
		setGatewayRuntimeStatusLocked("error")
		logger.ErrorC("gateway", fmt.Sprintf("Failed to auto-start gateway: %v", err))
		return
	}
	if pidData == nil {
		logger.InfoC("gateway", fmt.Sprintf("Gateway auto-started (PID: %d)", pid))
	}
}

// gatewayStartReady validates whether current config can start the gateway.
func (h *Handler) gatewayStartReady() (bool, string, error) {
	cfg, err := config.LoadConfig(h.configPath)
	if err != nil {
		return false, "", fmt.Errorf("failed to load config: %w", err)
	}
	normalizeStoredModelNames(cfg)

	modelName := strings.TrimSpace(cfg.Agents.Defaults.GetModelName())
	if modelName == "" {
		return false, "no default model configured", nil
	}
	if aliasModels := modelConfigsByName(cfg)[modelName]; len(aliasModels) > 1 {
		if err := validateDefaultChainModelSet(
			modelName,
			aliasModels,
			true,
			defaultChainProvider(cfg),
		); err != nil {
			// Validation failures are readiness reasons, not handler errors.
			//nolint:nilerr
			return false, err.Error(), nil
		}
	}

	modelCfg := lookupModelConfig(cfg, modelName)
	if modelCfg == nil {
		return false, fmt.Sprintf("default model %q is invalid", modelName), nil
	}
	if !defaultModelAllowedForModelConfig(modelCfg, defaultChainProvider(cfg)) {
		return false, fmt.Sprintf("default model %q is not usable for chat", modelName), nil
	}

	if !rawTemplateHasConfiguration(modelCfg) {
		return false, fmt.Sprintf("default model %q has no credentials configured", modelName), nil
	}
	if requiresRuntimeProbe(modelCfg) && !probeLocalModelAvailability(modelCfg) {
		if fallbackName, ok := firstReadyFallbackModel(cfg, defaultChainProvider(cfg)); ok {
			logger.InfoCF("gateway", "Default model is unreachable; starting gateway with a fallback model",
				map[string]any{
					"default_model":  modelName,
					"fallback_model": fallbackName,
				})
			return true, "", nil
		}
		return false, fmt.Sprintf("default model %q is not reachable", modelName), nil
	}

	return true, "", nil
}

// firstReadyFallbackModel returns the first fallback model in the default chain
// that can serve chat requests. It keeps the launcher startable when the
// configured primary is only temporarily unreachable.
func firstReadyFallbackModel(cfg *config.Config, defaultProvider string) (string, bool) {
	if cfg == nil {
		return "", false
	}

	for _, rawFallback := range cfg.Agents.Defaults.ModelFallbacks {
		fallbackName := strings.TrimSpace(rawFallback)
		if fallbackName == "" {
			continue
		}
		fallbackCfg := lookupModelConfig(cfg, fallbackName)
		if fallbackCfg == nil {
			continue
		}
		if !defaultModelAllowedForModelConfig(fallbackCfg, defaultProvider) {
			continue
		}
		if !rawTemplateHasConfiguration(fallbackCfg) {
			continue
		}
		if requiresRuntimeProbe(fallbackCfg) && !probeLocalModelAvailability(fallbackCfg) {
			continue
		}
		return fallbackName, true
	}

	return "", false
}

func lookupModelConfig(cfg *config.Config, modelName string) *config.ModelConfig {
	modelCfg, err := modelconfig.ResolveModelConfig(cfg, modelName)
	if err != nil {
		return nil
	}
	return modelCfg
}

func computeConfigSignature(cfg *config.Config) string {
	if cfg == nil {
		return ""
	}
	var parts []string
	parts = append(parts, "default_provider:"+defaultChainProvider(cfg))
	defaultModel := strings.TrimSpace(cfg.Agents.Defaults.GetModelName())
	if defaultModel != "" {
		parts = append(parts, "model:"+defaultModel)
	}
	modelStreamingSignatures := computeModelStreamingSignatures(cfg)
	if len(modelStreamingSignatures) > 0 {
		parts = append(parts, "model_streaming:"+strings.Join(modelStreamingSignatures, ","))
	}
	toolFlags := []struct {
		enabled bool
		key     string
	}{
		{cfg.Tools.ReadFile.Enabled, "read_file"},
		{cfg.Tools.WriteFile.Enabled, "write_file"},
		{cfg.Tools.ListDir.Enabled, "list_dir"},
		{cfg.Tools.EditFile.Enabled, "edit_file"},
		{cfg.Tools.AppendFile.Enabled, "append_file"},
		{cfg.Tools.Exec.Enabled, "exec"},
		{cfg.Tools.Exec.AllowLocalWorkbench, "exec.local_workbench"},
		{cfg.Tools.Exec.AllowRemote, "exec.remote"},
		{cfg.Tools.Cron.Enabled, "cron"},
		{cfg.Tools.Web.Enabled, "web"},
		{cfg.Tools.WebFetch.Enabled, "web_fetch"},
		{cfg.Tools.Message.Enabled, "message"},
		{cfg.Tools.SendFile.Enabled, "send_file"},
		{cfg.Tools.FindSkills.Enabled, "find_skills"},
		{cfg.Tools.InstallSkill.Enabled, "install_skill"},
		{cfg.Tools.Spawn.Enabled, "spawn"},
		{cfg.Tools.SpawnStatus.Enabled, "spawn_status"},
		{cfg.Tools.I2C.Enabled, "i2c"},
		{cfg.Tools.SPI.Enabled, "spi"},
		{cfg.Tools.MCP.Enabled, "mcp"},
		{cfg.Tools.MCP.Discovery.Enabled, "mcp_discovery"},
		{cfg.Tools.MCP.Discovery.UseRegex, "mcp_discovery_regex"},
		{cfg.Tools.MCP.Discovery.UseBM25, "mcp_discovery_bm25"},
	}
	toolSignatures := make([]string, 0, len(toolFlags))
	for _, tf := range toolFlags {
		if tf.enabled {
			toolSignatures = append(toolSignatures, tf.key)
		}
	}
	if len(toolSignatures) > 0 {
		parts = append(parts, "tools:"+strings.Join(toolSignatures, ","))
	}
	if cfg.Tools.Web.Enabled {
		webConfig, err := json.Marshal(canonicalizeSignatureValue(reflect.ValueOf(cfg.Tools.Web)))
		if err == nil {
			parts = append(parts, "webcfg:"+string(webConfig))
		}
	}
	channelSignatures := computeChannelSignatures(cfg.Channels)
	if len(channelSignatures) > 0 {
		parts = append(parts, "channels:"+strings.Join(channelSignatures, ","))
	}
	return strings.Join(parts, ";")
}

func computeModelStreamingSignatures(cfg *config.Config) []string {
	if cfg == nil {
		return nil
	}
	defaultProvider := strings.TrimSpace(cfg.Agents.Defaults.Provider)
	if defaultProvider == "" {
		defaultProvider = "openai"
	}
	type streamingRef struct {
		scope string
		name  string
	}

	refs := []streamingRef{{
		scope: "defaults.primary",
		name:  strings.TrimSpace(cfg.Agents.Defaults.GetModelName()),
	}}
	for i, name := range cfg.Agents.Defaults.ModelFallbacks {
		refs = append(refs, streamingRef{
			scope: "defaults.fallback:" + strconv.Itoa(i),
			name:  name,
		})
	}
	if cfg.Agents.Defaults.Routing != nil {
		refs = append(refs, streamingRef{
			scope: "defaults.routing.light",
			name:  cfg.Agents.Defaults.Routing.LightModel,
		})
	}
	for agentIndex, agent := range cfg.Agents.List {
		if agent.Model == nil {
			continue
		}
		refs = append(refs, streamingRef{
			scope: "agent:" + strconv.Itoa(agentIndex) + ".primary",
			name:  agent.Model.Primary,
		})
		for i, name := range agent.Model.Fallbacks {
			refs = append(refs, streamingRef{
				scope: "agent:" + strconv.Itoa(agentIndex) + ".fallback:" + strconv.Itoa(i),
				name:  name,
			})
		}
	}

	seenEntries := make(map[string]bool)
	signatures := make([]string, 0, len(refs))
	for _, ref := range refs {
		ref.name = strings.TrimSpace(ref.name)
		if ref.name == "" {
			continue
		}
		referenceEntry := strings.Join([]string{ref.scope, ref.name}, ":")
		if !seenEntries[referenceEntry] {
			seenEntries[referenceEntry] = true
			signatures = append(signatures, referenceEntry)
		}
		for _, match := range modelConfigsMatchingSignatureRef(cfg.ModelList, ref.name, defaultProvider) {
			mc := match.model
			entry := strings.Join([]string{
				ref.scope,
				ref.name,
				strconv.Itoa(match.index),
				strings.TrimSpace(mc.Provider),
				strings.TrimSpace(mc.Model),
				strconv.FormatBool(mc.Streaming.Enabled),
			}, ":")
			if seenEntries[entry] {
				continue
			}
			seenEntries[entry] = true
			signatures = append(signatures, entry)
		}
	}
	sort.Strings(signatures)
	return signatures
}

type signatureModelConfigMatch struct {
	index int
	model *config.ModelConfig
}

func modelConfigsMatchingSignatureRef(
	modelList []*config.ModelConfig,
	raw string,
	defaultProvider string,
) []signatureModelConfigMatch {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	matches := make([]signatureModelConfigMatch, 0, 1)
	for i, mc := range modelList {
		if mc == nil || strings.TrimSpace(mc.ModelName) != raw {
			continue
		}
		matches = append(matches, signatureModelConfigMatch{index: i, model: mc})
	}
	if len(matches) > 0 {
		return matches
	}
	cfg := &config.Config{
		Agents: config.AgentsConfig{
			Defaults: config.AgentDefaults{Provider: defaultProvider},
		},
		ModelList: modelList,
	}
	resolved, err := modelconfig.ResolveModelConfig(cfg, raw)
	if err != nil {
		return nil
	}
	for i, modelCfg := range modelList {
		if modelConfigsMatchResolvedEntry(modelCfg, resolved, defaultProvider) {
			return []signatureModelConfigMatch{{index: i, model: modelCfg}}
		}
	}
	return nil
}

func modelConfigsMatchResolvedEntry(
	left,
	right *config.ModelConfig,
	defaultProvider string,
) bool {
	if left == nil || right == nil || left.IsVirtual() {
		return false
	}
	leftProvider, leftModel := modelConfigProviderAndID(left, defaultProvider)
	rightProvider, rightModel := modelconfig.ExtractProtocol(right)
	return left.ModelName == right.ModelName &&
		modelconfig.ModelKey(leftProvider, leftModel) == modelconfig.ModelKey(rightProvider, rightModel) &&
		left.APIBase == right.APIBase &&
		left.APIKey() == right.APIKey() &&
		left.Enabled == right.Enabled &&
		left.AuthMethod == right.AuthMethod &&
		left.ConnectMode == right.ConnectMode
}

func modelConfigProviderAndID(mc *config.ModelConfig, defaultProvider string) (string, string) {
	if mc == nil {
		return "", ""
	}
	if strings.TrimSpace(mc.Provider) != "" {
		return modelconfig.ExtractProtocol(mc)
	}
	return modelconfig.SplitModelProviderAndID(mc.Model, defaultProvider)
}

func computeChannelSignatures(channels config.ChannelsConfig) []string {
	if len(channels) == 0 {
		return nil
	}

	keys := make([]string, 0, len(channels))
	for name := range channels {
		keys = append(keys, name)
	}
	sort.Strings(keys)

	signatures := make([]string, 0, len(keys))
	for _, name := range keys {
		channel := channels[name]
		if channel == nil {
			signatures = append(signatures, name+":<nil>")
			continue
		}

		payload := struct {
			Enabled            bool                       `json:"enabled"`
			Type               string                     `json:"type"`
			AllowFrom          config.FlexibleStringSlice `json:"allow_from,omitempty"`
			CommandsEnabled    bool                       `json:"commands_enabled"`
			ReasoningChannelID string                     `json:"reasoning_channel_id,omitempty"`
			GroupTrigger       config.GroupTriggerConfig  `json:"group_trigger,omitempty"`
			Typing             config.TypingConfig        `json:"typing,omitempty"`
			Placeholder        config.PlaceholderConfig   `json:"placeholder,omitempty"`
			Settings           json.RawMessage            `json:"settings,omitempty"`
		}{
			Enabled:            channel.Enabled,
			Type:               channel.Type,
			AllowFrom:          channel.AllowFrom,
			CommandsEnabled:    channel.CommandsAreEnabled(),
			ReasoningChannelID: channel.ReasoningChannelID,
			GroupTrigger:       channel.GroupTrigger,
			Typing:             channel.Typing,
			Placeholder:        channel.Placeholder,
			Settings:           normalizeChannelSettings(channel),
		}

		encoded, err := json.Marshal(payload)
		if err != nil {
			signatures = append(signatures, name+":<invalid>")
			continue
		}
		signatures = append(signatures, name+":"+string(encoded))
	}

	return signatures
}

func normalizeChannelSettings(channel *config.Channel) json.RawMessage {
	if channel == nil {
		return nil
	}

	decoded, err := channel.GetDecoded()
	if err == nil && decoded != nil {
		normalized, err := json.Marshal(canonicalizeSignatureValue(reflect.ValueOf(decoded)))
		if err == nil {
			return normalized
		}
	}

	return normalizeRawJSON(channel.Settings)
}

func normalizeRawJSON(raw config.RawNode) json.RawMessage {
	if len(raw) == 0 {
		return nil
	}

	var value any
	if err := json.Unmarshal(raw, &value); err != nil {
		return bytes.TrimSpace(raw)
	}

	normalized, err := json.Marshal(value)
	if err != nil {
		return bytes.TrimSpace(raw)
	}
	return normalized
}

func canonicalizeSignatureValue(value reflect.Value) any {
	if !value.IsValid() {
		return nil
	}

	if value.CanInterface() {
		switch typed := value.Interface().(type) {
		case config.SecureString:
			return typed.String()
		case *config.SecureString:
			if typed == nil {
				return ""
			}
			return typed.String()
		case config.SecureStrings:
			return typed.Values()
		case *config.SecureStrings:
			if typed == nil {
				return nil
			}
			return typed.Values()
		}
	}

	switch value.Kind() {
	case reflect.Interface, reflect.Pointer:
		if value.IsNil() {
			return nil
		}
		return canonicalizeSignatureValue(value.Elem())
	case reflect.Struct:
		result := make(map[string]any)
		valueType := value.Type()
		for i := 0; i < value.NumField(); i++ {
			field := valueType.Field(i)
			if field.PkgPath != "" {
				continue
			}
			tag := field.Tag.Get("json")
			name := field.Name
			if tag != "" {
				if comma := strings.Index(tag, ","); comma >= 0 {
					tag = tag[:comma]
				}
				if tag == "-" {
					continue
				}
				if tag != "" {
					name = tag
				}
			}
			result[name] = canonicalizeSignatureValue(value.Field(i))
		}
		return result
	case reflect.Slice, reflect.Array:
		length := value.Len()
		result := make([]any, 0, length)
		for i := 0; i < length; i++ {
			result = append(result, canonicalizeSignatureValue(value.Index(i)))
		}
		return result
	case reflect.Map:
		if value.Type().Key().Kind() != reflect.String {
			return value.Interface()
		}
		result := make(map[string]any, value.Len())
		iter := value.MapRange()
		for iter.Next() {
			result[iter.Key().String()] = canonicalizeSignatureValue(iter.Value())
		}
		return result
	default:
		if value.CanInterface() {
			return value.Interface()
		}
		return nil
	}
}

func gatewayRestartRequiredBySignature(bootSignature, currentSignature, gatewayStatus string) bool {
	if gatewayStatus != "running" {
		return false
	}
	if bootSignature == "" || currentSignature == "" {
		return false
	}
	return bootSignature != currentSignature
}

func isCmdProcessAliveLocked(cmd *exec.Cmd) bool {
	if cmd == nil || cmd.Process == nil {
		return false
	}

	return isGatewayProcessAlive(cmd.Process)
}

func setGatewayRuntimeStatusLocked(status string) {
	gateway.runtimeStatus = status
	if status == "starting" || status == "restarting" {
		gateway.startupDeadline = time.Now().Add(gatewayStartupWindow)
		return
	}
	gateway.startupDeadline = time.Time{}
}

// attachToGatewayProcess attaches to an existing gateway process by PID
// and updates the gateway state accordingly.
// Assumes gateway.mu is held by the caller.
func attachToGatewayProcessLocked(pid int, cfg *config.Config) error {
	if gateway.cmd != nil && gateway.cmd.Process != nil && gateway.cmd.Process.Pid == pid {
		return nil
	}
	process, err := os.FindProcess(pid)
	if err != nil {
		return fmt.Errorf("failed to find process for PID %d: %w", pid, err)
	}

	if gateway.cmd != nil && gateway.cmd.Process != nil && !gateway.owned {
		_ = gateway.cmd.Process.Release()
	}
	gateway.cmd = &exec.Cmd{Process: process}
	gateway.exited = nil
	gateway.owned = false // We didn't start this process
	setGatewayRuntimeStatusLocked("running")

	// Update bootDefaultModel and bootConfigSignature from config
	if cfg != nil {
		defaultModelName := strings.TrimSpace(cfg.Agents.Defaults.GetModelName())
		gateway.bootDefaultModel = defaultModelName
		gateway.bootConfigSignature = computeConfigSignature(cfg)
	}

	logger.InfoC("gateway", fmt.Sprintf("Attached to gateway process (PID: %d)", pid))
	return nil
}

func gatewayStatusWithoutHealthLocked() string {
	if gateway.runtimeStatus == "starting" || gateway.runtimeStatus == "restarting" {
		if gateway.startupDeadline.IsZero() || time.Now().Before(gateway.startupDeadline) {
			return gateway.runtimeStatus
		}
		return "error"
	}
	if gateway.runtimeStatus == "running" {
		// For attached processes there is no waiter goroutine; degrade stale
		// running state once the tracked process exits.
		if !isCmdProcessAliveLocked(gateway.cmd) {
			if !gateway.owned && gateway.cmd != nil && gateway.cmd.Process != nil {
				_ = gateway.cmd.Process.Release()
			}
			gateway.cmd = nil
			gateway.owned = false
			gateway.bootDefaultModel = ""
			gateway.bootConfigSignature = ""
			return "stopped"
		}
		return "running"
	}
	if gateway.runtimeStatus == "error" {
		return "error"
	}
	return "stopped"
}

func waitForGatewayProcessExit(cmd *exec.Cmd, timeout time.Duration) bool {
	if cmd == nil || cmd.Process == nil {
		return true
	}

	deadline := time.Now().Add(timeout)
	for {
		if !isCmdProcessAliveLocked(cmd) {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(gatewayRestartPollInterval)
	}
}

// Shutdown releases launcher state and waits for its own gateway to exit.
func (h *Handler) Shutdown() error {
	gateway.lifecycleMu.Lock()
	defer gateway.lifecycleMu.Unlock()
	defer h.gatewayTransport.CloseIdleConnections()
	h.gatewayClosed = true

	gateway.mu.Lock()
	cmd, owned, exited := gateway.cmd, gateway.owned, gateway.exited
	var err error
	if owned {
		_, err = stopGatewayLocked()
	} else if cmd != nil && cmd.Process != nil {
		// Drop the process handle acquired by os.FindProcess when attaching.
		err = cmd.Process.Release()
	}
	gateway.cmd = nil
	gateway.owned = false
	gateway.exited = nil
	gateway.bootDefaultModel = ""
	gateway.bootConfigSignature = ""
	gateway.pidData = nil
	gateway.picoToken = ""
	setGatewayRuntimeStatusLocked("stopped")
	gateway.logs = NewLogBuffer(200)
	gateway.mu.Unlock()

	if err != nil && !errors.Is(err, os.ErrProcessDone) {
		return err
	}
	if exited == nil {
		return nil
	}
	select {
	case <-exited:
		return nil
	case <-time.After(gatewayRestartGracePeriod):
	}
	if owned && cmd != nil && cmd.Process != nil {
		if err := cmd.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
			return fmt.Errorf("force-stop owned gateway: %w", err)
		}
		select {
		case <-exited:
			return nil
		case <-time.After(gatewayRestartForceKillWindow):
		}
	}
	return errors.New("timed out waiting for gateway process to exit")
}

// stopGatewayLocked sends a stop signal to the gateway process.
// Assumes gateway.mu is held by the caller.
// Returns the PID of the stopped process and any error encountered.
func stopGatewayLocked() (int, error) {
	if gateway.cmd == nil || gateway.cmd.Process == nil {
		return 0, nil
	}

	pid := gateway.cmd.Process.Pid
	// Send SIGTERM for graceful shutdown (SIGKILL on Windows)
	var sigErr error
	if runtime.GOOS == "windows" {
		sigErr = gateway.cmd.Process.Kill()
	} else {
		sigErr = gateway.cmd.Process.Signal(syscall.SIGTERM)
	}

	if sigErr != nil {
		return pid, sigErr
	}

	logger.InfoC("gateway", fmt.Sprintf("Sent stop signal to gateway (PID: %d)", pid))
	gateway.cmd = nil
	gateway.owned = false
	gateway.bootDefaultModel = ""
	gateway.pidData = nil
	setGatewayRuntimeStatusLocked("stopped")

	return pid, nil
}

func stopGatewayProcess(cmd *exec.Cmd, owned bool) error {
	if cmd == nil || cmd.Process == nil || !isCmdProcessAliveLocked(cmd) {
		return nil
	}

	var stopErr error
	if runtime.GOOS == "windows" {
		stopErr = cmd.Process.Kill()
	} else {
		stopErr = cmd.Process.Signal(syscall.SIGTERM)
	}
	if stopErr != nil && isCmdProcessAliveLocked(cmd) {
		return fmt.Errorf("failed to stop existing gateway: %w", stopErr)
	}

	if waitForGatewayProcessExit(cmd, gatewayRestartGracePeriod) {
		return nil
	}

	var killErr error
	if owned {
		killErr = gatewayKillProcessGroup(cmd)
	} else {
		killErr = cmd.Process.Kill()
	}
	if killErr != nil && isCmdProcessAliveLocked(cmd) {
		return fmt.Errorf("failed to force-stop existing gateway: %w", killErr)
	}
	if waitForGatewayProcessExit(cmd, gatewayRestartForceKillWindow) {
		return nil
	}

	return fmt.Errorf("existing gateway did not exit")
}

func (h *Handler) startGatewayLocked(initialStatus string, existing *ppid.PidFileData) (int, error) {
	cfg, err := config.LoadConfig(h.configPath)
	if err != nil {
		return 0, fmt.Errorf("failed to load config: %w", err)
	}
	defaultModelName := strings.TrimSpace(cfg.Agents.Defaults.GetModelName())

	var cmd *exec.Cmd
	var pid int

	if existing != nil {
		pid = existing.PID
		if err = attachToGatewayProcessLocked(pid, cfg); err != nil {
			logger.ErrorC("gateway", fmt.Sprintf("Failed to attach to existing gateway (PID %d): %v", pid, err))
			return 0, err
		}

		gateway.pidData = existing
		refreshPicoTokensLocked(h.configPath)
		return pid, nil
	}

	// Start new process
	// Locate the picoclaw executable
	execPath := utils.FindPicoclawBinary()
	logger.InfoC("gateway", fmt.Sprintf("Starting gateway process (%s)", execPath))

	cmd = gatewayExecCommand(execPath, h.gatewayCommandArgs()...)
	applyLauncherProcAttrs(cmd)
	cmd.Env = append(os.Environ(), config.EnvHome+"="+h.gatewayHome)
	// Forward the launcher's config path via the environment variable that
	// GetConfigPath() already reads, so the gateway sub-process uses the same
	// config file without requiring a --config flag on the gateway subcommand.
	if h.configPath != "" {
		cmd.Env = append(cmd.Env, config.EnvConfig+"="+h.configPath)
	}

	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		return 0, fmt.Errorf("failed to create stdout pipe: %w", err)
	}

	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		return 0, fmt.Errorf("failed to create stderr pipe: %w", err)
	}

	// Clear old logs for this new run
	gateway.logs.Reset()

	// Ensure Pico Channel is configured before starting gateway
	changed, err := h.ensurePicoChannelLocked()
	if err != nil {
		logger.ErrorC("gateway", fmt.Sprintf("Warning: failed to ensure pico channel: %v", err))
		// Non-fatal: gateway can still start without pico channel
	}
	// Refresh cached pico token in case EnsurePicoChannel generated a new one.
	// Already holding gateway.mu from caller.
	if changed {
		refreshPicoTokensLocked(h.configPath)
		cfg, err = config.LoadConfig(h.configPath)
		if err != nil {
			return 0, fmt.Errorf("failed to reload config after ensuring pico channel: %w", err)
		}
		defaultModelName = strings.TrimSpace(cfg.Agents.Defaults.GetModelName())
	}

	if err := cmd.Start(); err != nil {
		return 0, fmt.Errorf("failed to start gateway: %w", err)
	}
	exited := make(chan struct{})
	gateway.cmd = cmd
	gateway.exited = exited
	gateway.owned = true // We started this process
	gateway.pidData = nil
	gateway.bootDefaultModel = defaultModelName
	gateway.bootConfigSignature = computeConfigSignature(cfg)
	setGatewayRuntimeStatusLocked(initialStatus)
	pid = cmd.Process.Pid
	logger.InfoC("gateway", fmt.Sprintf("Started picoclaw gateway (PID: %d) from %s", pid, execPath))

	// Capture stdout/stderr in background
	go scanPipe(stdoutPipe, gateway.logs)
	go scanPipe(stderrPipe, gateway.logs)

	// Wait for exit in background and clean up
	go func() {
		defer close(exited)
		if err := cmd.Wait(); err != nil {
			logger.ErrorC("gateway", fmt.Sprintf("Gateway process exited: %v", err))
		} else {
			logger.InfoC("gateway", "Gateway process exited normally")
		}

		gateway.mu.Lock()
		if gateway.cmd == cmd {
			gateway.cmd = nil
			gateway.owned = false
			gateway.pidData = nil
			gateway.bootDefaultModel = ""
			gateway.bootConfigSignature = ""
			if gateway.runtimeStatus == "starting" {
				setGatewayRuntimeStatusLocked("error")
			} else if gateway.runtimeStatus != "restarting" {
				setGatewayRuntimeStatusLocked("stopped")
			}
		}
		gateway.mu.Unlock()
	}()

	// Mark the child ready once its published PID matches this home's IPC server.
	go func() {
		timer := time.NewTicker(500 * time.Millisecond)
		defer timer.Stop()
		for i := 0; i < 30; i++ {
			select {
			case <-exited:
				return
			case <-timer.C:
			}
			pd, err := h.readGatewayPID(context.Background())
			if err != nil || pd == nil || pd.PID != pid {
				continue
			}

			gateway.mu.Lock()
			if gateway.cmd == cmd {
				gateway.pidData = pd
				refreshPicoTokensLocked(h.configPath)
				setGatewayRuntimeStatusLocked("running")
				logger.InfoC("gateway", fmt.Sprintf("Gateway IPC ready (PID: %d)", pd.PID))
			}
			gateway.mu.Unlock()
			return
		}
	}()

	return pid, nil
}

// handleGatewayStart starts the picoclaw gateway subprocess.
//
//	POST /api/gateway/start
func (h *Handler) handleGatewayStart(w http.ResponseWriter, r *http.Request) {
	h.configMu.Lock()
	defer h.configMu.Unlock()
	gateway.lifecycleMu.Lock()
	defer gateway.lifecycleMu.Unlock()
	if h.gatewayClosed || r.Context().Err() != nil {
		http.Error(w, "Launcher is closing", http.StatusServiceUnavailable)
		return
	}

	pidData, err := h.readGatewayPID(r.Context())
	if err != nil {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}

	gateway.mu.Lock()
	defer gateway.mu.Unlock()

	if gateway.owned && isCmdProcessAliveLocked(gateway.cmd) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "ok",
			"pid":    gateway.cmd.Process.Pid,
		})
		return
	}

	ready, reason, err := h.gatewayStartReady()
	if err != nil {
		http.Error(
			w,
			fmt.Sprintf("Failed to validate gateway start conditions: %v", err),
			http.StatusInternalServerError,
		)
		return
	}
	if !ready {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]any{
			"status":  "precondition_failed",
			"message": reason,
		})
		return
	}

	pid, err := h.startGatewayLocked("starting", pidData)
	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to start gateway: %v", err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status": "ok",
		"pid":    pid,
	})
}

// gatewayToStopLocked selects the owned child or the process whose PID was
// verified through IPC. When opening an external process handle, check the
// endpoint again so a recycled PID cannot select a different process.
func (h *Handler) gatewayToStopLocked(ctx context.Context) (*exec.Cmd, bool, error) {
	if gateway.owned {
		return gateway.cmd, true, nil
	}

	pidData, err := h.readGatewayPID(ctx)
	if err != nil || pidData == nil {
		return nil, false, err
	}
	if err := attachToGatewayProcessLocked(pidData.PID, nil); err != nil {
		return nil, false, err
	}
	if !gatewayProcessIdentity(ctx, pidData.PID) {
		return nil, false, fmt.Errorf("refuse to signal unverified gateway process (PID %d)", pidData.PID)
	}

	current, err := h.readGatewayPID(ctx)
	if err != nil {
		return nil, false, err
	}
	if current == nil || current.PID != pidData.PID || current.Token == "" || current.Token != pidData.Token {
		return nil, false, errors.New("gateway IPC identity changed before stop")
	}
	if _, err := h.fetchGatewayReloadStatus(ctx, current.Token); err != nil {
		return nil, false, fmt.Errorf("gateway PID %d did not accept its published IPC credentials", current.PID)
	}
	return gateway.cmd, false, nil
}

// handleGatewayStop stops an owned or verified attached gateway process.
//
//	POST /api/gateway/stop
func (h *Handler) handleGatewayStop(w http.ResponseWriter, r *http.Request) {
	gateway.lifecycleMu.Lock()
	defer gateway.lifecycleMu.Unlock()
	if h.gatewayClosed {
		http.Error(w, "Launcher is closing", http.StatusServiceUnavailable)
		return
	}
	h.gatewayAutoStartSuppressed = true

	gateway.mu.Lock()
	cmd, owned, err := h.gatewayToStopLocked(r.Context())
	gateway.mu.Unlock()

	if err != nil {
		http.Error(w, fmt.Sprintf("Failed to stop gateway: %v", err), http.StatusConflict)
		return
	}
	if cmd == nil || cmd.Process == nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "not_running"})
		return
	}

	pid := cmd.Process.Pid
	if err := stopGatewayProcess(cmd, owned); err != nil {
		http.Error(w, fmt.Sprintf("Failed to stop gateway (PID %d): %v", pid, err), http.StatusInternalServerError)
		return
	}
	h.gatewayTransport.CloseIdleConnections()
	gateway.mu.Lock()
	if gateway.cmd == cmd {
		if !owned {
			_ = cmd.Process.Release()
		}
		gateway.cmd = nil
	}
	gateway.owned = false
	gateway.bootDefaultModel = ""
	gateway.bootConfigSignature = ""
	gateway.pidData = nil
	setGatewayRuntimeStatusLocked("stopped")
	gateway.mu.Unlock()

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"status": "ok",
		"pid":    pid,
	})
}

// RestartGateway waits for the current gateway to stop before starting a replacement.
// Returns the PID of the new gateway process or an error.
func (h *Handler) RestartGateway() (int, error) {
	h.configMu.Lock()
	defer h.configMu.Unlock()
	gateway.lifecycleMu.Lock()
	defer gateway.lifecycleMu.Unlock()
	if h.gatewayClosed {
		return 0, errors.New("launcher is closing")
	}

	ready, reason, err := h.gatewayStartReady()
	if err != nil {
		return 0, fmt.Errorf("failed to validate gateway start conditions: %w", err)
	}
	if !ready {
		return 0, &preconditionFailedError{reason: reason}
	}

	gateway.mu.Lock()
	previousCmd, previousOwned, err := h.gatewayToStopLocked(context.Background())
	if err != nil {
		gateway.mu.Unlock()
		return 0, err
	}
	setGatewayRuntimeStatusLocked("restarting")
	gateway.mu.Unlock()

	if err = stopGatewayProcess(previousCmd, previousOwned); err != nil {
		gateway.mu.Lock()
		if gateway.cmd == previousCmd {
			if isCmdProcessAliveLocked(previousCmd) {
				setGatewayRuntimeStatusLocked("running")
			} else {
				gateway.cmd = nil
				gateway.bootDefaultModel = ""
				setGatewayRuntimeStatusLocked("error")
			}
		}
		gateway.mu.Unlock()
		return 0, fmt.Errorf("failed to stop gateway: %w", err)
	}

	h.gatewayTransport.CloseIdleConnections()
	gateway.mu.Lock()
	if gateway.cmd != nil && gateway.cmd.Process != nil && !gateway.owned {
		_ = gateway.cmd.Process.Release()
	}
	gateway.cmd = nil
	gateway.owned = false
	gateway.bootDefaultModel = ""
	gateway.bootConfigSignature = ""
	gateway.pidData = nil
	pid, err := h.startGatewayLocked("restarting", nil)
	if err != nil {
		setGatewayRuntimeStatusLocked("error")
	}

	gateway.mu.Unlock()
	if err != nil {
		return 0, fmt.Errorf("failed to start gateway: %w", err)
	}

	return pid, nil
}

// preconditionFailedError is returned when gateway restart preconditions are not met
type preconditionFailedError struct {
	reason string
}

func (e *preconditionFailedError) Error() string {
	return e.reason
}

// IsBadRequest returns true if the error should result in a 400 Bad Request status
func (e *preconditionFailedError) IsBadRequest() bool {
	return true
}

// handleGatewayRestart stops the gateway (if running) and starts a new instance.
//
//	POST /api/gateway/restart
func (h *Handler) handleGatewayRestart(w http.ResponseWriter, r *http.Request) {
	pid, err := h.RestartGateway()
	if err != nil {
		// Check if it's a precondition failed error
		var precondErr *preconditionFailedError
		if errors.As(err, &precondErr) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			json.NewEncoder(w).Encode(map[string]any{
				"status":  "precondition_failed",
				"message": precondErr.reason,
			})
			return
		}
		http.Error(w, fmt.Sprintf("Failed to restart gateway: %v", err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status": "ok",
		"pid":    pid,
	})
}

// handleGatewayClearLogs clears the in-memory gateway log buffer.
//
//	POST /api/gateway/logs/clear
func (h *Handler) handleGatewayClearLogs(w http.ResponseWriter, r *http.Request) {
	gateway.logs.Clear()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status":     "cleared",
		"log_total":  0,
		"log_run_id": gateway.logs.RunID(),
	})
}

// handleGatewayStatus returns the gateway run status and health info.
//
//	GET /api/gateway/status
func (h *Handler) handleGatewayStatus(w http.ResponseWriter, r *http.Request) {
	data := h.gatewayStatusData(r.Context())
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(data)
}

func (h *Handler) gatewayStatusData(ctx context.Context) map[string]any {
	data := map[string]any{}
	var configDefaultModel string
	cfg, cfgErr := config.LoadConfig(h.configPath)
	if cfgErr == nil && cfg != nil {
		configDefaultModel = strings.TrimSpace(cfg.Agents.Defaults.GetModelName())
		if configDefaultModel != "" {
			data["config_default_model"] = configDefaultModel
		}
	}

	// A lifecycle operation may be replacing the process. Only attach while
	// its identity stays stable with respect to launcher lifecycle operations.
	var pidData *ppid.PidFileData
	var pidErr error
	lifecycleIdle := gateway.lifecycleMu.TryLock()
	if lifecycleIdle {
		pidData, pidErr = h.readGatewayPID(ctx)
	}
	gateway.mu.Lock()
	if pidData != nil && (!gateway.owned || (gateway.cmd != nil && gateway.cmd.Process != nil && gateway.cmd.Process.Pid == pidData.PID)) {
		gateway.pidData = pidData
		if pidData.Version != "" {
			data["gateway_version"] = pidData.Version
		}
		if !gateway.owned {
			_ = attachToGatewayProcessLocked(pidData.PID, cfg)
		}
		setGatewayRuntimeStatusLocked("running")

		if gateway.bootDefaultModel != "" {
			data["boot_default_model"] = gateway.bootDefaultModel
		}
		data["gateway_status"] = "running"
		data["pid"] = pidData.PID
	} else if lifecycleIdle {
		status := gatewayStatusWithoutHealthLocked()
		data["gateway_status"] = status
		if status == "stopped" || status == "error" {
			gateway.pidData = nil
		}
	} else {
		data["gateway_status"] = gateway.runtimeStatus
	}
	bootConfigSignature := gateway.bootConfigSignature
	gateway.mu.Unlock()
	if lifecycleIdle {
		gateway.lifecycleMu.Unlock()
	}

	gatewayStatus, _ := data["gateway_status"].(string)
	currentConfigSignature := computeConfigSignature(cfg)
	data["gateway_restart_required"] = gatewayRestartRequiredBySignature(
		bootConfigSignature,
		currentConfigSignature,
		gatewayStatus,
	)

	if pidErr != nil {
		data["gateway_start_allowed"] = false
		data["gateway_start_reason"] = pidErr.Error()
		return data
	}
	ready, reason, readyErr := h.gatewayStartReady()
	if readyErr != nil {
		data["gateway_start_allowed"] = false
		data["gateway_start_reason"] = readyErr.Error()
	} else {
		data["gateway_start_allowed"] = ready
		if !ready {
			data["gateway_start_reason"] = reason
		}
	}

	return data
}

// handleGatewayLogs returns buffered gateway logs, optionally incrementally.
//
//	GET /api/gateway/logs
func (h *Handler) handleGatewayLogs(w http.ResponseWriter, r *http.Request) {
	data := gatewayLogsData(r)
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(data)
}

// gatewayLogsData reads log_offset and log_run_id query params from the request
// and returns incremental log lines.
func gatewayLogsData(r *http.Request) map[string]any {
	data := map[string]any{}
	clientOffset := 0
	clientRunID := -1

	if v := r.URL.Query().Get("log_offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			clientOffset = n
		}
	}

	if v := r.URL.Query().Get("log_run_id"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			clientRunID = n
		}
	}

	runID := gateway.logs.RunID()

	if runID == 0 {
		data["logs"] = []string{}
		data["log_total"] = 0
		data["log_run_id"] = 0
		return data
	}

	// If runID changed, reset offset to get all logs from new run
	offset := clientOffset
	if clientRunID != runID {
		offset = 0
	}

	lines, total, runID := gateway.logs.LinesSince(offset)
	if lines == nil {
		lines = []string{}
	}

	data["logs"] = lines
	data["log_total"] = total
	data["log_run_id"] = runID
	return data
}

// scanPipe reads lines from r and appends them to buf. Returns when r reaches EOF.
func scanPipe(r io.Reader, buf *LogBuffer) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		buf.Append(scanner.Text())
	}
}
