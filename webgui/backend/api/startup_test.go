package api

import (
	"encoding/json"
	"encoding/xml"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/startupprefs"
)

func TestResolveLaunchCommandUsesCurrentExecutableConfigAndHome(t *testing.T) {
	home := filepath.Join(t.TempDir(), "PicoClaw 本地数据")
	configPath := filepath.Join(t.TempDir(), "定制 config.json")
	t.Setenv(config.EnvHome, home)
	h := NewHandler(configPath)
	executable, args, err := h.resolveLaunchCommand()
	if err != nil {
		t.Fatal(err)
	}
	if !filepath.IsAbs(executable) {
		t.Fatalf("expected absolute executable path, got %q", executable)
	}
	want := []string{"-login", "-home", home, "--", configPath}
	if !slices.Equal(args, want) {
		t.Fatalf("args = %q, want %q", args, want)
	}
	h.SetDebug(true)
	_, args, err = h.resolveLaunchCommand()
	if err != nil {
		t.Fatal(err)
	}
	want = []string{"-login", "-home", home, "-d", "--", configPath}
	if !slices.Equal(args, want) {
		t.Fatalf("debug args = %q, want %q", args, want)
	}
}

func TestStartupPreferenceCanBeSavedWithoutRegistering(t *testing.T) {
	mux, stored := testAutoStartServer(t, "")
	checkStartStatus(t, mux, "GET", "", false, true, false)
	checkStartStatus(t, mux, "PUT", `{"silent":false}`, false, false, false)
	if *stored != "" {
		t.Fatalf("silent-only update wrote an OS entry: %q", *stored)
	}
	checkStartStatus(t, mux, "PUT", `{"enabled":true}`, true, false, false)
	if !strings.Contains(*stored, "-login") || !strings.Contains(*stored, "-home") {
		t.Fatalf("registered entry lacks startup arguments: %q", *stored)
	}
	checkStartStatus(t, mux, "PUT", `{"enabled":false}`, false, false, false)
	checkStartStatus(t, mux, "GET", "", false, false, false)
}

func TestStartupLegacyEntryUpdatesOnlyOnExplicitSave(t *testing.T) {
	legacy := `"I:\\old path\\picoclaw-launcher.exe" "-no-browser"`
	mux, stored := testAutoStartServer(t, legacy)
	checkStartStatus(t, mux, "GET", "", true, true, true)
	if *stored != legacy {
		t.Fatal("GET should leave the legacy entry intact")
	}
	checkStartStatus(t, mux, "PUT", `{"enabled":true,"silent":false}`, true, false, false)
	if *stored == legacy || strings.Contains(*stored, "-no-browser") {
		t.Fatalf("legacy entry was not replaced: %q", *stored)
	}
}

func TestStartupAuthAndInvalidPayloads(t *testing.T) {
	mux, stored := testAutoStartServer(t, "")
	auth := middleware.LauncherDashboardAuth(middleware.LauncherDashboardAuthConfig{
		ExpectedCookie: "test-value",
	}, mux)
	for _, method := range []string{"GET", "PUT"} {
		w := httptest.NewRecorder()
		auth.ServeHTTP(w, httptest.NewRequest(method, "/api/system/autostart", strings.NewReader(`{"enabled":true}`)))
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated %s got %d, want 401", method, w.Code)
		}
	}
	for _, body := range []string{`{}`, `{"silent":null}`, `{"silent":1}`, `{"unknown":true}`, `{"enabled":true} {}`} {
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("PUT", "/api/system/autostart", strings.NewReader(body)))
		if w.Code != http.StatusBadRequest {
			t.Fatalf("payload %s returned %d, want 400", body, w.Code)
		}
	}
	if *stored != "" {
		t.Fatalf("invalid requests modified the login entry: %q", *stored)
	}
}

