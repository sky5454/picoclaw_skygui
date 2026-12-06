package api

import (
	"net/http"
	"net/url"
	"time"

	"github.com/sipeed/picoclaw/pkg/gatewayipc"
)

const gatewayTransportIPC = "ipc"

var gatewayProxyURL, _ = url.Parse(gatewayipc.BaseURL)

func (h *Handler) doGatewayRequest(req *http.Request, timeout time.Duration) (*http.Response, error) {
	client := http.Client{
		Transport: h.gatewayTransport,
		Timeout:   timeout,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return client.Do(req)
}
