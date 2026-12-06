package main

import (
	"errors"
	"fmt"
	"os"
	"runtime"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	createInstance = windows.NewLazySystemDLL("ole32.dll").NewProc("CoCreateInstance")
	createItem     = windows.NewLazySystemDLL("shell32.dll").NewProc("SHCreateItemFromParsingName")
	messageBox     = windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW")
	fileOpenDialog = windows.GUID{Data1: 0xdc1c5a9c, Data2: 0xe88a, Data3: 0x4dde, Data4: [8]byte{0xa5, 0xa1, 0x60, 0xf8, 0x2a, 0x20, 0xae, 0xf7}}
	fileDialogIID  = windows.GUID{Data1: 0x42f85136, Data2: 0xdb7e, Data3: 0x439c, Data4: [8]byte{0x85, 0xf1, 0xe4, 0x07, 0x5d, 0x13, 0x5f, 0xc8}}
	shellItemIID   = windows.GUID{Data1: 0x43826d1e, Data2: 0xe718, Data3: 0x42ee, Data4: [8]byte{0xbc, 0x55, 0xa1, 0xe2, 0x61, 0xc3, 0x7b, 0xfe}}
)

// IFileDialog and IShellItem COM ABI methods in the Windows SDK's vtable order.
type fileDialog struct {
	vtable *struct {
		QueryInterface, AddRef, Release, Show                   uintptr
		SetFileTypes, SetFileTypeIndex, GetFileTypeIndex        uintptr
		Advise, Unadvise, SetOptions, GetOptions                uintptr
		SetDefaultFolder, SetFolder, GetFolder                  uintptr
		GetCurrentSelection, SetFileName, GetFileName, SetTitle uintptr
		SetOKButtonLabel, SetFileNameLabel, GetResult           uintptr
	}
}

type shellItem struct {
	vtable *struct {
		QueryInterface, AddRef, Release, BindToHandler uintptr
		GetParent, GetDisplayName                      uintptr
	}
}

func pickFolder() (string, error) {
	const (
		pickFolders        = 0x20
		forceFilesystem    = 0x40
		pathMustExist      = 0x800
		noChangeDirectory  = 0x8
		doNotAddToRecent   = 0x02000000
		filesystemPath     = 0x80058000 // SIGDN_FILESYSPATH
		cancelledHRESULT   = 0x800704c7 // HRESULT_FROM_WIN32(ERROR_CANCELLED)
		alreadyInitialized = syscall.Errno(1)
	)
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	if err := windows.CoInitializeEx(0, windows.COINIT_APARTMENTTHREADED); err != nil && !errors.Is(err, alreadyInitialized) {
		return "", fmt.Errorf("open the Windows folder picker: %w", err)
	}
	defer windows.CoUninitialize()
	var dialog *fileDialog
	result, _, _ := createInstance.Call(uintptr(unsafe.Pointer(&fileOpenDialog)), 0, windows.CLSCTX_INPROC_SERVER,
		uintptr(unsafe.Pointer(&fileDialogIID)), uintptr(unsafe.Pointer(&dialog)))
	if err := checkResult("create folder picker", result); err != nil {
		return "", err
	}
	defer syscall.SyscallN(dialog.vtable.Release, uintptr(unsafe.Pointer(dialog)))
	result, _, _ = syscall.SyscallN(dialog.vtable.SetOptions, uintptr(unsafe.Pointer(dialog)),
		pickFolders|forceFilesystem|pathMustExist|noChangeDirectory|doNotAddToRecent)
	if err := checkResult("configure folder picker", result); err != nil {
		return "", err
	}
	title, _ := windows.UTF16PtrFromString("Choose or create an installation folder for PicoClaw Desktop")
	syscall.SyscallN(dialog.vtable.SetTitle, uintptr(unsafe.Pointer(dialog)), uintptr(unsafe.Pointer(title)))
	label, _ := windows.UTF16PtrFromString("Install here")
	syscall.SyscallN(dialog.vtable.SetOKButtonLabel, uintptr(unsafe.Pointer(dialog)), uintptr(unsafe.Pointer(label)))
	preferLocalInstallation(dialog)

	result, _, _ = syscall.SyscallN(dialog.vtable.Show, uintptr(unsafe.Pointer(dialog)), 0)
	if uint32(result) == cancelledHRESULT {
		return "", nil
	}
	if err := checkResult("show folder picker", result); err != nil {
		return "", err
	}
	var selected *shellItem
	result, _, _ = syscall.SyscallN(dialog.vtable.GetResult, uintptr(unsafe.Pointer(dialog)), uintptr(unsafe.Pointer(&selected)))
	if err := checkResult("read selected folder", result); err != nil {
		return "", err
	}
	defer syscall.SyscallN(selected.vtable.Release, uintptr(unsafe.Pointer(selected)))
	var path *uint16
	result, _, _ = syscall.SyscallN(selected.vtable.GetDisplayName, uintptr(unsafe.Pointer(selected)), filesystemPath, uintptr(unsafe.Pointer(&path)))
	if err := checkResult("read selected folder path", result); err != nil {
		return "", err
	}
	defer windows.CoTaskMemFree(unsafe.Pointer(path))
	return windows.UTF16PtrToString(path), nil
}

func preferLocalInstallation(dialog *fileDialog) {
	const preferred = `I:\PicoClaw`
	if info, err := os.Stat(preferred); err != nil || !info.IsDir() {
		return
	}
	path, _ := windows.UTF16PtrFromString(preferred)
	var folder *shellItem
	result, _, _ := createItem.Call(uintptr(unsafe.Pointer(path)), 0, uintptr(unsafe.Pointer(&shellItemIID)), uintptr(unsafe.Pointer(&folder)))
	if checkResult("open preferred folder", result) == nil {
		defer syscall.SyscallN(folder.vtable.Release, uintptr(unsafe.Pointer(folder)))
		syscall.SyscallN(dialog.vtable.SetFolder, uintptr(unsafe.Pointer(dialog)), uintptr(unsafe.Pointer(folder)))
	}
}

func checkResult(operation string, result uintptr) error {
	if int32(result) < 0 {
		return fmt.Errorf("%s: HRESULT 0x%08x", operation, uint32(result))
	}
	return nil
}

func showMessage(message string, failed bool) {
	const mbIconInformation, mbIconError = 0x40, 0x10
	icon := uintptr(mbIconInformation)
	if failed {
		icon = mbIconError
	}
	title, _ := windows.UTF16PtrFromString("PicoClaw Desktop")
	text, _ := windows.UTF16PtrFromString(message)
	messageBox.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), icon)
}
