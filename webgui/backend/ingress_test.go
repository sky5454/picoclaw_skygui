package backend

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/gatewayipc"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
)

const ingressTestTimeout = 5 * time.Second

func TestLINEIngressIsExactAndKeepsNetworkPolicy(t *testing.T) {
	const payload = " {\"events\":[]}\n"
	calls := make(chan struct{}, 4)
	i := testChannelIngress(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/_ipc/line" ||
			r.Header.Get(ingressChannelHeader) != "work-line" || r.Header.Get(ingressRemoteIPHeader) != "" ||
			r.Header.Get("X-Line-Signature") != "line-signature" || r.Header.Get("Cookie") != "" ||
			r.Header.Get(middleware.LocalWorkbenchHeader) != "" {
			t.Errorf("unexpected forwarded LINE request: %s %s %+v", r.Method, r.URL.Path, r.Header)
		}
		body, err := io.ReadAll(r.Body)
		if err != nil || string(body) != payload {
			t.Errorf("forwarded LINE body = %q, error %v", body, err)
		}
		calls <- struct{}{}
		w.WriteHeader(http.StatusNoContent)
	}))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	i.applyLine(ctx, map[string]string{"/callback/line": "work-line"})

	ipPolicy, err := middleware.IPAllowlist(middleware.IPAllowlistConfig{
		AllowedCIDRs: []string{"192.0.2.0/24"},
	}, http.HandlerFunc(i.serveLine))
	if err != nil {
		t.Fatal(err)
	}
	auth := middleware.LauncherDashboardAuth(middleware.LauncherDashboardAuthConfig{
		ExpectedCookie: "dashboard-session",
	}, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}))
	handler := i.dashboard(middleware.CSRF(auth), ipPolicy)
	for _, tc := range []struct {
		method, route, peer, signature, csrf string
		status                               int
	}{
		{"POST", "/callback/line", "192.0.2.3:12345", "line-signature", "", http.StatusNoContent},
		{"POST", "/callback/line", "198.51.100.4:12345", "line-signature", "", http.StatusForbidden},
		{"POST", "/callback/line", "192.0.2.3:12345", "", "", http.StatusForbidden},
		{"POST", "/callback/line/extra", "192.0.2.3:12345", "line-signature", "", http.StatusForbidden},
		{"POST", "/callback/%6cine", "192.0.2.3:12345", "line-signature", "", http.StatusForbidden},
		{"POST", "/api/config", "192.0.2.3:12345", "line-signature", "XMLHttpRequest", http.StatusUnauthorized},
		{"POST", "/api/config", "192.0.2.3:12345", "line-signature", "", http.StatusForbidden},
		{"GET", "/callback/line", "192.0.2.3:12345", "line-signature", "", http.StatusFound},
		{"POST", "/_ipc/line", "192.0.2.3:12345", "line-signature", "", http.StatusNotFound},
		{"GET", "/_ipc/maixcam", "192.0.2.3:12345", "", "", http.StatusNotFound},
		{"GET", "/.well-known/agent-card.json", "192.0.2.3:12345", "", "", http.StatusNotFound},
		{"POST", "/a2a", "192.0.2.3:12345", "", "", http.StatusNotFound},
	} {
		r := httptest.NewRequest(tc.method, tc.route, strings.NewReader(payload))
		r.RemoteAddr = tc.peer
		r.Header.Set("X-Line-Signature", tc.signature)
		r.Header.Set("X-Requested-With", tc.csrf)
		r.Header.Set(ingressChannelHeader, "forged-channel")
		r.Header.Set(ingressRemoteIPHeader, "198.51.100.7")
		r.Header.Set(middleware.LocalWorkbenchHeader, "1")
		r.Header.Set("X-Forwarded-For", "192.0.2.9")
		record := httptest.NewRecorder()
		handler.ServeHTTP(record, r)
		if record.Code != tc.status {
			t.Errorf("%s %s from %s returned %d, want %d", tc.method, tc.route, tc.peer, record.Code, tc.status)
		}
	}
	if count := len(calls); count != 1 {
		t.Fatalf("LINE IPC request count = %d, want 1", count)
	}
}

