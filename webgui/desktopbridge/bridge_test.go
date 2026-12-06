package desktopbridge

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/middleware"
)

const (
	testOrigin     = "http://127.0.0.1:18800"
	testSession    = "dashboard-session"
	testTransfer   = "/api/desktop/transfers/"
	testSourceAddr = "127.0.0.1:56123"
)

func TestWindowURLKeepsNativeKeyOutOfHTTPRequest(t *testing.T) {
	requests := make(chan string, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests <- r.RequestURI
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	bridge := New()
	t.Cleanup(bridge.Close)
	bridge.SetOrigin(server.URL)
	const loginPath = "/launcher-auto-login?nonce=test-grant"
	windowURL := bridge.WindowURL(server.URL + loginPath)
	u, err := url.Parse(windowURL)
	if err != nil || u.Fragment != "pc-desktop="+bridge.key {
		t.Fatal("native key was not delivered as a fragment to the workbench")
	}
	response, err := server.Client().Get(windowURL)
	if err != nil {
		t.Fatal("could not fetch the launch URL")
	}
	response.Body.Close()
	if uri := <-requests; uri != loginPath {
		t.Fatal("server received an altered launch request URI")
	}
	const external = "http://192.0.2.1/"
	if bridge.WindowURL(external) != external {
		t.Fatal("native key was added outside the workbench origin")
	}
}

func TestNativeOriginAndWorkbenchPage(t *testing.T) {
	for _, origin := range []string{testOrigin, "http://[::1]:18800", "http://localhost:18800"} {
		bridge := New()
		bridge.SetOrigin(origin)
		for _, page := range []string{"/agent/skills", "/conversations/weixin", "/conversations/feishu"} {
			if !bridge.workbenchPage(origin + page) {
				t.Errorf("workbench page rejected at %s%s", origin, page)
			}
		}
		for _, page := range []string{"/api/config", "/api/media/sample", "/launcher-setup", "/%61pi/config"} {
			if bridge.workbenchPage(origin + page) {
				t.Errorf("IPC allowed at %s", page)
			}
		}
	}
	bridge := New()
	bridge.SetOrigin(testOrigin)
	if bridge.workbenchPage("http://127.0.0.1:18801/config") || bridge.workbenchPage("http://user@127.0.0.1:18800/config") {
		t.Error("IPC accepted a different destination or URL with credentials")
	}
	for _, origin := range []string{"https://localhost:18800", "http://192.0.2.1:18800", "http://user@127.0.0.1:18800"} {
		bridge := New()
		bridge.SetOrigin(origin)
		if bridge.workbenchPage(origin + "/config") {
			t.Errorf("unexpected accepted configured origin %s", origin)
		}
	}
}

func TestOneUseFileReadAndSave(t *testing.T) {
	bridge, handler := transferFixture(t)
	dir := t.TempDir()
	inputPath := filepath.Join(dir, "input.txt")
	const sample = "synthetic file content"
	if err := os.WriteFile(inputPath, []byte(sample), 0o600); err != nil {
		t.Fatal(err)
	}
	files, err := bridge.selectedFiles([]string{inputPath})
	if err != nil || len(files) != 1 || files[0].Name != "input.txt" || files[0].Size != int64(len(sample)) {
		t.Fatalf("incorrect selected-file metadata: %v", err)
	}
	readID := files[0].ID
	response := transferRequest(handler, http.MethodGet, readID, bridge.key, testOrigin, testSourceAddr, nil, true)
	if response.Code != http.StatusOK || response.Body.String() != sample || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("reading the selected file returned status %d or incorrect content", response.Code)
	}
	response = transferRequest(handler, http.MethodGet, readID, bridge.key, testOrigin, testSourceAddr, nil, true)
	if response.Code != http.StatusNotFound {
		t.Fatalf("repeated read returned status %d", response.Code)
	}

	outputPath := filepath.Join(dir, "output.txt")
	if err := os.WriteFile(outputPath, []byte("previous data"), 0o600); err != nil {
		t.Fatal(err)
	}
	writeID := bridge.allow(transfer{path: outputPath, write: true})
	response = transferRequest(handler, http.MethodPut, writeID, bridge.key, testOrigin, testSourceAddr, strings.NewReader(sample), true)
	if response.Code != http.StatusNoContent {
		t.Fatalf("saving the selected file returned status %d", response.Code)
	}
	response = transferRequest(handler, http.MethodPut, writeID, bridge.key, testOrigin, testSourceAddr, strings.NewReader("unexpected"), true)
	if response.Code != http.StatusNotFound {
		t.Fatalf("repeated save returned status %d", response.Code)
	}
	assertFileContent(t, outputPath, sample)
}

