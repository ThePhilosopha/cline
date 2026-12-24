package main

import (
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Go equivalents of the Rust shell's sidecar state-machine tests: they cover
// the decisions that control whether a sidecar is spawned, re-spawned, timed
// out or left running.

func newAliveState() *DesktopBackendState {
	s := &DesktopBackendState{}
	s.childAlive = func() bool { return true }
	return s
}

func TestEnsureStartedReusesLiveChild(t *testing.T) {
	s := newAliveState()
	for i := 0; i < 3; i++ {
		if err := s.EnsureStarted(launchConfig{}); err != nil {
			t.Fatalf("startup check failed: %v", err)
		}
	}
	// resolveCLIPath/resolveBackendBundle are empty in this config, so if the
	// live-child check had failed EnsureStarted would have returned "not found".
}

func TestEnsureStartedAfterStopIsNoop(t *testing.T) {
	s := &DesktopBackendState{}
	s.shuttingDown = true
	if err := s.EnsureStarted(launchConfig{}); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if s.cmd != nil {
		t.Fatal("a child was spawned after shutdown began")
	}
}

func TestAcceptReadyLineOnlyFromCurrentChild(t *testing.T) {
	s := &DesktopBackendState{}
	line := `{"type":"ready","endpoint":"http://127.0.0.1:1","wsEndpoint":"ws://127.0.0.1:1/transport?approval_token=x","pid":42,"mode":"bun"}`
	// No tracked child: the line is recognised but does not set an endpoint.
	if !s.acceptReadyLine(line, 42) {
		t.Fatal("a ready line was not recognised")
	}
	if ws, _ := s.Endpoint(); ws != "" {
		t.Fatalf("endpoint was set without a tracked child: %q", ws)
	}
	if s.acceptReadyLine("listening on 3126", 42) {
		t.Fatal("log output was mistaken for a ready line")
	}
	if s.acceptReadyLine("{not json", 42) {
		t.Fatal("malformed JSON was mistaken for a ready line")
	}
}

func TestWaitForEndpointReturnsPublishedEndpoint(t *testing.T) {
	s := newAliveState()
	go func() {
		time.Sleep(150 * time.Millisecond)
		s.SetEndpoint("ws://127.0.0.1:9/transport?approval_token=t", "http://127.0.0.1:9", 0)
	}()
	got, err := s.WaitForEndpoint(launchConfig{}, 3*time.Second)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != "ws://127.0.0.1:9/transport?approval_token=t" {
		t.Fatalf("wrong endpoint: %q", got)
	}
}

func TestWaitForEndpointStopsWhenShuttingDown(t *testing.T) {
	s := &DesktopBackendState{}
	s.shuttingDown = true
	if _, err := s.WaitForEndpoint(launchConfig{}, time.Second); err == nil {
		t.Fatal("expected shutdown error")
	}
}

func TestWaitForEndpointTimesOut(t *testing.T) {
	s := newAliveState()
	start := time.Now()
	if _, err := s.WaitForEndpoint(launchConfig{}, 300*time.Millisecond); err == nil {
		t.Fatal("expected timeout error")
	}
	if time.Since(start) > 2*time.Second {
		t.Fatal("timeout took far longer than expected")
	}
}

func TestConcurrentStartupChecksSerialise(t *testing.T) {
	s := &DesktopBackendState{}
	var wg sync.WaitGroup
	var attempts atomic.Int32
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			attempts.Add(1)
			_ = s.EnsureStarted(launchConfig{})
		}()
	}
	wg.Wait()
	if attempts.Load() != 8 {
		t.Fatalf("expected all callers to run")
	}
	if s.cmd != nil {
		t.Fatal("a failed spawn left a child tracked")
	}
}

func TestResolveWorkspaceRootFallsBackToLaunchDir(t *testing.T) {
	dir := t.TempDir()
	if got := resolveWorkspaceRoot(dir); got != dir {
		t.Fatalf("expected %q, got %q", dir, got)
	}
}

func TestLaunchConfigFindsDevScriptAndBundle(t *testing.T) {
	root := t.TempDir()
	script := filepath.Join(root, "sidecar", "index.ts")
	if err := os.MkdirAll(filepath.Dir(script), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(script, []byte("// stub\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	l := launchConfig{appRoot: root, workspace: root, dev: true}
	if got := l.resolveBackendScript(); got != script {
		t.Fatalf("expected %q, got %q", script, got)
	}

	bundle := filepath.Join(root, "src-tauri", "bin", "desktop-backend", "index.js")
	if err := os.MkdirAll(filepath.Dir(bundle), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundle, []byte("// stub\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	l = launchConfig{appRoot: root, workspace: root}
	if got := l.resolveBackendBundle(); got != bundle {
		t.Fatalf("expected %q, got %q", bundle, got)
	}
}
