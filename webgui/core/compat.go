// Package core retains the original Go embedding entry point for the WebGUI.
//
// Deprecated: use github.com/sky5454/picoclaw_skygui/webgui/backend.
package core

import "github.com/sky5454/picoclaw_skygui/webgui/backend"

// Options configures the backend service.
type Options = backend.Options

// Server is the running backend service.
type Server = backend.Server

// Start starts the backend service.
func Start(opts Options) (*Server, error) { return backend.Start(opts) }
