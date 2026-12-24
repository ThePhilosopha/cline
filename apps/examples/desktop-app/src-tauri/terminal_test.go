package main

import (
	"reflect"
	"testing"
)

// Ported from src-tauri/src/terminal.rs so the UTF-8 carry and cwd behaviour
// stay identical across the Wails migration.

func TestSplitUTF8CarriesIncompleteTrailingSequence(t *testing.T) {
	// "é" is 0xC3 0xA9; cut after the lead byte.
	text, carry := splitUTF8([]byte{'a', 0xC3})
	if text != "a" {
		t.Fatalf("text = %q", text)
	}
	if !reflect.DeepEqual(carry, []byte{0xC3}) {
		t.Fatalf("carry = %v", carry)
	}
	text, carry = splitUTF8(append(carry, 0xA9, 'b'))
	if text != "éb" {
		t.Fatalf("text = %q", text)
	}
	if len(carry) != 0 {
		t.Fatalf("carry = %v", carry)
	}
}

func TestSplitUTF8ReplacesInvalidBytesInsteadOfStalling(t *testing.T) {
	text, carry := splitUTF8([]byte{'a', 0xFF, 'b'})
	if text != "a\uFFFDb" {
		t.Fatalf("text = %q", text)
	}
	if len(carry) != 0 {
		t.Fatalf("carry = %v", carry)
	}
}

func TestSplitUTF8KeepsIncompleteSuffixAfterInvalidBytes(t *testing.T) {
	text, carry := splitUTF8([]byte{'a', 0xFF, 0xC3})
	if text != "a\uFFFD" {
		t.Fatalf("text = %q", text)
	}
	if !reflect.DeepEqual(carry, []byte{0xC3}) {
		t.Fatalf("carry = %v", carry)
	}
	text, carry = splitUTF8(append(carry, 0xA9))
	if text != "é" {
		t.Fatalf("text = %q", text)
	}
	if len(carry) != 0 {
		t.Fatalf("carry = %v", carry)
	}
}

func TestResolveCwdFallsBackToHomeForMissingDirectories(t *testing.T) {
	temp := t.TempDir()
	got := resolveCwd(&temp)
	if got != temp {
		t.Fatalf("existing dir: got %q", got)
	}
	home := homeDir()
	missing := "/definitely/not/a/dir"
	if got := resolveCwd(&missing); got != home {
		t.Fatalf("missing dir: got %q want %q", got, home)
	}
	blank := "   "
	if got := resolveCwd(&blank); got != home {
		t.Fatalf("blank: got %q want %q", got, home)
	}
	if got := resolveCwd(nil); got != home {
		t.Fatalf("nil: got %q want %q", got, home)
	}
}
