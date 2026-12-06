package middleware

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestLocalWorkbenchPolicy(t *testing.T) {
	const localOrigin = "http://127.0.0.1:18800"
	for _, tc := range []struct {
		name   string
		change func(*http.Request)
		proxy  []string
		want   bool
	}{
		{name: "direct", want: true},
		{name: "localhost", change: func(r *http.Request) {
			r.Host = "localhost:18800"
			r.Header.Set("Origin", "http://localhost:18800")
		}, want: true},
		{name: "IPv6 loopback", change: func(r *http.Request) {
			r.RemoteAddr = "[::1]:54123"
			r.Host = "[::1]:18800"
			r.Header.Set("Origin", "http://[::1]:18800")
			*r = *r.WithContext(context.WithValue(r.Context(), http.LocalAddrContextKey,
				&net.TCPAddr{IP: net.IPv6loopback, Port: 18800}))
		}, want: true},
		{name: "originless websocket", change: func(r *http.Request) {
			r.Header.Del("Origin")
			r.Header.Set("Sec-Fetch-Site", "same-origin")
		}},
		{name: "same-origin media", change: func(r *http.Request) {
			r.URL.Path = "/pico/media/example"
			r.Header.Del("Origin")
			r.Header.Set("Sec-Fetch-Site", "same-origin")
		}, want: true},
		{name: "ambiguous media", change: func(r *http.Request) {
			r.URL.Path = "/pico/media/example"
			r.Header.Del("Origin")
		}},
		{name: "unexpected POST", change: func(r *http.Request) { r.Method = http.MethodPost }},
		{name: "forwarded header", change: func(r *http.Request) { r.Header.Set("Forwarded", "") }},
		{name: "custom forwarding header", change: func(r *http.Request) { r.Header.Set("X-Forwarded-Port", "18800") }},
		{name: "trusted proxy without forwarding headers", proxy: []string{"127.0.0.1/32"}},
		{name: "different trusted proxy network", proxy: []string{"192.0.2.0/24"}, want: true},
		{name: "LAN peer", change: func(r *http.Request) { r.RemoteAddr = "192.0.2.1:18525" }},
		{name: "LAN destination", change: func(r *http.Request) {
			*r = *r.WithContext(context.WithValue(r.Context(), http.LocalAddrContextKey,
				&net.TCPAddr{IP: net.IPv4(192, 0, 2, 1), Port: 18800}))
		}},
		{name: "missing destination", change: func(r *http.Request) {
			*r = *r.WithContext(context.Background())
		}},
		{name: "different port", change: func(r *http.Request) {
			r.Host = "127.0.0.1:5173"
			r.Header.Set("Origin", "http://127.0.0.1:5173")
		}},
		{name: "rebinding host", change: func(r *http.Request) {
			r.Host = "tunnel.example:18800"
			r.Header.Set("Origin", "http://tunnel.example:18800")
		}},
		{name: "different origin", change: func(r *http.Request) { r.Header.Set("Origin", "http://localhost:18800") }},
		{name: "cross-site fetch", change: func(r *http.Request) { r.Header.Set("Sec-Fetch-Site", "cross-site") }},
		{name: "multiple origins", change: func(r *http.Request) { r.Header.Add("Origin", localOrigin) }},
		{name: "another route", change: func(r *http.Request) { r.URL.Path = "/_ipc/line" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			policy, err := LocalWorkbenchPolicy(tc.proxy)
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodGet, "/pico/ws", nil)
			req.Host = "127.0.0.1:18800"
			req.RemoteAddr = "127.0.0.1:54123"
			req.Header.Set("Origin", localOrigin)
			req = req.WithContext(context.WithValue(req.Context(), http.LocalAddrContextKey,
				&net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 18800}))
			if tc.change != nil {
				tc.change(req)
			}
			if got := policy(req); got != tc.want {
				t.Errorf("LocalWorkbenchPolicy() = %t, want %t", got, tc.want)
			}
		})
	}
}
