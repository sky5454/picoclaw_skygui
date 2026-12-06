package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/sipeed/picoclaw/pkg/updater"
	"github.com/sky5454/picoclaw_skygui/webgui/backend/api"
)

const (
	desktopReleasePage = "https://github.com/sky5454/picoclaw_skygui"
	desktopReleaseAPI  = "https://api.github.com/repos/sky5454/picoclaw_skygui/releases"
	windowsInstaller   = "PicoClaw-WebGUI-windows-amd64-setup.exe"
)

var desktopReleaseTag = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)

var desktopReleaseClient = &http.Client{
	Timeout: 15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func updateDesktop(releaseURL, binary string) error {
	const desktopBinary = "picoclaw-desktop"
	switch binary {
	case "", desktopBinary, "picoclaw-launcher": // Older dashboard clients may still send the former name.
	default:
		return errors.New("the desktop updater only updates PicoClaw Desktop")
	}

	metadataURL, err := desktopReleaseAPIURL(releaseURL)
	if err != nil {
		return err
	}
	if runtime.GOOS == "windows" && runtime.GOARCH == "amd64" {
		executable, err := os.Executable()
		if err != nil {
			return fmt.Errorf("identify the desktop installation: %w", err)
		}
		if err := prepareWindowsDesktopUpdate(desktopReleaseClient, metadataURL, executable); err != nil {
			return err
		}
	}
	return updater.UpdateSelfFromRelease(metadataURL, "", "", desktopBinary)
}

func desktopReleaseAPIURL(releaseURL string) (string, error) {
	switch releaseURL {
	case "", desktopReleasePage, desktopReleasePage + "/", desktopReleasePage + "/releases",
		desktopReleasePage + "/releases/", desktopReleasePage + "/releases/latest", desktopReleaseAPI + "/latest":
		return desktopReleaseAPI + "/latest", nil
	}

	for _, prefix := range []string{desktopReleasePage + "/releases/tag/", desktopReleaseAPI + "/tags/"} {
		if tag, ok := strings.CutPrefix(releaseURL, prefix); ok && desktopReleaseTag.MatchString(tag) {
			return desktopReleaseAPI + "/tags/" + tag, nil
		}
	}
	return "", errors.New("choose a release from the official PicoClaw WebGUI repository")
}

// prepareWindowsDesktopUpdate returns nil only when the legacy archive updater
// may safely update a standalone desktop executable.
func prepareWindowsDesktopUpdate(client *http.Client, metadataURL, executable string) error {
	req, err := http.NewRequest(http.MethodGet, metadataURL, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("query the desktop release: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("query the desktop release: HTTP %d", resp.StatusCode)
	}

	var release struct {
		TagName string `json:"tag_name"`
		Draft   bool   `json:"draft"`
		Assets  []struct {
			Name   string `json:"name"`
			URL    string `json:"browser_download_url"`
			State  string `json:"state"`
			Digest string `json:"digest"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&release); err != nil {
		return fmt.Errorf("read desktop release metadata: %w", err)
	}
	if release.Draft || !desktopReleaseTag.MatchString(release.TagName) {
		return errors.New("invalid desktop release metadata")
	}
	if tag, taggedRelease := strings.CutPrefix(metadataURL, desktopReleaseAPI+"/tags/"); taggedRelease && tag != release.TagName {
		return errors.New("desktop release metadata does not match the requested tag")
	}

	var hasArchive bool
	for _, asset := range release.Assets {
		if asset.Name != windowsInstaller {
			hasArchive = hasArchive || strings.HasSuffix(strings.ToLower(asset.Name), ".zip")
			continue
		}
		downloadURL := desktopReleasePage + "/releases/download/" + release.TagName + "/" + windowsInstaller
		if asset.State != "uploaded" || asset.URL != downloadURL {
			return errors.New("the desktop installer lacks a canonical GitHub release asset URL")
		}
		digest, hasSHA256 := strings.CutPrefix(asset.Digest, "sha256:")
		checksum, err := hex.DecodeString(digest)
		if !hasSHA256 || err != nil || len(checksum) != sha256.Size {
			return errors.New("the desktop installer lacks a valid GitHub SHA-256 digest")
		}
		return &api.UpdateInstallerRequired{
			DownloadURL: downloadURL,
			SHA256:      hex.EncodeToString(checksum),
		}
	}

	enginePath := filepath.Join(filepath.Dir(executable), "picoclaw.exe")
	switch _, err := os.Lstat(enginePath); {
	case err == nil:
		return errors.New("this PicoClaw installation requires a release with the full Windows installer")
	case !errors.Is(err, os.ErrNotExist):
		return fmt.Errorf("check for the paired PicoClaw engine: %w", err)
	case !hasArchive:
		return errors.New("the release does not include a Windows installer or legacy ZIP archive")
	}
	return nil
}
