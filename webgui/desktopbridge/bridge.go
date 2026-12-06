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
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type Bridge struct {
	key             string
	origin          atomic.Pointer[url.URL]
	mu              sync.Mutex
	dialog          bool
	windowID        uint
	windowClosing   bool
	workbenchLeases map[string]workbenchLease
	activeTransfer  int
	transfers       map[string]transfer
}

type workbenchLease struct {
	busy     bool
	revision uint64
	expires  time.Time
}

func New() *Bridge {
	return &Bridge{
		key: randomID(), transfers: make(map[string]transfer), workbenchLeases: make(map[string]workbenchLease),
	}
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
	case "", "config", "models", "channels", "conversations", "credentials", "agent", "logs":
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
	Revision uint64 `json:"revision"`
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
	fileDialog := req.Action == "pickFiles" || req.Action == "pickDirectory" || req.Action == "saveFile"
	var result any
	var err error
	switch {
	case fileDialog:
		err = b.beginDialog(window.ID())
	case req.Action == "setWorkbenchBusy":
		result, err = b.setWorkbenchBusy(window.ID(), req.Page, req.Toggle, req.Revision)
	}
	go func() {
		if err == nil && req.Action != "setWorkbenchBusy" {
			if fileDialog {
				defer b.finishDialog()
			}
			result, err = b.perform(window, req)
		}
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

func (b *Bridge) setWorkbenchBusy(windowID uint, page string, busy bool, revision uint64) (bool, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if windowID != b.windowID || b.windowClosing || b.transfers == nil {
		return false, errors.New("the desktop window is closing")
	}
	now := time.Now()
	b.expireWorkbenchLeases(now)
	if current := b.workbenchLeases[page]; revision != 0 && revision <= current.revision {
		return current.busy, nil
	}
	// Wails can dispatch raw messages on different goroutines. Track the most
	// recent revision, including a clear. The lease tolerates Chromium's
	// hidden-page timer throttling and expires if the document stops renewing it.
	b.workbenchLeases[page] = workbenchLease{
		busy: busy, revision: revision, expires: now.Add(2 * time.Minute),
	}
	return busy, nil
}

func (b *Bridge) expireWorkbenchLeases(now time.Time) {
	for page, lease := range b.workbenchLeases {
		if !lease.expires.After(now) {
			delete(b.workbenchLeases, page)
		}
	}
}

func (b *Bridge) beginDialog(windowID uint) error {
	b.mu.Lock()
	defer b.mu.Unlock()
	if windowID != b.windowID || b.windowClosing || b.transfers == nil {
		return errors.New("the desktop window is closing")
	}
	if b.dialog {
		return errors.New("another file dialog is open")
	}
	b.dialog = true
	return nil
}

func (b *Bridge) finishDialog() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.dialog = false
}

var extensionPattern = regexp.MustCompile(`^\.[A-Za-z0-9]+$`)

// Wails v3.1 on Windows returns an unexported common-file-dialog sentinel on Escape.
func dialogCancelled(err error) bool {
	return err != nil && err.Error() == "cancelled by user"
}

func (b *Bridge) perform(window application.Window, req request) (any, error) {
	app := application.Get()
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
