package api

import (
	"encoding/json"
	"errors"
	"net/http"
)

// SetSelfUpdater installs the host executable's release updater.
func (h *Handler) SetSelfUpdater(update func(url, binary string) error) { h.updateSelf = update }

// UpdateInstallerRequired tells the caller to apply the full package manually.
// The host has not changed the installation when it returns this result.
type UpdateInstallerRequired struct {
	DownloadURL string `json:"download_url"`
	SHA256      string `json:"sha256"`
}

func (*UpdateInstallerRequired) Error() string {
	return "Download the full installer and verify its SHA-256. Close PicoClaw, run the installer, and select the existing installation directory."
}

// registerUpdateRoutes registers the self-update endpoint.
func (h *Handler) registerUpdateRoutes(mux *http.ServeMux) {
	mux.HandleFunc("/api/update", h.handleUpdate)
}

type updateRequest struct {
	URL    string `json:"url,omitempty"`
	Binary string `json:"binary,omitempty"`
}

type updateResponse struct {
	Status  string `json:"status"`
	Message string `json:"message,omitempty"`
	*UpdateInstallerRequired
}

func (h *Handler) handleUpdate(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		_ = json.NewEncoder(w).Encode(updateResponse{Status: "error", Message: "method not allowed"})
		return
	}

	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	var req updateRequest
	if err := dec.Decode(&req); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(updateResponse{Status: "error", Message: "invalid request body"})
		return
	}

	if h.updateSelf == nil {
		w.WriteHeader(http.StatusNotImplemented)
		_ = json.NewEncoder(w).Encode(updateResponse{Status: "error", Message: "this host manages its own updates"})
		return
	}
	if err := h.updateSelf(req.URL, req.Binary); err != nil {
		var installer *UpdateInstallerRequired
		if errors.As(err, &installer) {
			_ = json.NewEncoder(w).Encode(updateResponse{
				Status:                  "installer_required",
				Message:                 installer.Error(),
				UpdateInstallerRequired: installer,
			})
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
		_ = json.NewEncoder(w).Encode(updateResponse{Status: "error", Message: err.Error()})
		return
	}

	_ = json.NewEncoder(w).Encode(updateResponse{Status: "ok", Message: "update applied; restart to use new version"})
}
