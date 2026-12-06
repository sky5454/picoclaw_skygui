package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sky5454/picoclaw_skygui/webgui/backend/api"
)

func TestDesktopReleaseAPIURL(t *testing.T) {
	for _, source := range []string{"", desktopReleasePage + "/releases/latest", desktopReleaseAPI + "/latest"} {
		got, err := desktopReleaseAPIURL(source)
		if err != nil || got != desktopReleaseAPI+"/latest" {
			t.Fatalf("latest release %q: got %q, %v", source, got, err)
		}
	}
	for _, source := range []string{desktopReleasePage + "/releases/tag/v0.5.8", desktopReleaseAPI + "/tags/v0.5.8"} {
		got, err := desktopReleaseAPIURL(source)
		if err != nil || got != desktopReleaseAPI+"/tags/v0.5.8" {
			t.Fatalf("tagged release %q: got %q, %v", source, got, err)
		}
	}
	for _, source := range []string{
		"https://example.test/api.github.com/repos/sky5454/picoclaw_skygui/releases/latest",
		"https://api.github.com/repos/example/other/releases/latest",
		desktopReleaseAPI + "/latest?redirect=https://example.test",
		desktopReleaseAPI + "/tags/../latest",
		desktopReleasePage + "/releases/download/v0.5.8/" + windowsInstaller,
	} {
		if _, err := desktopReleaseAPIURL(source); err == nil {
			t.Errorf("accepted unexpected release URL %q", source)
		}
	}
}

func TestPrepareWindowsDesktopUpdate(t *testing.T) {
	digest := strings.Repeat("3a", 32)
	downloadURL := desktopReleasePage + "/releases/download/v0.5.8/" + windowsInstaller
	type asset map[string]string
	installer := func(url, digest string) asset {
		return asset{
			"name":                 windowsInstaller,
			"browser_download_url": url,
			"state":                "uploaded",
			"digest":               digest,
		}
	}
	engine := asset{"name": "picoclaw.exe"}
	archive := asset{"name": "PicoClaw-WebGUI-windows-amd64.zip"}
	tests := []struct {
		name          string
		assets        []asset
		pairedEngine  bool
		wantInstaller bool
		wantError     string
	}{
		{
			name:          "complete package preferred over legacy archive",
			assets:        []asset{engine, archive, installer(downloadURL, "sha256:"+digest)},
			pairedEngine:  true,
			wantInstaller: true,
		},
		{
			name:      "invalid installer URL prevents fallback",
			assets:    []asset{archive, installer("https://example.test/"+windowsInstaller, "sha256:"+digest)},
			wantError: "canonical GitHub release asset URL",
		},
		{
			name:      "missing digest prevents fallback",
			assets:    []asset{archive, installer(downloadURL, "")},
			wantError: "valid GitHub SHA-256 digest",
		},
		{
			name:      "invalid digest prevents fallback",
			assets:    []asset{archive, installer(downloadURL, "sha256:1234")},
			wantError: "valid GitHub SHA-256 digest",
		},
		{
			name:         "bundled engine forbids a desktop-only legacy update",
			assets:       []asset{archive},
			pairedEngine: true,
			wantError:    "requires a release with the full Windows installer",
		},
		{
			name:   "standalone desktop may still use a legacy archive",
			assets: []asset{archive},
		},
		{
			name:      "engine-only release is not a desktop update",
			assets:    []asset{engine},
			wantError: "does not include a Windows installer or legacy ZIP archive",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			bin := t.TempDir()
			if tt.pairedEngine {
				if err := os.WriteFile(filepath.Join(bin, "picoclaw.exe"), []byte("fixture"), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.Header.Get("Accept") != "application/vnd.github+json" {
					t.Errorf("unexpected release metadata request: %s %s", r.Method, r.URL)
				}
				_ = json.NewEncoder(w).Encode(map[string]any{"tag_name": "v0.5.8", "assets": tt.assets})
			}))
			defer server.Close()

			err := prepareWindowsDesktopUpdate(server.Client(), server.URL, filepath.Join(bin, "picoclaw-desktop.exe"))
			var installer *api.UpdateInstallerRequired
			switch {
			case tt.wantInstaller:
				if !errors.As(err, &installer) || installer.DownloadURL != downloadURL || installer.SHA256 != digest {
					t.Fatalf("unexpected installer handoff: %+v (%v)", installer, err)
				}
			case tt.wantError != "":
				if err == nil || !strings.Contains(err.Error(), tt.wantError) {
					t.Fatalf("got %v, want %q", err, tt.wantError)
				}
			case err != nil:
				t.Fatalf("legacy archive path is blocked: %v", err)
			}
		})
	}
}
