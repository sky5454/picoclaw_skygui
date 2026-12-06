package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/sipeed/picoclaw/pkg/memory"
	"github.com/sipeed/picoclaw/pkg/providers/protocoltypes"
)

func TestSessionPresentationPersistsAndRestoresHistory(t *testing.T) {
	configPath, cleanup := setupOAuthTestEnv(t)
	defer cleanup()
	store, err := memory.NewJSONLStore(sessionsTestDir(t, configPath))
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"older", "newer"} {
		for _, message := range []protocoltypes.Message{
			{Role: "user", Content: "Queue question"},
			{Role: "assistant", Content: "Queue answer"},
			{Role: "user", Content: "Pending follow-up"},
		} {
			if err := store.AddFullMessage(nil, legacyPicoSessionPrefix+id, message); err != nil {
				t.Fatal(err)
			}
		}
	}
	mux := http.NewServeMux()
	NewHandler(configPath).registerSessionRoutes(mux)
	request := func(method, path, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		if rec.Code != status {
			t.Fatalf("%s %s: %d, want %d: %s", method, path, rec.Code, status, rec.Body)
		}
		return rec
	}
	list := func(query string) []sessionListItem {
		t.Helper()
		rec := request(http.MethodGet, "/api/sessions"+query, "", http.StatusOK)
		var items []sessionListItem
		if err := json.Unmarshal(rec.Body.Bytes(), &items); err != nil {
			t.Fatal(err)
		}
		return items
	}
	const path = "/api/sessions/older"
	request(http.MethodPatch, path, `{"title":" Queue implementation "}`, http.StatusOK)
	request(http.MethodPatch, path, `{"pinned":true}`, http.StatusOK)
	request(http.MethodPatch, path, `{"title":"  "}`, http.StatusBadRequest)
	mux = http.NewServeMux()
	NewHandler(configPath).registerSessionRoutes(mux)
	items := list("?limit=1")
	if len(items) != 1 || items[0].ID != "older" || !items[0].Pinned || items[0].Title != "Queue implementation" {
		t.Fatalf("pinned first page = %+v", items)
	}
	request(http.MethodPatch, path, `{"archived":true}`, http.StatusOK)
	if items := list(""); len(items) != 1 || items[0].ID != "newer" {
		t.Fatalf("active list = %+v", items)
	}
	if items := list("?archived=true"); len(items) != 1 || !items[0].Archived || items[0].Title != "Queue implementation" {
		t.Fatalf("archive list = %+v", items)
	}
	request(http.MethodGet, path, "", http.StatusOK)
	request(http.MethodPatch, path, `{"archived":false}`, http.StatusOK)
	if items := list("?archived=true"); len(items) != 0 {
		t.Fatalf("restored chat remained in archive: %+v", items)
	}
	fork := request(http.MethodPost, path+"/fork", `{}`, http.StatusOK)
	var branch struct {
		ID    string `json:"id"`
		Index int    `json:"fork_index"`
	}
	if err := json.Unmarshal(fork.Body.Bytes(), &branch); err != nil || branch.ID == "" || branch.Index != 1 {
		t.Fatalf("fork = %+v, error %v", branch, err)
	}
	branchDetail := request(http.MethodGet, "/api/sessions/"+branch.ID, "", http.StatusOK)
	if !strings.Contains(branchDetail.Body.String(), "Queue answer") || strings.Contains(branchDetail.Body.String(), "Pending follow-up") {
		t.Fatalf("fork transcript = %s", branchDetail.Body)
	}
	request(http.MethodDelete, path, "", http.StatusNoContent)
	request(http.MethodPatch, path, `{"pinned":true}`, http.StatusNotFound)
}
