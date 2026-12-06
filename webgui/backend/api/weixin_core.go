//go:build !custom_channels || channel_weixin

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
)

const weixinCorePath = "/internal/weixin/qr"

var weixinCoreExecCommand = exec.CommandContext

type weixinCoreRequest struct {
	Action string          `json:"action"`
	State  json.RawMessage `json:"state,omitempty"`
}

type weixinCoreReply struct {
	Adapter   *weixinAdapter  `json:"adapter,omitempty"`
	Status    string          `json:"status"`
	QRContent string          `json:"qr_content,omitempty"`
	State     json.RawMessage `json:"state,omitempty"`
	AccountID string          `json:"account_id,omitempty"`
	Error     string          `json:"error,omitempty"`
	Restart   bool            `json:"-"`
}

type weixinAdapter struct {
	ID  string `json:"id"`
	ABI int    `json:"abi,omitempty"`
}

func (h *Handler) requestWeixinCore(ctx context.Context, input weixinCoreRequest) (weixinCoreReply, error) {
	payload, err := json.Marshal(input)
	if err != nil {
		return weixinCoreReply{}, errors.New("invalid WeChat QR continuation")
	}
	if gateway := h.gatewayPidForProxy(ctx); gateway != nil && gateway.Token != "" {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, gatewayipc.BaseURL+weixinCorePath, bytes.NewReader(payload))
		if err != nil {
			return weixinCoreReply{}, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-PicoClaw-Config-Path", h.configPath)
		setGatewayReloadAuth(req, gateway.Token)
		resp, err := h.doGatewayRequest(req, 15*time.Second)
		if err != nil {
			return weixinCoreReply{}, errors.New("could not reach the core's WeChat QR API")
		}
		defer resp.Body.Close()
		if resp.StatusCode == http.StatusOK {
			return decodeWeixinCoreReply(resp.Body)
		}
		if resp.StatusCode == http.StatusConflict {
			reply, err := h.requestWeixinCoreStdio(ctx, payload)
			reply.Restart = true
			return reply, err
		}
		if resp.StatusCode != http.StatusNotFound {
			return weixinCoreReply{}, errors.New("the core rejected the WeChat QR request")
		}
	}
	return h.requestWeixinCoreStdio(ctx, payload)
}

func (h *Handler) requestWeixinCoreStdio(ctx context.Context, payload []byte) (weixinCoreReply, error) {
	cmd := weixinCoreExecCommand(ctx, resolveGatewayBinaryForVersionInfo(), "auth", "weixin", "--json")
	applyLauncherProcAttrs(cmd)
	cmd.Env = append(os.Environ(), config.EnvHome+"="+h.gatewayHome, config.EnvConfig+"="+h.configPath)
	cmd.Stdin = bytes.NewReader(payload)
	output, err := cmd.Output()
	if err != nil {
		return weixinCoreReply{}, errors.New("could not run the core's WeChat QR command")
	}
	return decodeWeixinCoreReply(bytes.NewReader(output))
}

func decodeWeixinCoreReply(input io.Reader) (weixinCoreReply, error) {
	var reply weixinCoreReply
	if err := json.NewDecoder(io.LimitReader(input, 32<<10)).Decode(&reply); err != nil || reply.Status == "" {
		return weixinCoreReply{}, errors.New("invalid WeChat QR response from the core")
	}
	return reply, nil
}
