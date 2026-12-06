package api

import (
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
		if url != "" || binary != "picoclaw-launcher" {
			t.Errorf("unexpected update arguments: %q %q", url, binary)
		}
		return nil
	})
	if code := request(); code != http.StatusOK || !called {
		t.Fatalf("host update: status %d, called %v", code, called)
	}
}