func TestTransferRequiresDashboardAuthenticationAndNativeAuthority(t *testing.T) {
	bridge, handler := transferFixture(t)
	path := filepath.Join(t.TempDir(), "outside-browser.txt")
	id := bridge.allow(transfer{path: path, write: true})
	tests := []struct {
		name          string
		key           string
		origin        string
		peer          string
		dashboardAuth bool
		status        int
	}{
		{"signed in without native key", "", testOrigin, testSourceAddr, true, http.StatusNotFound},
		{"signed in with wrong native key", "different", testOrigin, testSourceAddr, true, http.StatusNotFound},
		{"native key without sign in", bridge.key, testOrigin, testSourceAddr, false, http.StatusUnauthorized},
		{"cross origin", bridge.key, "https://example.invalid", testSourceAddr, true, http.StatusNotFound},
		{"remote client", bridge.key, testOrigin, "192.0.2.5:56123", true, http.StatusNotFound},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			response := transferRequest(handler, http.MethodPut, id, test.key, test.origin, test.peer, strings.NewReader("denied"), test.dashboardAuth)
			if response.Code != test.status {
				t.Fatalf("transfer returned status %d, want %d", response.Code, test.status)
			}
			if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("denied transfer affected destination: %v", err)
			}
		})
	}
	response := transferRequest(handler, http.MethodPut, id, bridge.key, testOrigin, testSourceAddr, strings.NewReader("approved"), true)
	if response.Code != http.StatusNoContent {
		t.Fatalf("denied requests consumed the pending selection: status %d", response.Code)
	}
	assertFileContent(t, path, "approved")
}

func TestInterruptedSavePreservesExistingDestination(t *testing.T) {
	bridge, handler := transferFixture(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "destination.txt")
	if err := os.WriteFile(path, []byte("prior content"), 0o600); err != nil {
		t.Fatal(err)
	}
	id := bridge.allow(transfer{path: path, write: true})
	interrupted := io.MultiReader(strings.NewReader("partial transfer"), iotest.ErrReader(io.ErrUnexpectedEOF))
	response := transferRequest(handler, http.MethodPut, id, bridge.key, testOrigin, testSourceAddr, interrupted, true)
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("interrupted save returned status %d", response.Code)
	}
	assertFileContent(t, path, "prior content")
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("interrupted save left staging files: %v", err)
	}
}