func TestIngressConfigReloadAndReservedPaths(t *testing.T) {
	for _, route := range []string{"/", "/api", "/api/config", "/pico/ws", "/_ipc/line", "/login",
		"/launcher-setup", "/oauth/callback", "//webhook/line", "/safe/../api", "/safe/%2e%2e/api", "/safe\\api"} {
		if validLineIngressPath(route) {
			t.Errorf("accepted invalid LINE route %q", route)
		}
	}
	for _, route := range []string{"/webhook/line", "/callback/line-test", "/notify.v2/line/"} {
		if !validLineIngressPath(route) {
			t.Errorf("rejected usable LINE route %q", route)
		}
	}

	home := t.TempDir()
	path := filepath.Join(home, "config.json")
	writeConfig := func(channels string) {
		t.Helper()
		value := fmt.Sprintf(
			"{\"version\":3,\"model_list\":[],\"agents\":{\"defaults\":{\"model_name\":\"unconfigured\"}},\"channel_list\":%s}",
			channels,
		)
		if err := os.WriteFile(path, []byte(value), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	writeConfig("{\"line\":{\"enabled\":false,\"type\":\"line\"}}")
	i := newChannelIngress(home, path)
	plan := i.readPlan()
	if len(plan.line) != 0 {
		t.Fatal("disabled LINE created a route")
	}
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	defer func() {
		stop()
		<-done
	}()
	stamp := readIngressConfigStamp(path)
	i.applyLine(ctx, plan.line)
	go func() {
		defer close(done)
		i.run(ctx, plan, stamp)
	}()
	writeConfig("{\"line-account\":{\"enabled\":true,\"type\":\"line\",\"settings\":{\"webhook_path\":\"/hook/line\"}}}")
	waitForIngress(t, func() bool { return i.line.Load().channels["/hook/line"] == "line-account" })
	writeConfig("{\"line-account\":{\"enabled\":true,\"type\":\"line\",\"settings\":{\"webhook_path\":\"/api/config\"}}}")
	waitForIngress(t, func() bool { return len(i.line.Load().callbacks) == 0 })
}

func TestA2AIngressAuthHeadersAndStreaming(t *testing.T) {
	if _, err := newA2AEndpoint("agent", &config.A2ASettings{Host: "0.0.0.0"}); err == nil {
		t.Fatal("non-loopback A2A bind accepted without tokens")
	}
	open, err := newA2AEndpoint("agent", &config.A2ASettings{})
	if err != nil || open.addr != "127.0.0.1:9900" {
		t.Fatalf("default A2A endpoint = %q, error %v", open.addr, err)
	}
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:9900/a2a", nil)
	req.RemoteAddr = "127.0.0.1:12345"
	if !open.authorizedA2A(req) {
		t.Fatal("native loopback A2A request rejected")
	}
	req.Header.Set("Origin", "http://external.example")
	if open.authorizedA2A(req) {
		t.Fatal("open localhost A2A accepted cross-origin POST")
	}
	req.Header.Del("Origin")
	req.Host = "external.example"
	if open.authorizedA2A(req) {
		t.Fatal("open localhost A2A accepted a non-loopback Host")
	}

	canceled := make(chan struct{})
	i := testChannelIngress(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get(ingressChannelHeader) != "agent" || r.Header.Get(ingressRemoteIPHeader) != "127.0.0.1" ||
			r.Header.Get("X-Forwarded-For") != "" || r.Header.Get(middleware.LocalWorkbenchHeader) != "" ||
			r.Host != "private-agent.example" {
			t.Errorf("unexpected A2A request: Host %q, headers %+v", r.Host, r.Header)
		}
		switch r.URL.Path {
		case "/.well-known/agent-card.json":
			w.WriteHeader(http.StatusNoContent)
		case "/a2a":
			if r.Header.Get("Authorization") != "Bearer local-test-token" {
				t.Errorf("IPC Authorization = %q", r.Header.Get("Authorization"))
			}
			w.Header().Set("Content-Type", "text/event-stream")
			io.WriteString(w, "data: first\n\n")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			close(canceled)
		default:
			t.Errorf("unexpected A2A route %s", r.URL.Path)
		}
	}))
	endpoint, err := newA2AEndpoint("agent", &config.A2ASettings{
		Host: "0.0.0.0", Tokens: config.SimpleSecureStrings("local-test-token"),
	})
	if err != nil {
		t.Fatal(err)
	}
	endpoint.addr = "127.0.0.1:0"
	external, err := i.bind(context.Background(), endpoint)
	if err != nil {
		t.Fatal(err)
	}
	defer external.close()
	externalURL := "http://" + external.listener.Addr().String()
	client := &http.Client{Timeout: ingressTestTimeout}

	for _, tc := range []struct {
		method, route, token string
		status               int
	}{
		{"POST", "/a2a", "", http.StatusUnauthorized},
		{"POST", "/a2a", "wrong", http.StatusUnauthorized},
		{"POST", "/a2a/extra", "local-test-token", http.StatusNotFound},
		{"GET", "/_ipc/line", "local-test-token", http.StatusNotFound},
		{"GET", "/.well-known/agent-card.json", "", http.StatusNoContent},
	} {
		req, err := http.NewRequest(tc.method, externalURL+tc.route, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Host = "private-agent.example"
		req.Header.Set(middleware.LocalWorkbenchHeader, "1")
		if tc.token != "" {
			req.Header.Set("Authorization", "Bearer "+tc.token)
		}
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != tc.status {
			t.Errorf("%s %s returned %d, want %d", tc.method, tc.route, resp.StatusCode, tc.status)
		}
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	req, err = http.NewRequestWithContext(ctx, http.MethodPost, externalURL+"/a2a", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "private-agent.example"
	req.Header.Set("Authorization", "Bearer local-test-token")
	req.Header.Set(ingressChannelHeader, "forged-channel")
	req.Header.Set(ingressRemoteIPHeader, "198.51.100.7")
	req.Header.Set("X-Forwarded-For", "198.51.100.7")
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	event, err := bufio.NewReader(resp.Body).ReadString('\n')
	if err != nil || event != "data: first\n" {
		t.Fatalf("first A2A event = %q, error %v", event, err)
	}
	cancel()
	select {
	case <-canceled:
	case <-time.After(ingressTestTimeout):
		t.Fatal("A2A IPC request did not observe downstream cancellation")
	}
}

func TestMaixCamRelayMovesBytesAndClosesOnDisable(t *testing.T) {
	deviceClosed := make(chan struct{})
	i := testChannelIngress(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/_ipc/maixcam" ||
			r.URL.Query().Get("channel") != "camera+main" || r.Header.Get("Upgrade") != maixcamUpgrade {
			t.Errorf("unexpected MaixCam request: %s %s %+v", r.Method, r.URL, r.Header)
			http.Error(w, "bad upgrade", http.StatusBadRequest)
			return
		}
		conn, buffered, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		defer close(deviceClosed)
		conn.SetDeadline(time.Now().Add(ingressTestTimeout))
		fmt.Fprintf(buffered, "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: %s\r\n\r\nhello", maixcamUpgrade)
		if err := buffered.Flush(); err != nil {
			t.Error(err)
			return
		}
		packet := make([]byte, 4)
		if _, err := io.ReadFull(buffered, packet); err != nil || string(packet) != "ping" {
			t.Errorf("MaixCam request bytes = %q, error %v", packet, err)
			return
		}
		if _, err := io.WriteString(conn, "pong"); err != nil {
			t.Error(err)
			return
		}
		_, _ = buffered.ReadByte()
	}))

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	active := make(map[string]*ingressBinding)
	endpoint := ingressEndpoint{protocol: config.ChannelMaixCam, channel: "camera+main", addr: "127.0.0.1:0"}
	i.reconcile(ctx, active, map[string]ingressEndpoint{endpoint.channel: endpoint})
	t.Cleanup(func() { i.reconcile(ctx, active, nil) })
	if active[endpoint.channel] == nil {
		t.Fatal("MaixCam endpoint did not bind")
	}

	addr := active[endpoint.channel].listener.Addr().String()
	conn, err := net.DialTimeout("tcp", addr, ingressTestTimeout)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(ingressTestTimeout))
	greeting := make([]byte, 5)
	if _, err := io.ReadFull(conn, greeting); err != nil || string(greeting) != "hello" {
		t.Fatalf("initial MaixCam bytes = %q, error %v", greeting, err)
	}
	if _, err := io.WriteString(conn, "ping"); err != nil {
		t.Fatal(err)
	}
	reply := make([]byte, 4)
	if _, err := io.ReadFull(conn, reply); err != nil || string(reply) != "pong" {
		t.Fatalf("MaixCam reply = %q, error %v", reply, err)
	}

	i.reconcile(ctx, active, nil)
	select {
	case <-deviceClosed:
	case <-time.After(ingressTestTimeout):
		t.Fatal("gateway connection survived MaixCam disable")
	}
	if _, err := conn.Read(reply); err == nil {
		t.Error("device connection survived MaixCam disable")
	}
	if stray, err := net.DialTimeout("tcp", addr, 250*time.Millisecond); err == nil {
		stray.Close()
		t.Error("new device reached a disabled MaixCam listener")
	}
}

func testChannelIngress(t *testing.T, handler http.Handler) *channelIngress {
	t.Helper()
	home := t.TempDir()
	ln, err := gatewayipc.Listen(home)
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: handler}
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = server.Serve(ln)
	}()
	ingress := newChannelIngress(home, filepath.Join(home, "config.json"))
	t.Cleanup(func() {
		ingress.transport.CloseIdleConnections()
		_ = server.Close()
		<-done
	})
	return ingress
}

func waitForIngress(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(ingressTestTimeout)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("ingress did not observe the config update")
}
