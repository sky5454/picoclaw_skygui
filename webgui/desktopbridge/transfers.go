package desktopbridge

import (
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"
)

type transfer struct {
	path    string
	info    os.FileInfo
	write   bool
	expires time.Time
}

type selectedFile struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Size int64  `json:"size"`
	Type string `json:"type"`
}

func (b *Bridge) selectedFiles(paths []string) ([]selectedFile, error) {
	files := make([]selectedFile, 0, len(paths))
	for _, path := range paths {
		if path == "" {
			continue // Some platforms report an empty path when the dialog is dismissed.
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			return nil, errors.New("cannot read selected file: " + filepath.Base(path))
		}
		files = append(files, selectedFile{
			ID: b.allow(transfer{path: path, info: info}), Name: info.Name(),
			Size: info.Size(), Type: mime.TypeByExtension(filepath.Ext(path)),
		})
	}
	return files, nil
}

func (b *Bridge) allow(t transfer) string {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.transfers == nil {
		return ""
	}
	now := time.Now()
	b.expireTransfers(now)
	id := randomID()
	t.expires = now.Add(5 * time.Minute)
	b.transfers[id] = t
	return id
}

func (b *Bridge) expireTransfers(now time.Time) {
	for id, pending := range b.transfers {
		if !pending.expires.After(now) {
			delete(b.transfers, id)
		}
	}
}

func (b *Bridge) take(id string, write bool) (transfer, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	t, ok := b.transfers[id]
	if !ok || t.write != write {
		return transfer{}, false
	}
	delete(b.transfers, id)
	if !time.Now().Before(t.expires) {
		return transfer{}, false
	}
	b.activeTransfer++
	return t, true
}

func (b *Bridge) finishTransfer() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.activeTransfer--
}

// TryCloseWindow defers a lightweight close while a draft or native file
// operation is active. It also stops new dialogs during the asynchronous close.
func (b *Bridge) TryCloseWindow() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := time.Now()
	b.expireTransfers(now)
	b.expireWorkbenchLeases(now)
	if b.dialog || b.activeTransfer != 0 || len(b.transfers) != 0 {
		return false
	}
	for _, lease := range b.workbenchLeases {
		if lease.busy {
			return false
		}
	}
	b.windowClosing = true
	return true
}

// WindowOpening re-enables native dialogs for a recreated window.
func (b *Bridge) WindowOpening(windowID uint) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.windowID = windowID
	b.windowClosing = false
	clear(b.workbenchLeases)
}

func (b *Bridge) Close() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.transfers = nil
}

func (b *Bridge) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	peer, _, err := net.SplitHostPort(r.RemoteAddr)
	origin := b.origin.Load()
	if err != nil || !net.ParseIP(peer).IsLoopback() || origin == nil || r.Host != origin.Host ||
		(r.Header.Get("Origin") != "" && r.Header.Get("Origin") != origin.String()) || !b.authenticated(r.Header.Get("X-PicoClaw-Desktop")) {
		http.NotFound(w, r)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPut {
		w.Header().Set("Allow", "GET, PUT")
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	t, ok := b.take(r.PathValue("id"), r.Method == http.MethodPut)
	if !ok {
		http.NotFound(w, r)
		return
	}
	defer b.finishTransfer()
	w.Header().Set("Cache-Control", "no-store")
	if t.write {
		if err := writeSelection(t.path, r.Body); err != nil {
			http.Error(w, "Could not save the selected file", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	file, err := os.Open(t.path)
	if err != nil {
		http.Error(w, "Could not open the selected file", http.StatusConflict)
		return
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil || !os.SameFile(t.info, info) || t.info.Size() != info.Size() || !t.info.ModTime().Equal(info.ModTime()) {
		http.Error(w, "Selected file changed; select it again", http.StatusConflict)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment")
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	_, _ = io.CopyN(w, file, info.Size())
}

// Stage in the destination directory so an interrupted transfer preserves the previous file.
func writeSelection(path string, input io.Reader) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".picoclaw-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, copyErr := io.Copy(f, input)
	closeErr := f.Close()
	if err := errors.Join(copyErr, closeErr); err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
