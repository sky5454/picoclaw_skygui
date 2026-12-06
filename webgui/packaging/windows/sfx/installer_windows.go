package main

import (
	"archive/zip"
	"debug/pe"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"syscall"

	"github.com/sipeed/picoclaw/pkg/portable"
	"golang.org/x/sys/windows"
)

const (
	stageDir          = ".picoclaw-update"
	stagedMarker      = "portable-marker"
	maxExecutableSize = 256 << 20
)

// Publish the core first so the desktop always opens with its companion core.
var executableNames = [...]string{"picoclaw.exe", "picoclaw-desktop.exe"}

func readPayload(archive *zip.Reader) ([]*zip.File, error) {
	entries := make([]*zip.File, len(executableNames))
	for _, file := range archive.File {
		index := -1
		for i, name := range executableNames {
			if file.Name == "bin/"+name {
				index = i
				break
			}
		}
		if index == -1 || entries[index] != nil || !file.Mode().IsRegular() ||
			file.UncompressedSize64 == 0 || file.UncompressedSize64 > maxExecutableSize {
			return nil, fmt.Errorf("unexpected ZIP entry: %q", file.Name)
		}
		entries[index] = file
	}
	for i, file := range entries {
		if file == nil {
			return nil, fmt.Errorf("ZIP is missing bin/%s", executableNames[i])
		}
	}
	return entries, nil
}

func install(archive *zip.Reader, destination string) (err error) {
	entries, err := readPayload(archive)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(destination, 0o755); err != nil {
		return err
	}
	info, err := os.Lstat(destination)
	if err != nil {
		return err
	}
	if isReparsePoint(info) {
		return fmt.Errorf("select a regular installation folder: %s", destination)
	}
	root, err := os.OpenRoot(destination)
	if err != nil {
		return err
	}
	defer root.Close()

	lock, err := root.OpenFile(".picoclaw-install.lock", os.O_WRONLY|os.O_CREATE|os.O_EXCL|windows.O_FILE_FLAG_DELETE_ON_CLOSE, 0o600)
	if err != nil {
		return fmt.Errorf("could not lock the installation folder (it may already be in use): %w", err)
	}
	defer lock.Close()
	for _, name := range []string{"bin", "data", "cache", filepath.Join("cache", "tmp")} {
		if err := ensureDirectory(root, name); err != nil {
			return err
		}
	}
	if err := root.Mkdir(stageDir, 0o700); err != nil {
		return fmt.Errorf("could not create staging directory %s (check for files from an interrupted installation): %w", filepath.Join(destination, stageDir), err)
	}
	keepStage := false
	defer func() {
		if keepStage {
			return
		}
		for _, name := range executableNames {
			for _, prefix := range []string{"new-", "previous-"} {
				removeErr := root.Remove(filepath.Join(stageDir, prefix+name))
				if removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
					err = errors.Join(err, removeErr)
				}
			}
		}
		removeErr := root.Remove(filepath.Join(stageDir, stagedMarker))
		if removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			err = errors.Join(err, removeErr)
		}
		err = errors.Join(err, root.Remove(stageDir))
	}()
	publishMarker, err := preparePortableMarker(root)
	if err != nil {
		return fmt.Errorf("prepare portable installation marker: %w", err)
	}
	for i, entry := range entries {
		if err := extractExecutable(root, filepath.Join(stageDir, "new-"+executableNames[i]), entry); err != nil {
			return fmt.Errorf("extract %s: %w", entry.Name, err)
		}
	}

	var exists [len(executableNames)]bool
	for i, name := range executableNames {
		path := filepath.Join("bin", name)
		info, err := root.Lstat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() || isReparsePoint(info) {
			return fmt.Errorf("%s must be a regular executable file", path)
		}
		// Opening for write without truncation detects a running Windows image.
		file, err := root.OpenFile(path, os.O_WRONLY, 0)
		if err != nil {
			return fmt.Errorf("cannot replace %s. Quit PicoClaw from the tray, stop any running PicoClaw CLI or gateway, and check folder permissions: %w", path, err)
		}
		defer file.Close()
		exists[i] = true
	}

	keepStage, err = replaceExecutables(root, exists, publishMarker)
	if keepStage {
		err = fmt.Errorf("rollback incomplete; previous executables are saved in %s: %w", filepath.Join(destination, stageDir), err)
	}
	return err
}