func TestLightweightCloseWaitsForNativeFileActivity(t *testing.T) {
	bridge, handler := transferFixture(t)
	bridge.WindowOpening(1)
	if err := bridge.beginDialog(1); err != nil {
		t.Fatal(err)
	}
	if bridge.TryCloseWindow() {
		t.Fatal("approved closing with a file dialog open")
	}
	path := filepath.Join(t.TempDir(), "selected.txt")
	id := bridge.allow(transfer{path: path, write: true})
	bridge.finishDialog()
	if bridge.TryCloseWindow() {
		t.Fatal("approved closing before the selected transfer started")
	}

	reader, writer := io.Pipe()
	t.Cleanup(func() { _ = writer.Close() })
	done := make(chan int, 1)
	go func() {
		done <- transferRequest(handler, http.MethodPut, id, bridge.key, testOrigin, testSourceAddr, reader, true).Code
	}()
	writeDone := make(chan error, 1)
	go func() {
		_, err := writer.Write([]byte("first chunk"))
		writeDone <- err
	}()
	select {
	case err := <-writeDone:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("file transfer did not start")
	}
	if bridge.TryCloseWindow() {
		t.Fatal("approved closing while the transfer was still reading")
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	select {
	case status := <-done:
		if status != http.StatusNoContent {
			t.Fatalf("transfer returned status %d", status)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("file transfer did not finish")
	}
	if !bridge.TryCloseWindow() {
		t.Fatal("file activity prevented closing after it finished")
	}
	if err := bridge.beginDialog(1); err == nil {
		t.Fatal("started a new dialog while the window was closing")
	}
	bridge.WindowOpening(2)
	if err := bridge.beginDialog(1); err == nil {
		t.Fatal("started a new dialog from a destroyed window")
	}
	if err := bridge.beginDialog(2); err != nil {
		t.Fatal(err)
	}
	bridge.finishDialog()
	assertFileContent(t, path, "first chunk")
}

func TestLightweightCloseTracksOnlyTheCurrentWorkbenchLease(t *testing.T) {
	bridge, _ := transferFixture(t)
	bridge.WindowOpening(1)
	if busy, err := bridge.setWorkbenchBusy(1, "some-document", true, 2); !busy || err != nil {
		t.Fatalf("set workbench busy: %v, %v", busy, err)
	}
	if bridge.TryCloseWindow() {
		t.Fatal("approved closing with undelivered workbench content")
	}
	if _, err := bridge.setWorkbenchBusy(1, "stale-document", false, 1); err != nil {
		t.Fatal(err)
	}
	if bridge.TryCloseWindow() {
		t.Fatal("cleared an active lease from a different document")
	}
	if _, err := bridge.setWorkbenchBusy(1, "some-document", false, 1); err != nil {
		t.Fatal(err)
	}
	if bridge.TryCloseWindow() {
		t.Fatal("cleared an active lease using an outdated revision")
	}
	if _, err := bridge.setWorkbenchBusy(1, "some-document", false, 3); err != nil {
		t.Fatal(err)
	}
	if _, err := bridge.setWorkbenchBusy(1, "some-document", true, 2); err != nil {
		t.Fatal(err)
	}
	if !bridge.TryCloseWindow() {
		t.Fatal("cleared lease prevented closing")
	}
	bridge.WindowOpening(2)
	if _, err := bridge.setWorkbenchBusy(1, "some-document", true, 1); err == nil {
		t.Fatal("accepted a lease from a destroyed window")
	}
	if _, err := bridge.setWorkbenchBusy(2, "crashed-document", true, 1); err != nil {
		t.Fatal(err)
	}
	bridge.workbenchLeases["crashed-document"] = workbenchLease{busy: true, revision: 1, expires: time.Now().Add(-time.Second)}
	if !bridge.TryCloseWindow() {
		t.Fatal("expired lease prevented closing")
	}
}

func transferFixture(t *testing.T) (*Bridge, http.Handler) {
	t.Helper()
	bridge := New()
	t.Cleanup(bridge.Close)
	bridge.SetOrigin(testOrigin)
	mux := http.NewServeMux()
	mux.Handle(testTransfer+"{id}", bridge)
	auth := middleware.LauncherDashboardAuth(middleware.LauncherDashboardAuthConfig{ExpectedCookie: testSession}, mux)
	return bridge, middleware.CSRF(auth)
}

func transferRequest(handler http.Handler, method, id, key, origin, peer string, body io.Reader, dashboardAuth bool) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, testOrigin+testTransfer+id, body)
	request.RemoteAddr = peer
	request.Header.Set("X-Requested-With", "PicoClaw")
	request.Header.Set("Origin", origin)
	if key != "" {
		request.Header.Set("X-PicoClaw-Desktop", key)
	}
	if dashboardAuth {
		request.AddCookie(&http.Cookie{Name: middleware.LauncherDashboardCookieName, Value: testSession})
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func assertFileContent(t *testing.T, path, want string) {
	t.Helper()
	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(content) != want {
		t.Errorf("%s contains %q, want %q", filepath.Base(path), content, want)
	}
}
