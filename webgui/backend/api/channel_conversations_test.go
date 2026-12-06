package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/memory"
	"github.com/sipeed/picoclaw/pkg/providers/protocoltypes"
	"github.com/sipeed/picoclaw/pkg/session"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
)

func TestChannelConversationsScopeAuthorizationAndLegacyHistory(t *testing.T) {
	cfg := config.DefaultConfig()
	home := t.TempDir()
	t.Setenv(config.EnvHome, home)
	cfg.Agents.Defaults.Workspace = filepath.Join(home, "main-workspace")
	cfg.Agents.List = []config.AgentConfig{{ID: "worker", Workspace: filepath.Join(home, "worker-workspace")}}
	cfg.Channels[config.ChannelWeixin] = &config.Channel{Type: config.ChannelWeixin, Enabled: true}
	cfg.Channels[config.ChannelFeishu] = &config.Channel{Type: config.ChannelFeishu}
	path := filepath.Join(home, "config.json")
	if err := config.SaveConfig(path, cfg); err != nil {
		t.Fatal(err)
	}
	main := filepath.Join(cfg.WorkspacePath(), "sessions")
	worker := filepath.Join(cfg.Agents.List[0].Workspace, "sessions")
	for _, dir := range []string{main, worker} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	weixinKey := writeScopedChannelFixture(t, main, "weixin", "main", "direct:fixture-weixin", []string{
		"agent:main:weixin:direct:fixture-weixin",
		"agent:main:pico:direct:pico:wrong-alias",
	},
		protocoltypes.Message{Role: "system", Content: "fixture-system-secret"},
		protocoltypes.Message{Role: "user", Content: "fixture-WeChat-message"},
		protocoltypes.Message{Role: "tool", Content: "fixture-tool-secret"},
		protocoltypes.Message{Role: "assistant", Content: "fixture-delivered-reply", ReasoningContent: "fixture-hidden-thought"},
		protocoltypes.Message{Role: "user", Media: []string{"file:///fixture-attachment-token"}},
	)
	feishuKey := writeScopedChannelFixture(t, worker, "feishu", "worker", "group:fixture-feishu", nil,
		protocoltypes.Message{Role: "user", Content: "fixture-Feishu-message"},
	)
	picoKey := writeScopedChannelFixture(t, main, "pico", "main", "direct:pico:fixture-browser", nil,
		protocoltypes.Message{Role: "user", Content: "fixture-browser-message"},
	)
	writeChannelFixture(t, main, "agent_main_weixin_direct_fixture-weixin.jsonl", `{"role":"user","content":"stale alias"}`)
	writeChannelFixture(t, main, "agent_main_weixin_direct_other.jsonl", `{"role":"user","content":"legacy jsonl"}`)
	writeChannelFixture(t, main, "very-old.json", `{"key":"agent:main:weixin:default:direct:old-user","messages":[{"role":"user","content":"legacy json"}]}`)
	h := NewHandler(path)
	mux := http.NewServeMux()
	h.registerChannelRoutes(mux)
	h.registerSessionRoutes(mux)
	auth := middleware.LauncherDashboardAuth(middleware.LauncherDashboardAuthConfig{ExpectedCookie: "fixture-cookie"}, mux)
	request := func(method, path string, authenticated bool) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, nil)
		if authenticated {
			req.AddCookie(&http.Cookie{Name: middleware.LauncherDashboardCookieName, Value: "fixture-cookie"})
		}
		auth.ServeHTTP(w, req)
		return w
	}
	wechatRoute := "/api/channels/weixin/conversations"
	feishuRoute := "/api/channels/feishu/conversations"
	if w := request("GET", wechatRoute, false); w.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated request got %d: %s", w.Code, w.Body.String())
	}
	wechat, enabled := decodeChannelConversations(t, request("GET", wechatRoute, true))
	if !enabled || len(wechat) != 3 {
		t.Fatalf("WeChat enabled=%v conversations=%+v", enabled, wechat)
	}
	var canonicalID string
	for _, item := range wechat {
		if item.Peer == "fixture-weixin" {
			canonicalID = item.ID
		}
	}
	if canonicalID == "" {
		t.Fatalf("missing channel conversation: %+v", wechat)
	}
	body := request("GET", wechatRoute+"/"+canonicalID, true)
	if body.Code != http.StatusOK || body.Header().Get("Cache-Control") != "no-store" ||
		!strings.Contains(body.Body.String(), "fixture-delivered-reply") || !strings.Contains(body.Body.String(), "has_attachment") {
		t.Fatalf("channel detail code %d body %s", body.Code, body.Body.String())
	}
	for _, private := range []string{"fixture-system-secret", "fixture-tool-secret", "fixture-hidden-thought", "fixture-attachment-token"} {
		if strings.Contains(body.Body.String(), private) {
			t.Fatalf("channel detail exposed %q", private)
		}
	}

	feishu, enabled := decodeChannelConversations(t, request("GET", feishuRoute, true))
	if enabled || len(feishu) != 1 || feishu[0].Peer != "fixture-feishu" || feishu[0].Agent != "worker" {
		t.Fatalf("Feishu enabled=%v conversations=%+v", enabled, feishu)
	}
	for _, route := range []string{feishuRoute + "/" + canonicalID, wechatRoute + "/" + feishu[0].ID, "/api/sessions/" + weixinKey, "/api/sessions/" + feishuKey, "/api/sessions/wrong-alias"} {
		if w := request("GET", route, true); w.Code != http.StatusNotFound {
			t.Fatalf("cross-scope request %s got %d: %s", route, w.Code, w.Body.String())
		}
	}
	if w := request("POST", wechatRoute+"/"+canonicalID, true); w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("unexpected channel send route: %d", w.Code)
	}
	if w := request("GET", "/api/channels/pico/conversations", true); w.Code != http.StatusNotFound {
		t.Fatalf("unexpected browser chat route: %d", w.Code)
	}
	if w := request("GET", "/api/sessions/fixture-browser", true); w.Code != http.StatusOK ||
		!strings.Contains(w.Body.String(), "fixture-browser-message") {
		t.Fatalf("native browser session %s got %d: %s", picoKey, w.Code, w.Body.String())
	}
}

