// Package desktopbridge connects the authenticated workbench to Wails native APIs.
// Dialogs run over window IPC. Only the resulting user-selected bytes travel over HTTP.
package desktopbridge

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type Bridge struct {
	key       string
	origin    atomic.Pointer[url.URL]
	dialog    atomic.Bool
	mu        sync.Mutex
	transfers map[string]transfer
}

func New() *Bridge {
	return &Bridge{key: randomID(), transfers: make(map[string]transfer)}
}

func randomID() string {
	var id [32]byte
	rand.Read(id[:])
	return hex.EncodeToString(id[:])
}

// SetOrigin is called once, before the workbench window is opened.
func (b *Bridge) SetOrigin(origin string) {
	u, err := url.Parse(origin)
	if err == nil && u.Scheme == "http" && u.User == nil && (u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback()) {
		b.origin.Store(&url.URL{Scheme: u.Scheme, Host: u.Host})
	}
}

func (b *Bridge) isLocalOrigin(u *url.URL) bool {
	want := b.origin.Load()
	return want != nil && u.User == nil && u.Scheme == want.Scheme && u.Host == want.Host
}

// WindowURL hands the IPC credential to this webview without sending it to the HTTP server.
func (b *Bridge) WindowURL(launchURL string) string {
	u, err := url.Parse(launchURL)
	if err != nil || !b.isLocalOrigin(u) {
		return launchURL
	}
	u.Fragment = "pc-desktop=" + b.key
	return u.String()
}

func (b *Bridge) authenticated(key string) bool {
	return subtle.ConstantTimeCompare([]byte(key), []byte(b.key)) == 1
}

func (b *Bridge) workbenchPage(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || !b.isLocalOrigin(u) {
		return false
	}
	if u.RawPath != "" || strings.Contains(u.Path, "\\") {
		return false
	}
	// Never grant IPC to a document opened from the media proxy or an API response.
	switch strings.SplitN(strings.TrimPrefix(path.Clean("/"+u.Path), "/"), "/", 2)[0] {
	case "", "config", "models", "channels", "credentials", "agent", "logs":
		return true
	}
	return false
}

type request struct {
	ID       string `json:"id"`
	Page     string `json:"page"`
	Key      string `json:"key"`
	Action   string `json:"action"`
	Title    string `json:"title"`
	Accept   string `json:"accept"`
	Multiple bool   `json:"multiple"`
	Value    string `json:"value"`
	Toggle   bool   `json:"toggle"`
}

// Handle receives Wails RawMessageHandler events. Ordinary browser clients cannot invoke it.
func (b *Bridge) Handle(window application.Window, message string, source *application.OriginInfo) {
	const prefix = "picoclaw.desktop:"
	if window.Name() != "workbench" || source == nil || !b.workbenchPage(source.Origin) || !b.workbenchPage(source.TopOrigin) || !strings.HasPrefix(message, prefix) {
		return
	}
	var req request
	if json.Unmarshal([]byte(message[len(prefix):]), &req) != nil || !b.authenticated(req.Key) || len(req.ID) != 36 || len(req.Page) != 36 {
		return
	}
	go func() {
		result, err := b.perform(window, req)
		var problem string
		if err != nil {
			problem = err.Error()
		}
		// The origin guard also covers navigation while a native dialog is open.
		origin, _ := json.Marshal(b.origin.Load().String())
		reply, _ := json.Marshal([]any{req.Page, req.ID, result, problem})
		window.ExecJS("if(window===top && location.origin===" + string(origin) + "){window.__picoclawDesktopReply?.(..." + string(reply) + ")}")
	}()
}

var extensionPattern = regexp.MustCompile(`^\.[A-Za-z0-9]+$`)

// Wails v3.1 on Windows returns an unexported common-file-dialog sentinel on Escape.
func dialogCancelled(err error) bool {
	return err != nil && err.Error() == "cancelled by user"
}

func (b *Bridge) perform(window application.Window, req request) (any, error) {
	app := application.Get()
	switch req.Action {
	case "pickFiles", "pickDirectory", "saveFile":
		if !b.dialog.CompareAndSwap(false, true) {
			return nil, errors.New("another file dialog is open")
		}
		defer b.dialog.Store(false)
	}
	switch req.Action {
	case "pickFiles":
		dialog := app.Dialog.OpenFile().AttachToWindow(window).SetTitle(req.Title).CanChooseFiles(true)
		var patterns []string
		for ext := range strings.SplitSeq(req.Accept, ",") {
			if extensionPattern.MatchString(ext) {
				patterns = append(patterns, "*"+ext)
			}
		}
		if len(patterns) > 0 {
			dialog.AddFilter(req.Title, strings.Join(patterns, ";"))
		}
		var paths []string
		var err error
		if req.Multiple {
			paths, err = dialog.PromptForMultipleSelection()
		} else {
			var path string
			path, err = dialog.PromptForSingleSelection()
			if path != "" {
				paths = []string{path}
			}
		}
		if dialogCancelled(err) {
			return []selectedFile{}, nil
		}
		if err != nil {
			return nil, err
		}
		return b.selectedFiles(paths)
	case "pickDirectory":
		dir, err := app.Dialog.OpenFile().AttachToWindow(window).SetTitle(req.Title).CanChooseFiles(false).CanChooseDirectories(true).PromptForSingleSelection()
		if dialogCancelled(err) || dir == "" && err == nil {
			return nil, nil
		}
		return dir, err
	case "saveFile":
		name := filepath.Base(strings.ReplaceAll(req.Value, "\\", "/"))
		if !filepath.IsLocal(name) || name == "." {
			name = "download"
		}
		path, err := app.Dialog.SaveFile().AttachToWindow(window).SetFilename(name).PromptForSingleSelection()
		if dialogCancelled(err) {
			return nil, nil
		}
		if err != nil || path == "" {
			return nil, err
		}
		return b.allow(transfer{path: path, write: true}), nil
	case "copyText":
		return app.Clipboard.SetText(req.Value), nil
	case "openExternal":
		u, err := url.Parse(req.Value)
		if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			return nil, errors.New("unsupported link")
		}
		return nil, app.Browser.OpenURL(u.String())
	case "fullscreen":
		if req.Toggle {
			window.ToggleFullscreen()
		}
		return window.IsFullscreen(), nil
	default:
		return nil, errors.New("unknown desktop action")
	}
}
