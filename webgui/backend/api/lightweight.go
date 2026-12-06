package api

import (
	"encoding/json"
	"net/http"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/desktopsettings"
)

func (h *Handler) handleGetLightweight(w http.ResponseWriter, _ *http.Request) {
	prefs, err := desktopsettings.LoadLightweight(h.configPath)
	if err != nil {
		http.Error(w, "Could not read desktop window settings", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(prefs)
}

func (h *Handler) handleSetLightweight(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		Enabled      *bool `json:"enabled"`
		DelayMinutes *int  `json:"delay_minutes"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&payload); err != nil ||
		payload.Enabled == nil || payload.DelayMinutes == nil {
		http.Error(w, "Expected enabled and delay_minutes", http.StatusBadRequest)
		return
	}
	prefs := desktopsettings.Lightweight{Enabled: *payload.Enabled, DelayMinutes: *payload.DelayMinutes}
	if err := prefs.Validate(); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	if err := desktopsettings.SaveLightweight(h.configPath, prefs); err != nil {
		http.Error(w, "Could not save desktop window settings", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(prefs)
}
