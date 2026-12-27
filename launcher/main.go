// EV Tariff Navigator launcher: one file that runs the tool on a Windows PC.
//
// The app is a single self-contained HTML page (scripts/bundle.py writes dist/ev-tariff-navigator.html, three.js
// included). The launcher embeds that page, writes it to the user's local app-data folder (only when the copy
// there is missing or different) and opens it in an app window of Microsoft Edge, else Google Chrome, else the
// default browser. Nothing is installed, no server is started, and no network is needed except for the button
// "Refresh tariffs". Saved programs stay in the browser's storage for that file, so they survive new versions of the
// launcher.
//
// Flags:
//
//	--browser       open in the default browser instead of an app window
//	--extract-only  write the page and print its path, without opening it
//	--dir <path>    folder to write the page to (default: %LOCALAPPDATA%\EV Tariff Navigator)
//	--version       print the version and the embedded page's SHA-256
package main

import (
	"bytes"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"flag"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
)

//go:embed app/ev-tariff-navigator.html
var page []byte

// version is set at build time: -ldflags "-X main.version=1.4.0".
var version = "dev"

const pageName = "ev-tariff-navigator.html"

func main() {
	browser := flag.Bool("browser", false, "open in the default browser instead of an app window")
	extractOnly := flag.Bool("extract-only", false, "write the page and print its path, without opening it")
	dir := flag.String("dir", "", "folder to write the page to")
	showVersion := flag.Bool("version", false, "print the version and the embedded page's SHA-256")
	flag.Parse()

	if *showVersion {
		sum := sha256.Sum256(page)
		fmt.Printf("EV Tariff Navigator %s (page sha256 %s)\n", version, hex.EncodeToString(sum[:]))
		return
	}
	target, err := install(*dir)
	if err != nil {
		fail("Could not write the app to disk: " + err.Error())
		return
	}
	if *extractOnly {
		fmt.Println(target)
		return
	}
	if err := open(fileURL(target), target, *browser); err != nil {
		fail("Could not open the app: " + err.Error() + "\n\nOpen this file in Microsoft Edge or Google Chrome instead:\n" + target)
	}
}

// install writes the embedded page to dir (default: the user's local app-data folder) unless an identical copy is
// already there, and returns the page's path. The write goes through a temporary file, so a browser never reads a
// half-written page.
func install(dir string) (string, error) {
	if dir == "" {
		dir = defaultDir()
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	target := filepath.Join(dir, pageName)
	if cur, err := os.ReadFile(target); err == nil && bytes.Equal(cur, page) {
		return target, nil
	}
	tmp := target + ".tmp"
	if err := os.WriteFile(tmp, page, 0o644); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, target); err != nil {
		os.Remove(tmp)
		return "", err
	}
	return target, nil
}

func defaultDir() string {
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return filepath.Join(d, "EV Tariff Navigator")
	}
	if d, err := os.UserCacheDir(); err == nil {
		return filepath.Join(d, "ev-tariff-navigator")
	}
	return filepath.Join(os.TempDir(), "ev-tariff-navigator")
}

// fileURL turns a local path into a file:// URL (C:\a b\x.html becomes file:///C:/a%20b/x.html).
func fileURL(p string) string {
	p = filepath.ToSlash(p)
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return (&url.URL{Scheme: "file", Path: p}).String()
}