func TestChannelConversationPaginationHonorsRetainedHistory(t *testing.T) {
	dir := t.TempDir()
	var fixture []protocoltypes.Message
	for i := 1; i <= 58; i++ {
		fixture = append(fixture, protocoltypes.Message{Role: "user", Content: fmt.Sprintf("fixture line %d", i)})
	}
	key := writeScopedChannelFixture(t, dir, "weixin", "main", "direct:fixture", nil, fixture...)
	entry := channelConversationFile{dir: dir, file: key + ".jsonl", skip: 3}
	messages, cursor, err := readChannelConversation(entry, 0)
	if err != nil || len(messages) != 50 || cursor != 9 || messages[0].Line != 9 || messages[49].Line != 58 {
		t.Fatalf("latest count=%d cursor=%d err=%v", len(messages), cursor, err)
	}
	messages, cursor, err = readChannelConversation(entry, cursor)
	if err != nil || len(messages) != 5 || cursor != 0 || messages[0].Line != 4 || messages[4].Line != 8 {
		t.Fatalf("older count=%d cursor=%d err=%v", len(messages), cursor, err)
	}
}

func decodeChannelConversations(t *testing.T, recorder *httptest.ResponseRecorder) ([]channelConversation, bool) {
	t.Helper()
	var result struct {
		Enabled       bool
		Conversations []channelConversation
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); recorder.Code != http.StatusOK || err != nil {
		t.Fatalf("list got %d: %s (decode error: %v)", recorder.Code, recorder.Body.String(), err)
	}
	return result.Conversations, result.Enabled
}

func writeScopedChannelFixture(t *testing.T, dir, channel, agent, chat string, aliases []string, messages ...protocoltypes.Message) string {
	t.Helper()
	scope := session.SessionScope{
		Version: session.ScopeVersionV1,
		AgentID: agent, Channel: channel, Account: "default",
		Dimensions: []string{"chat"}, Values: map[string]string{"chat": chat},
	}
	key := session.BuildSessionKey(scope)
	rawScope, err := json.Marshal(scope)
	if err != nil {
		t.Fatal(err)
	}
	meta, err := json.Marshal(memory.SessionMeta{Key: key, Scope: rawScope, Count: len(messages), Aliases: aliases})
	if err != nil {
		t.Fatal(err)
	}
	writeChannelFixture(t, dir, key+".meta.json", string(meta))
	var body strings.Builder
	encoder := json.NewEncoder(&body)
	for _, message := range messages {
		if err := encoder.Encode(message); err != nil {
			t.Fatal(err)
		}
	}
	writeChannelFixture(t, dir, key+".jsonl", body.String())
	return key
}

func writeChannelFixture(t *testing.T, dir, name, data string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0o600); err != nil {
		t.Fatal(err)
	}
}
