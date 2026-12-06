package main

import (
	"archive/zip"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

func main() {
	if len(os.Args) >= 2 && os.Args[1] == "-pack" {
		if err := packCommand(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}
	if err := installCommand(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		if len(os.Args) == 1 {
			showMessage(err.Error(), true)
		}
		os.Exit(1)
	}
}

func installCommand(args []string) error {
	flags := flag.NewFlagSet("PicoClaw Desktop", flag.ContinueOnError)
	directory := flags.String("dir", "", "installation directory (unattended)")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	interactive := len(args) == 0
	if flags.NArg() != 0 || (!interactive && *directory == "") {
		return errors.New("usage: PicoClaw-WebGUI-windows-amd64-setup.exe [-dir <installation directory>]")
	}
	self, err := os.Executable()
	if err != nil {
		return err
	}
	archive, err := zip.OpenReader(self)
	if err != nil {
		return fmt.Errorf("open the embedded ZIP: %w", err)
	}
	defer archive.Close()
	if interactive {
		*directory, err = pickFolder()
		if err != nil || *directory == "" {
			return err
		}
	}
	root, err := filepath.Abs(*directory)
	if err != nil {
		return err
	}
	if err := install(&archive.Reader, root); err != nil {
		return err
	}
	desktop := filepath.Join(root, "bin", "picoclaw-desktop.exe")
	if interactive {
		showMessage("PicoClaw Desktop is ready.\n\nOpen this file to start the desktop workbench:\n"+desktop, false)
	} else {
		fmt.Fprintln(os.Stdout, desktop)
	}
	return nil
}

func packCommand(args []string) error {
	flags := flag.NewFlagSet("pack", flag.ContinueOnError)
	stub := flags.String("stub", "", "path to the Windows x64 stub")
	binaries := flags.String("bin", "", "directory containing both PicoClaw executables")
	destination := flags.String("out", "", "output self-extracting ZIP filename")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 || *stub == "" || *binaries == "" || *destination == "" {
		return errors.New("usage: -pack -stub <stub.exe> -bin <directory> -out <archive.exe>")
	}
	return pack(*stub, *binaries, *destination)
}

func pack(stub, binaries, destination string) error {
	output, err := os.CreateTemp(filepath.Dir(destination), ".picoclaw-sfx-*")
	if err != nil {
		return err
	}
	defer os.Remove(output.Name())
	writeErr := writeArchive(output, stub, binaries)
	if err := errors.Join(writeErr, output.Close()); err != nil {
		return err
	}
	return os.Rename(output.Name(), destination)
}

func writeArchive(output io.Writer, stub, binaries string) error {
	file, err := os.Open(stub)
	if err != nil {
		return err
	}
	defer file.Close()
	if err := validateExecutable(file); err != nil {
		return fmt.Errorf("validate stub: %w", err)
	}
	offset, err := io.Copy(output, file)
	if err != nil {
		return err
	}
	archive := zip.NewWriter(output)
	archive.SetOffset(offset)
	for _, name := range executableNames {
		if err := writeExecutable(archive, binaries, name); err != nil {
			return fmt.Errorf("package %s: %w", name, err)
		}
	}
	return archive.Close()
}

func writeExecutable(archive *zip.Writer, binaries, name string) error {
	file, err := os.Open(filepath.Join(binaries, name))
	if err != nil {
		return err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() > maxExecutableSize {
		return errors.New("expected a regular executable within the size limit")
	}
	if err := validateExecutable(file); err != nil {
		return err
	}
	header := &zip.FileHeader{Name: "bin/" + name, Method: zip.Deflate}
	header.SetMode(0o755)
	entry, err := archive.CreateHeader(header)
	if err != nil {
		return err
	}
	_, err = io.Copy(entry, file)
	return err
}
