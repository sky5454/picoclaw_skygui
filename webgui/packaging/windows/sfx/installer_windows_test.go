package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func TestPayloadRequiresExactRegularExecutableEntries(t *testing.T) {
	const core = "bin/picoclaw.exe"
	const desktop = "bin/picoclaw-desktop.exe"
	for _, test := range []struct {
		name, extraName string
		mode            fs.FileMode
	}{
		{name: "pair"},
		{name: "duplicate", extraName: core},
		{name: "different casing", extraName: "BIN/picoclaw.exe"},
		{name: "path traversal", extraName: "../picoclaw.exe"},
		{name: "alternate stream", extraName: "bin/picoclaw.exe:stream"},
		{name: "symlink", mode: fs.ModeSymlink | 0o777},
	} {
		t.Run(test.name, func(t *testing.T) {
			var data bytes.Buffer
			writer := zip.NewWriter(&data)
			names := []string{core, desktop}
			if test.extraName != "" {
				names = append(names, test.extraName)
			}
			for _, name := range names {
				header := &zip.FileHeader{Name: name}
				header.SetMode(test.mode | 0o755)
				entry, err := writer.CreateHeader(header)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := entry.Write([]byte("EXE")); err != nil {
					t.Fatal(err)
				}
			}
			if err := writer.Close(); err != nil {
				t.Fatal(err)
			}
			reader, err := zip.NewReader(bytes.NewReader(data.Bytes()), int64(data.Len()))
			if err != nil && !errors.Is(err, zip.ErrInsecurePath) {
				t.Fatal(err)
			}
			if _, err := readPayload(reader); (err == nil) != (test.name == "pair") {
				t.Fatalf("readPayload error = %v", err)
			}
		})
	}
}

func TestReplaceExecutablesRollsBackBothAfterPublishFailure(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, dir := range []string{"bin", stageDir} {
		if err := root.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range executableNames {
		if err := root.WriteFile(filepath.Join("bin", name), []byte("old-"+name), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	// The staged desktop file is missing, so the replacement fails after publishing the core.
	if err := root.WriteFile(filepath.Join(stageDir, "new-picoclaw.exe"), []byte("new core"), 0o700); err != nil {
		t.Fatal(err)
	}
	if retain, err := replaceExecutables(root, [2]bool{true, true}); retain || err == nil {
		t.Fatalf("replaceExecutables = %t, %v, want a restored installation and an error", retain, err)
	}
	for _, name := range executableNames {
		contents, err := root.ReadFile(filepath.Join("bin", name))
		if err != nil || string(contents) != "old-"+name {
			t.Fatalf("installed %s = %q, %v", name, contents, err)
		}
	}
}
