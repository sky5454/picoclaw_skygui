package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSelfUpdateBelongsToHost(t *testing.T) {
	h := NewHandler("")
	request := func() int {
		w := httptest.NewRecorder()
		h.handleUpdate(w, httptest.NewRequest(http.MethodPost, "/api/update", strings.NewReader("{}")))
		return w.Code
	}
	if code := request(); code != http.StatusNotImplemented {
		t.Fatalf("embedded update returned %d", code)
	}
	called := false
	h.SetSelfUpdater(func(url, binary string) error {
		called = true
		if url != "" || binary != "" {
			t.Errorf("unexpected update arguments: %q %q", url, binary)
		}
		return nil
	})
	if code := request(); code != http.StatusOK || !called {
		t.Fatalf("host update: status %d, called %v", code, called)
	}
}

func TestSelfUpdateReturnsInstallerHandoff(t *testing.T) {
	h := NewHandler("")
	installer := &UpdateInstallerRequired{
		DownloadURL: "https://github.com/sky5454/picoclaw_skygui/releases/download/v0.5.8/PicoClaw-WebGUI-windows-amd64-setup.exe",
		SHA256:      strings.Repeat("3a", 32),
	}
	h.SetSelfUpdater(func(url, binary string) error {
		if url != "" || binary != "picoclaw-launcher" {
			t.Errorf("unexpected update arguments: %q %q", url, binary)
		}
		return installer
	})

	w := httptest.NewRecorder()
	h.handleUpdate(w, httptest.NewRequest(http.MethodPost, "/api/update", strings.NewReader(`{"binary":"picoclaw-launcher"}`)))
	if w.Code != http.StatusOK {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	var response updateResponse
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if response.Status != "installer_required" || response.UpdateInstallerRequired == nil ||
		*response.UpdateInstallerRequired != *installer || response.Message != installer.Error() {
		t.Fatalf("unexpected handoff response: %s", w.Body)
	}
}
