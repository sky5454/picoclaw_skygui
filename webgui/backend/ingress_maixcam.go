package backend

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/logger"
)

const maixcamUpgrade = "picoclaw-maixcam"

func newMaixCamEndpoint(name string, settings *config.MaixCamSettings) ingressEndpoint {
	return ingressEndpoint{
		protocol: config.ChannelMaixCam, channel: name,
		addr: net.JoinHostPort(settings.Host, strconv.Itoa(settings.Port)),
	}
}

func (i *channelIngress) serveMaixCam(ctx context.Context, listener net.Listener, channel string) {
	ctx, cancel := context.WithCancel(ctx)
	var clients sync.WaitGroup
	defer clients.Wait()
	defer cancel()
	for {
		device, err := listener.Accept()
		if err != nil {
			if ctx.Err() == nil {
				logger.WarnC("web", fmt.Sprintf("MaixCam channel %q listener closed: %v", channel, err))
			}
			return
		}
		clients.Go(func() {
			i.relayMaixCam(ctx, device, channel)
		})
	}
}

func (i *channelIngress) relayMaixCam(ctx context.Context, device net.Conn, channel string) {
	defer device.Close()
	closeOnCancel := context.AfterFunc(ctx, func() { device.Close() })
	defer closeOnCancel()

	reqCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	query := url.Values{"channel": {channel}}.Encode()
	request, err := http.NewRequestWithContext(reqCtx, http.MethodGet, gatewayipc.BaseURL+"/_ipc/maixcam?"+query, nil)
	if err != nil {
		return
	}
	request.Header.Set("Connection", "Upgrade")
	request.Header.Set("Upgrade", maixcamUpgrade)
	timer := time.AfterFunc(5*time.Second, cancel)
	response, err := i.transport.RoundTrip(request)
	timer.Stop()
	if err != nil {
		return
	}
	defer response.Body.Close()
	gateway, ok := response.Body.(io.ReadWriteCloser)
	if response.StatusCode != http.StatusSwitchingProtocols || !ok ||
		!strings.EqualFold(response.Header.Get("Upgrade"), maixcamUpgrade) {
		return
	}

	// A Windows byte-mode pipe has no half-close. Terminate the relay when
	// either side disconnects and unblock the remaining copy before returning.
	finished := make(chan struct{})
	go func() {
		_, _ = io.Copy(gateway, device)
		_ = gateway.Close()
		_ = device.Close()
		close(finished)
	}()
	_, _ = io.Copy(device, gateway)
	_ = device.Close()
	_ = gateway.Close()
	<-finished
}