func preparePortableMarker(root *os.Root) (publish bool, err error) {
	info, err := root.Lstat(portable.MarkerName)
	if errors.Is(err, os.ErrNotExist) {
		file, err := root.OpenFile(filepath.Join(stageDir, stagedMarker), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err != nil {
			return false, err
		}
		_, err = file.WriteString(portable.MarkerContents)
		if err == nil {
			err = file.Sync()
		}
		return err == nil, errors.Join(err, file.Close())
	}
	if err != nil {
		return false, err
	}
	if !info.Mode().IsRegular() || isReparsePoint(info) {
		return false, fmt.Errorf("%s must be a regular file", portable.MarkerName)
	}
	file, err := root.Open(portable.MarkerName)
	if err != nil {
		return false, err
	}
	contents, err := io.ReadAll(io.LimitReader(file, int64(len(portable.MarkerContents)+1)))
	if err := errors.Join(err, file.Close()); err != nil {
		return false, err
	}
	if string(contents) != portable.MarkerContents {
		return false, fmt.Errorf("unexpected contents in %s", portable.MarkerName)
	}
	return false, nil
}

func ensureDirectory(root *os.Root, name string) error {
	err := root.Mkdir(name, 0o755)
	if err == nil || !errors.Is(err, os.ErrExist) {
		return err
	}
	info, err := root.Lstat(name)
	if err != nil {
		return err
	}
	if !info.IsDir() || isReparsePoint(info) {
		return fmt.Errorf("%s must be a regular directory", name)
	}
	return nil
}

func isReparsePoint(info os.FileInfo) bool {
	data, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return ok && data.FileAttributes&windows.FILE_ATTRIBUTE_REPARSE_POINT != 0
}

func extractExecutable(root *os.Root, name string, entry *zip.File) error {
	reader, err := entry.Open()
	if err != nil {
		return err
	}
	defer reader.Close()
	output, err := root.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o700)
	if err != nil {
		return err
	}
	written, copyErr := io.Copy(output, io.LimitReader(reader, maxExecutableSize+1))
	if copyErr == nil && uint64(written) != entry.UncompressedSize64 {
		copyErr = errors.New("ZIP entry size mismatch")
	}
	if copyErr == nil {
		copyErr = validateExecutable(output)
	}
	if copyErr == nil {
		copyErr = output.Sync()
	}
	return errors.Join(copyErr, output.Close())
}

func validateExecutable(file io.ReaderAt) error {
	header, err := pe.NewFile(file)
	if err != nil {
		return fmt.Errorf("invalid Windows executable: %w", err)
	}
	if header.Machine != pe.IMAGE_FILE_MACHINE_AMD64 || header.Characteristics&pe.IMAGE_FILE_EXECUTABLE_IMAGE == 0 ||
		header.Characteristics&pe.IMAGE_FILE_DLL != 0 {
		return errors.New("expected a Windows x64 executable")
	}
	return nil
}

func replaceExecutables(root *os.Root, exists [len(executableNames)]bool, publishMarker bool) (keepStage bool, err error) {
	var backedUp, published [len(executableNames)]bool
	defer func() {
		if err == nil {
			return
		}
		var rollbackErr error
		for i := len(executableNames) - 1; i >= 0; i-- {
			if published[i] {
				name := executableNames[i]
				rollbackErr = errors.Join(rollbackErr, root.Rename(filepath.Join("bin", name), filepath.Join(stageDir, "new-"+name)))
			}
		}
		if rollbackErr == nil {
			for i, name := range executableNames {
				if backedUp[i] {
					rollbackErr = errors.Join(rollbackErr, root.Rename(filepath.Join(stageDir, "previous-"+name), filepath.Join("bin", name)))
				}
			}
		}
		keepStage = rollbackErr != nil
		err = errors.Join(err, rollbackErr)
	}()
	// Remove both previous paths before publishing either replacement.
	for i := len(executableNames) - 1; i >= 0; i-- {
		if exists[i] {
			name := executableNames[i]
			if err := root.Rename(filepath.Join("bin", name), filepath.Join(stageDir, "previous-"+name)); err != nil {
				return false, fmt.Errorf("save previous %s: %w", name, err)
			}
			backedUp[i] = true
		}
	}
	for i, name := range executableNames {
		if err := root.Rename(filepath.Join(stageDir, "new-"+name), filepath.Join("bin", name)); err != nil {
			return false, fmt.Errorf("install %s: %w", name, err)
		}
		published[i] = true
	}
	if publishMarker {
		if err := root.Rename(filepath.Join(stageDir, stagedMarker), portable.MarkerName); err != nil {
			return false, fmt.Errorf("install portable marker: %w", err)
		}
	}
	return false, nil
}
