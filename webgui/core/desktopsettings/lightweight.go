// Package desktopsettings holds the desktop window's resource preferences.
package desktopsettings

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/sipeed/picoclaw/pkg/fileutil"
)

type Lightweight struct {
	Enabled      bool `json:"enabled"`
	DelayMinutes int  `json:"delay_minutes"`
}

func (s Lightweight) Validate() error {
	if s.DelayMinutes < 0 || s.DelayMinutes > 60 {
		return fmt.Errorf("delay_minutes must be between 0 and 60")
	}
	return nil
}

func lightweightPath(configPath string) string {
	return filepath.Join(filepath.Dir(configPath), "desktop", "lightweight.json")
}

func LoadLightweight(configPath string) (Lightweight, error) {
	prefs := Lightweight{Enabled: true, DelayMinutes: 1}
	data, err := os.ReadFile(lightweightPath(configPath))
	if errors.Is(err, os.ErrNotExist) {
		return prefs, nil
	}
	if err != nil {
		return Lightweight{}, err
	}
	if err := json.Unmarshal(data, &prefs); err != nil {
		return Lightweight{}, err
	}
	return prefs, prefs.Validate()
}

func SaveLightweight(configPath string, prefs Lightweight) error {
	if err := prefs.Validate(); err != nil {
		return err
	}
	data, err := json.Marshal(prefs)
	if err != nil {
		return err
	}
	return fileutil.WriteFileAtomic(lightweightPath(configPath), append(data, '\n'), 0o600)
}
