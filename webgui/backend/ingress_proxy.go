package backend

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/sipeed/picoclaw/pkg/a2a"
	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sipeed/picoclaw/pkg/logger"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
)

// Private gateway channel routing headers. Set these after ReverseProxy strips
// hop-by-hop headers, and never forward client-supplied values for them.
const (
	ingressChannelHeader  = "X-Picoclaw-Channel"
	ingressRemoteIPHeader = "X-Picoclaw-Remote-IP"
)

var ingressIPCOrigin, _ = url.Parse(gatewayipc.BaseURL)

func (i *channelIngress) proxy(channel, destination string, a2aRequest bool) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Transport:     i.transport,
		FlushInterval: -1,
		Rewrite: func(proxy *httputil.ProxyRequest) {
			proxy.SetURL(ingressIPCOrigin)
			middleware.StripLocalWorkbenchHeader(proxy.Out)
			proxy.Out.URL.Path = destination
			proxy.Out.URL.RawPath = ""
			proxy.Out.Header.Del(ingressRemoteIPHeader)
			proxy.Out.Header.Del("Cookie")
			proxy.Out.Header.Del("Connection")
			proxy.Out.Header.Del("Upgrade")
			proxy.Out.Header.Set(ingressChannelHeader, channel)
			if a2aRequest {
				proxy.Out.Host = proxy.In.Host
				proxy.Out.Header.Set(ingressRemoteIPHeader, ingressPeerIP(proxy.In.RemoteAddr).String())
			} else {
				proxy.Out.Header.Del("Authorization")
			}
		},
		ErrorHandler: func(w http.ResponseWriter, _ *http.Request, _ error) {
			http.Error(w, "Gateway unavailable", http.StatusBadGateway)
		},
	}
}

func ingressPeerIP(remoteAddr string) netip.Addr {
	peer, err := netip.ParseAddrPort(remoteAddr)
	if err != nil {
		return netip.Addr{}
	}
	return peer.Addr().WithZone("").Unmap()
}

type ingressEndpoint struct {
	protocol string
	channel  string
	addr     string
	tokens   [][sha256.Size]byte
}

func (e ingressEndpoint) equal(other ingressEndpoint) bool {
	return e.channel == other.channel && e.protocol == other.protocol &&
		e.addr == other.addr && slices.Equal(e.tokens, other.tokens)
}

func newA2AEndpoint(name string, settings *config.A2ASettings) (ingressEndpoint, error) {
	host, port := settings.Host, settings.Port
	if host == "" {
		host = "127.0.0.1"
	}
	if port == 0 {
		port = 9900
	}
	if port < 1 || port > 65535 {
		return ingressEndpoint{}, fmt.Errorf("A2A channel %q uses an invalid port", name)
	}
	endpoint := ingressEndpoint{
		protocol: config.ChannelA2A, channel: name, addr: net.JoinHostPort(host, strconv.Itoa(port)),
	}
	for _, token := range settings.Tokens.Values() {
		if token != "" {
			endpoint.tokens = append(endpoint.tokens, sha256.Sum256([]byte(token)))
		}
	}
	if len(endpoint.tokens) == 0 && !ingressLoopbackHost(host) {
		return ingressEndpoint{}, fmt.Errorf("A2A channel %q requires bearer tokens for a non-loopback bind", name)
	}
	return endpoint, nil
}

func ingressLoopbackHost(host string) bool {
	addr, _ := netip.ParseAddr(host)
	return strings.EqualFold(host, "localhost") || addr.Unmap().IsLoopback()
}

func (e ingressEndpoint) authorizedA2A(r *http.Request) bool {
	if len(e.tokens) == 0 {
		// The open localhost mode also rejects DNS rebinding and cross-origin
		// browser POSTs. Native callers need only a loopback Host.
		host := r.Host
		if hostname, _, err := net.SplitHostPort(r.Host); err == nil {
			host = hostname
		}
		host = strings.TrimPrefix(strings.TrimSuffix(host, "]"), "[")
		origin := r.Header.Get("Origin")
		return ingressPeerIP(r.RemoteAddr).IsLoopback() && ingressLoopbackHost(host) &&
			(origin == "" || strings.EqualFold(origin, "http://"+r.Host))
	}
	auth := r.Header.Get("Authorization")
	if len(auth) < 8 || !strings.EqualFold(auth[:7], "bearer ") {
		return false
	}

	// Fail closed during config reloads. The engine independently authenticates
	// and authorizes every RPC against its own active channel configuration.
	sum := sha256.Sum256([]byte(strings.TrimSpace(auth[7:])))
	matched := 0
	for _, token := range e.tokens {
		matched |= subtle.ConstantTimeCompare(sum[:], token[:])
	}
	return matched == 1
}

func (i *channelIngress) a2aHandler(endpoint ingressEndpoint) http.Handler {
	card := i.proxy(endpoint.channel, a2a.WellKnownPath, true)
	rpc := i.proxy(endpoint.channel, a2a.RPCPath, true)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RawPath != "" || !ingressPeerIP(r.RemoteAddr).IsValid() {
			http.NotFound(w, r)
			return
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == a2a.WellKnownPath:
			card.ServeHTTP(w, r)
		case r.Method == http.MethodPost && r.URL.Path == a2a.RPCPath:
			if !endpoint.authorizedA2A(r) {
				w.Header().Set("WWW-Authenticate", "Bearer")
				http.Error(w, "Unauthorized", http.StatusUnauthorized)
				return
			}
			rpc.ServeHTTP(w, r)
		default:
			http.NotFound(w, r)
		}
	})
}

type ingressBinding struct {
	endpoint ingressEndpoint
	listener net.Listener
	server   *http.Server
	cancel   context.CancelFunc
	done     chan struct{}
}

func (b *ingressBinding) close() {
	b.cancel()
	b.listener.Close()
	if b.server != nil {
		b.server.Close()
	}
	<-b.done
}

func (i *channelIngress) bind(ctx context.Context, endpoint ingressEndpoint) (*ingressBinding, error) {
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", endpoint.addr)
	if err != nil {
		return nil, err
	}
	channelCtx, cancel := context.WithCancel(ctx)
	binding := &ingressBinding{
		endpoint: endpoint, listener: listener, cancel: cancel, done: make(chan struct{}),
	}
	switch endpoint.protocol {
	case config.ChannelA2A:
		if len(endpoint.tokens) == 0 && !listener.Addr().(*net.TCPAddr).IP.IsLoopback() {
			cancel()
			listener.Close()
			return nil, errors.New("A2A hostname resolved to a non-loopback address without tokens")
		}
		binding.server = &http.Server{
			Handler:           i.a2aHandler(endpoint),
			BaseContext:       func(net.Listener) context.Context { return channelCtx },
			ReadHeaderTimeout: 10 * time.Second,
			ReadTimeout:       30 * time.Second,
			MaxHeaderBytes:    16 << 10,
		}
		go func() {
			defer close(binding.done)
			if err := binding.server.Serve(listener); err != nil && channelCtx.Err() == nil {
				logger.WarnC("web", fmt.Sprintf("A2A channel %q listener closed: %v", endpoint.channel, err))
			}
		}()
	case config.ChannelMaixCam:
		go func() {
			defer close(binding.done)
			i.serveMaixCam(channelCtx, listener, endpoint.channel)
		}()
	default:
		cancel()
		listener.Close()
		return nil, fmt.Errorf("unknown gateway ingress protocol %q", endpoint.protocol)
	}
	logger.InfoC("web", fmt.Sprintf("%s channel %q listening on %s", endpoint.protocol, endpoint.channel, listener.Addr()))
	return binding, nil
}
