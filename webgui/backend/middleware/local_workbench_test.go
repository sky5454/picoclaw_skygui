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

func TestLocalModelWorkbenchAuthentication(t *testing.T) {
	const origin = "http://127.0.0.1:18800"
	const cookie = "test-session"
	policy, err := LocalWorkbenchPolicy(nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, route := range []struct {
		method, path string
	}{
		{http.MethodGet, "/api/local-model/status"},
		{http.MethodPost, "/api/local-model/start"},
	} {
		t.Run(route.path, func(t *testing.T) {
			for _, tc := range []struct {
				name       string
				change     func(*http.Request)
				wantStatus int
				wantLocal  bool
			}{
				{name: "direct local", wantStatus: http.StatusNoContent, wantLocal: true},
				{name: "remote", change: func(r *http.Request) {
					r.RemoteAddr = "192.0.2.1:18525"
				}, wantStatus: http.StatusNoContent},
				{name: "forwarded", change: func(r *http.Request) {
					r.Header.Set("X-Forwarded-For", "192.0.2.1")
				}, wantStatus: http.StatusNoContent},
				{name: "unauthenticated local", change: func(r *http.Request) {
					r.Header.Del("Cookie")
				}, wantStatus: http.StatusUnauthorized},
				{name: "originless same-origin fetch", change: func(r *http.Request) {
					r.Header.Del("Origin")
				}, wantStatus: http.StatusNoContent, wantLocal: route.method == http.MethodGet},
			} {
				t.Run(tc.name, func(t *testing.T) {
					handler := LauncherDashboardAuth(LauncherDashboardAuthConfig{
						ExpectedCookie: cookie, IsLocalWorkbench: policy,
					}, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
						if got := IsLocalWorkbench(r); got != tc.wantLocal {
							t.Errorf("IsLocalWorkbench() = %t, want %t", got, tc.wantLocal)
						}
						w.WriteHeader(http.StatusNoContent)
					}))
					req := httptest.NewRequest(route.method, route.path, nil)
					req.Host = "127.0.0.1:18800"
					req.RemoteAddr = "127.0.0.1:54123"
					req.Header.Set("Origin", origin)
					req.Header.Set("Sec-Fetch-Site", "same-origin")
					req.AddCookie(&http.Cookie{Name: LauncherDashboardCookieName, Value: cookie})
					req = req.WithContext(context.WithValue(req.Context(), http.LocalAddrContextKey,
						&net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 18800}))
					if tc.change != nil {
						tc.change(req)
					}
					resp := httptest.NewRecorder()
					handler.ServeHTTP(resp, req)
					if resp.Code != tc.wantStatus {
						t.Errorf("status = %d, want %d", resp.Code, tc.wantStatus)
					}
				})
			}
		})
	}
}
