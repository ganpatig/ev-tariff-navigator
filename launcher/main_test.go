package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestEmbeddedPageIsTheSingleFileApp(t *testing.T) {
	if !bytes.HasPrefix(page, []byte("<!DOCTYPE html>")) || !bytes.Contains(page, []byte("window.EVTN_SNAPSHOT")) {
		t.Fatal("the embedded page is not the bundled app (run scripts/build_exe.py)")
	}
	if bytes.Contains(page, []byte(`<script src="`)) {
		t.Fatal("the embedded page loads an external script; it must work offline")
	}
}

func TestInstallWritesOnceAndReplacesAChangedCopy(t *testing.T) {
	dir := t.TempDir()
	p, err := install(dir)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(p)
	if !bytes.Equal(got, page) || filepath.Base(p) != pageName {
		t.Fatal("first install did not write the page")
	}
	old := time.Now().Add(-time.Hour)
	os.Chtimes(p, old, old)
	if _, err := install(dir); err != nil {
		t.Fatal(err)
	}
	if st, _ := os.Stat(p); !st.ModTime().Equal(old) {
		t.Fatal("an identical copy was rewritten")
	}
	os.WriteFile(p, []byte("stale"), 0o644)
	if _, err := install(dir); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(p); !bytes.Equal(got, page) {
		t.Fatal("a changed copy was not replaced")
	}
	if _, err := os.Stat(p + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("the temporary file was left behind")
	}
}

func TestFileURLEscapesSpaces(t *testing.T) {
	if got := fileURL("/home/x/EV Tariff Navigator/" + pageName); got != "file:///home/x/EV%20Tariff%20Navigator/"+pageName {
		t.Fatal(got)
	}
}
