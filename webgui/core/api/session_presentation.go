package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/sipeed/picoclaw/pkg/fileutil"
)

// Keep dashboard presentation separate from the session metadata owned by the gateway.
type sessionPresentation struct {
	Title    string `json:"title,omitempty"`
	Pinned   bool   `json:"pinned"`
	Archived bool   `json:"archived"`
}

var sessionPresentationMu sync.Mutex

func sessionPresentationPath(dir, id string) string {
	digest := sha256.Sum256([]byte(id))
	return filepath.Join(dir, hex.EncodeToString(digest[:])+".workbench.json")
}

func readSessionPresentation(dir, id string) (sessionPresentation, error) {
	var state sessionPresentation
	data, err := os.ReadFile(sessionPresentationPath(dir, id))
	if os.IsNotExist(err) {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return sessionPresentation{}, err
	}
	return state, nil
}

func (h *Handler) handleUpdateSessionPresentation(w http.ResponseWriter, r *http.Request) {
	var patch struct {
		Title    *string `json:"title"`
		Pinned   *bool   `json:"pinned"`
		Archived *bool   `json:"archived"`
	}
	body := http.MaxBytesReader(w, r.Body, 4096)
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&patch) != nil || (patch.Title == nil && patch.Pinned == nil && patch.Archived == nil) {
		http.Error(w, "invalid session update", http.StatusBadRequest)
		return
	}
	if patch.Title != nil {
		title := strings.TrimSpace(*patch.Title)
		if title == "" || utf8.RuneCountInString(title) > 120 || strings.ContainsAny(title, "\r\n\t") {
			http.Error(w, "invalid session title", http.StatusBadRequest)
			return
		}
		patch.Title = &title
	}
	dir, err := h.sessionsDir()
	if err != nil {
		http.Error(w, "failed to resolve sessions directory", http.StatusInternalServerError)
		return
	}
	sessionPresentationMu.Lock()
	defer sessionPresentationMu.Unlock()
	ref, err := h.findPicoJSONLSession(dir, r.PathValue("id"))
	if errors.Is(err, os.ErrNotExist) {
		http.Error(w, "session not found", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, "failed to resolve session", http.StatusInternalServerError)
		return
	}
	state, err := readSessionPresentation(dir, ref.ID)
	if err != nil {
		http.Error(w, "failed to read conversation settings", http.StatusInternalServerError)
		return
	}
	if patch.Title != nil {
		state.Title = *patch.Title
	}
	if patch.Pinned != nil {
		state.Pinned = *patch.Pinned
	}
	if patch.Archived != nil {
		state.Archived = *patch.Archived
	}
	data, err := json.Marshal(state)
	if err == nil {
		err = fileutil.WriteFileAtomic(sessionPresentationPath(dir, ref.ID), data, 0o600)
	}
	if err != nil {
		http.Error(w, "failed to save conversation settings", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(state)
}
