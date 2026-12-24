package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// A real child process: the childAlive hook used elsewhere cannot catch an
// exited backend being reported as alive.
func TestExitedBackendIsNoticedAndRestarted(t *testing.T) {
	dir := t.TempDir()
	cli := filepath.Join(dir, "fake-cli")
	bundle := filepath.Join(dir, "index.js")
	// Reports ready, then exits by itself shortly after.
	script := "#!/bin/sh\n" +
		`echo '{"type":"ready","wsEndpoint":"ws://x","endpoint":"http://x"}'` + "\n" +
		"sleep 0.3\n"
	if err := os.WriteFile(cli, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundle, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CLINE_DESKTOP_CLI_BIN", cli)
	t.Setenv("CLINE_DESKTOP_BACKEND_BUNDLE", bundle)

	s := &DesktopBackendState{}
	until := func(what string, ok func() bool) {
		t.Helper()
		for deadline := time.Now().Add(3 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("timed out waiting for %s", what)
			}
		}
	}
	ready := func() bool { ws, _ := s.Endpoint(); return ws != "" }

	if err := s.EnsureStarted(launchConfig{workspace: dir}); err != nil {
		t.Fatal(err)
	}
	// More exits than maxRespawns: a backend that came up must not use up the
	// restart budget.
	for i := 0; i <= maxRespawns+1; i++ {
		until("the ready line", ready)
		until("the exit to be noticed", s.childExited)
		if ready() {
			t.Fatal("an exited backend kept its endpoint")
		}
		if err := s.respawn(launchConfig{workspace: dir}); err != nil {
			t.Fatalf("restart %d failed: %v", i+1, err)
		}
	}
	until("the last child to exit", s.childExited)
}