func TestStartupRegistrationFailureRestoresPreference(t *testing.T) {
	home := t.TempDir()
	t.Setenv(config.EnvHome, home)
	h := NewHandler(filepath.Join(home, "config.json"))
	mux := http.NewServeMux()
	h.registerStartupRoutesWithEntry(mux, func() (loginEntry, error) {
		return loginEntry{
			read:   func() (string, error) { return "", nil },
			write:  func(string) error { return errors.New("permission denied") },
			format: buildLinuxDesktopEntry,
		}, nil
	})
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("PUT", "/api/system/autostart", strings.NewReader(`{"enabled":true,"silent":false}`)))
	if w.Code != http.StatusInternalServerError || !strings.Contains(w.Body.String(), "permission denied") {
		t.Fatalf("write failure status %d, body %s", w.Code, w.Body.String())
	}
	if got, err := startupprefs.LoadSilent(home); err != nil || !got {
		t.Fatalf("login preference after failure = %v, %v, want true and no error", got, err)
	}
}

func TestStartupUnsupportedPlatform(t *testing.T) {
	h := NewHandler(filepath.Join(t.TempDir(), "config.json"))
	mux := http.NewServeMux()
	h.registerStartupRoutesWithEntry(mux, func() (loginEntry, error) { return loginEntry{}, nil })
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/system/autostart", nil))
	var status autoStartResponse
	if err := json.NewDecoder(w.Body).Decode(&status); w.Code != http.StatusOK || err != nil || status.Supported {
		t.Fatalf("unsupported status = %+v, response %d, error %v", status, w.Code, err)
	}
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("PUT", "/api/system/autostart", strings.NewReader(`{"enabled":true}`)))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("unsupported PUT returned %d, want 400", w.Code)
	}
}

func testAutoStartServer(t *testing.T, initial string) (*http.ServeMux, *string) {
	t.Helper()
	home := t.TempDir()
	t.Setenv(config.EnvHome, home)
	h := NewHandler(filepath.Join(home, "config.json"))
	mux := http.NewServeMux()
	h.registerStartupRoutesWithEntry(mux, func() (loginEntry, error) {
		return loginEntry{
			read: func() (string, error) { return initial, nil },
			write: func(value string) error {
				initial = value
				return nil
			},
			format: buildLinuxDesktopEntry,
		}, nil
	})
	return mux, &initial
}

func checkStartStatus(t *testing.T, mux http.Handler, method, body string, enabled, silent, needsUpdate bool) {
	t.Helper()
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest(method, "/api/system/autostart", strings.NewReader(body)))
	if w.Code != http.StatusOK {
		t.Fatalf("%s %s returned %d, body %s", method, body, w.Code, w.Body.String())
	}
	var status autoStartResponse
	if err := json.NewDecoder(w.Body).Decode(&status); err != nil {
		t.Fatal(err)
	}
	if !status.Supported || status.Enabled != enabled || status.Silent != silent || status.NeedsUpdate != needsUpdate {
		t.Fatalf("%s %s status = %+v, want enabled=%v silent=%v needsUpdate=%v", method, body, status, enabled, silent, needsUpdate)
	}
}

func TestBuildDarwinPlistPreservesArguments(t *testing.T) {
	args := []string{"/tmp/PicoClaw & tests", "-login", "/tmp/本地 settings.json"}
	plist := buildDarwinPlist(args[0], args[1:])
	var entry struct {
		Arguments []string `xml:"dict>array>string"`
	}
	if err := xml.Unmarshal([]byte(plist), &entry); err != nil || !slices.Equal(entry.Arguments, args) {
		t.Fatalf("plist arguments = %q, error %v, want %q", entry.Arguments, err, args)
	}
	if !strings.Contains(plist, "<key>RunAtLoad</key>\n  <true/>") {
		t.Fatalf("plist missing RunAtLoad: %s", plist)
	}
}

func TestBuildLinuxDesktopEntryEscapesCommand(t *testing.T) {
	desktop := buildLinuxDesktopEntry("/opt/PicoClaw 工具/picoclaw-desktop", []string{"-login", "/tmp/a'b%20$z\\config.json"})
	want := `Exec="/opt/PicoClaw 工具/picoclaw-desktop" "-login" "/tmp/a'b%%20\\$z\\\\config.json"`
	if !strings.Contains(desktop, want+"\n") {
		t.Fatalf("desktop entry = %s, want %s", desktop, want)
	}
}
