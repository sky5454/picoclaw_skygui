// Package frontend provides the bundled launcher UI to standalone and desktop hosts.
package frontend

import (
	"embed"
	"fmt"
	"io/fs"
)

//go:embed all:dist
var built embed.FS

// Bundle returns a frontend rooted at index.html.
func Bundle() (fs.FS, error) {
	files, err := fs.Sub(built, "dist")
	if err != nil {
		return nil, err
	}
	if _, err := fs.Stat(files, "index.html"); err != nil {
		return nil, fmt.Errorf("frontend missing: run pnpm run build in webgui/frontend before compiling the launcher: %w", err)
	}
	return files, nil
}
