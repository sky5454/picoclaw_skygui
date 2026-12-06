// Package startupprefs stores the desktop login behavior shared by the launcher and settings API.
package startupprefs

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/sipeed/picoclaw/pkg/fileutil"
)

const DefaultSilent = true

type preferences struct {
	Silent bool `json:"silent"`
}

func preferencePath(home string) string {
	return filepath.Join(home, "desktop", "startup.json")
}

// LoadSilent returns the saved login behavior, defaulting to a silent start.
func LoadSilent(home string) (bool, error) {
	data, err := os.ReadFile(preferencePath(home))
	if errors.Is(err, os.ErrNotExist) {
		return DefaultSilent, nil
	}
	if err != nil {
		return DefaultSilent, err
	}
	prefs := preferences{Silent: DefaultSilent}
	if err := json.Unmarshal(data, &prefs); err != nil {
		return DefaultSilent, err
	}
	return prefs.Silent, nil
}

// SaveSilent updates the login behavior independently of OS registration.
func SaveSilent(home string, silent bool) error {
	data, err := json.Marshal(preferences{Silent: silent})
	if err != nil {
		return err
	}
	return fileutil.WriteFileAtomic(preferencePath(home), append(data, '\n'), 0o600)
}
