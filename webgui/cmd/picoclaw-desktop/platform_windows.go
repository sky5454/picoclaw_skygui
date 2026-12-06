package main

import "golang.org/x/sys/windows"

var getUserDefaultUILanguage = windows.NewLazySystemDLL("kernel32.dll").NewProc("GetUserDefaultUILanguage")

func getSystemLocale() string {
	langID, _, _ := getUserDefaultUILanguage.Call()
	// The low ten bits hold the primary language in a Windows LANGID.
	if langID&0x03ff == 0x04 {
		return "zh"
	}
	return "en"
}

func showStartupError(err error) {
	message, encodeErr := windows.UTF16PtrFromString(err.Error())
	if encodeErr == nil {
		_, _ = windows.MessageBox(0, message, windows.StringToUTF16Ptr(appName), windows.MB_OK|windows.MB_ICONERROR)
	}
}
