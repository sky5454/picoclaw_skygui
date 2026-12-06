package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/desktopsettings"
)

func TestLightweightSettingsSurviveReopen(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	request := func(method, input string) *httptest.ResponseRecorder {
		t.Helper()
		mux := http.NewServeMux()
		NewHandler(path).registerLauncherConfigRoutes(mux)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, "/api/system/lightweight", strings.NewReader(input)))
		return rec
	}
	check := func(enabled bool, minutes int) {
		t.Helper()
		rec := request(http.MethodGet, "")
		var got desktopsettings.Lightweight
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &got) != nil ||
			got.Enabled != enabled || got.DelayMinutes != minutes {
			t.Fatalf("unexpected settings: %d %s", rec.Code, rec.Body.String())
		}
	}
	check(true, 1)
	if rec := request(http.MethodPut, `{"enabled":false,"delay_minutes":0}`); rec.Code != http.StatusOK {
		t.Fatal(rec.Body.String())
	}
	for _, input := range []string{`{}`, `{"enabled":true,"delay_minutes":61}`, `{"enabled":true,"delay_minutes":-1}`} {
		if rec := request(http.MethodPut, input); rec.Code != http.StatusBadRequest {
			t.Errorf("invalid update got HTTP %d", rec.Code)
		}
	}
	check(false, 0)
}
