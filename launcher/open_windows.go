//go:build windows

package main

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	shellExecuteW = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	messageBoxW   = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
)

// open shows the page in an app window (no tabs or address bar) of Microsoft Edge, which every Windows 10 and 11
// PC has, else Google Chrome, else the default browser through ShellExecute on the .html file.
func open(u, path string, plainBrowser bool) error {
	if !plainBrowser {
		for _, exe := range browsers() {
			if _, err := os.Stat(exe); err != nil {
				continue
			}
			if err := exec.Command(exe, "--app="+u, "--new-window").Start(); err == nil {
				return nil
			}
		}
	}
	return shellOpen(path)
}

func browsers() []string {
	var out []string
	for _, app := range [][]string{{"Microsoft", "Edge", "Application", "msedge.exe"}, {"Google", "Chrome", "Application", "chrome.exe"}} {
		for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
			if d := os.Getenv(env); d != "" {
				out = append(out, filepath.Join(append([]string{d}, app...)...))
			}
		}
	}
	return out
}

func shellOpen(path string) error {
	verb, err := syscall.UTF16PtrFromString("open")
	if err != nil {
		return err
	}
	file, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	r, _, _ := shellExecuteW.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(file)), 0, 0, 1) // SW_SHOWNORMAL
	if r <= 32 {
		return errors.New("no program is set up to open .html files")
	}
	return nil
}

// fail shows an error box: the launcher is a windowed program with no console to print to.
func fail(msg string) {
	title, _ := syscall.UTF16PtrFromString("EV Tariff Navigator")
	text, _ := syscall.UTF16PtrFromString(msg)
	messageBoxW.Call(0, uintptr(unsafe.Pointer(text)), uintptr(unsafe.Pointer(title)), 0x10) // MB_ICONERROR
	os.Exit(1)
}
