package main

import (
	"archive/zip"
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"github.com/sipeed/picoclaw/pkg/portable"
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
	for _, target := range []string{"desktop", "marker"} {
		t.Run(target, func(t *testing.T) {
			testRollbackAfterPublishFailure(t, target)
		})
	}
}

func testRollbackAfterPublishFailure(t *testing.T, target string) {
	t.Helper()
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
	if err := root.WriteFile(filepath.Join(stageDir, "new-picoclaw.exe"), []byte("new core"), 0o700); err != nil {
		t.Fatal(err)
	}
	if target == "marker" {
		if err := root.WriteFile(filepath.Join(stageDir, "new-picoclaw-desktop.exe"), []byte("new desktop"), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if retain, err := replaceExecutables(root, [2]bool{true, true}, true); retain || err == nil {
		t.Fatalf("replaceExecutables = %t, %v, want a restored installation and an error", retain, err)
	}
	for _, name := range executableNames {
		contents, err := root.ReadFile(filepath.Join("bin", name))
		if err != nil || string(contents) != "old-"+name {
			t.Fatalf("installed %s = %q, %v", name, contents, err)
		}
	}
}

func TestPreparePortableMarker(t *testing.T) {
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
		if err := root.WriteFile(filepath.Join(stageDir, "new-"+name), []byte(name), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if publish, err := preparePortableMarker(root); err != nil || !publish {
		t.Fatalf("new marker: publish = %t, error = %v", publish, err)
	}
	if _, err := root.Lstat(portable.MarkerName); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("marker existed before publishing the executables: %v", err)
	}
	if _, err := replaceExecutables(root, [2]bool{}, true); err != nil {
		t.Fatal(err)
	}
	if contents, err := root.ReadFile(portable.MarkerName); err != nil || string(contents) != portable.MarkerContents {
		t.Fatalf("published marker = %q, %v", contents, err)
	}
	if publish, err := preparePortableMarker(root); err != nil || publish {
		t.Fatalf("existing marker: publish = %t, error = %v", publish, err)
	}
	if err := root.WriteFile(portable.MarkerName, []byte("unrecognized marker"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := preparePortableMarker(root); err == nil {
		t.Fatal("preparePortableMarker accepted an unexpected marker")
	}
}
