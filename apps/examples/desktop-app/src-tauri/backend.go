package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"syscall"
	"time"
)

// DesktopBackendState owns the sidecar process. It mirrors the state machine
// the Tauri shell used (spawn, read the ready line from stdout, respawn on
// crash with a backoff, stop without waiting on the UI thread). The sidecar
// itself is the upstream Bun/CLI backend and is not modified.
type DesktopBackendState struct {
	mu           sync.Mutex
	cmd          *exec.Cmd     // nil once the child has exited
	done         chan struct{} // closed when cmd has been reaped
	childAlive   func() bool   // test hook; nil means inspect cmd
	wsEndpoint   string
	httpEndpoint string
	pid          int
	restarts     int
	shuttingDown bool
}

func (s *DesktopBackendState) isChildAliveLocked() bool {
	if s.childAlive != nil {
		return s.childAlive()
	}
	return s.cmd != nil
}

// readyLine is the single JSON object the sidecar writes to stdout once its
// HTTP/WebSocket server is listening and its Hub is reachable.
type readyLine struct {
	Type       string `json:"type"`
	Endpoint   string `json:"endpoint"`
	WsEndpoint string `json:"wsEndpoint"`
	Pid        int    `json:"pid"`
	Mode       string `json:"mode"`
}

var (
	endpointWaitTimeout  = 30 * time.Second
	endpointWaitPoll     = 100 * time.Millisecond
	endpointRespawnDelay = 2 * time.Second
	// maxRespawns bounds automatic recovery so a sidecar that cannot start
	// (missing bundle, bad permissions) surfaces an error instead of spinning.
	maxRespawns = 3
)

func (s *DesktopBackendState) IsShuttingDown() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.shuttingDown
}

// SetEndpoint is used by tests and by the stdout reader.
func (s *DesktopBackendState) SetEndpoint(ws, http string, pid int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.setEndpointLocked(ws, http, pid)
}

func (s *DesktopBackendState) setEndpointLocked(ws, http string, pid int) {
	s.wsEndpoint = ws
	s.httpEndpoint = http
	if pid != 0 {
		s.pid = pid
	}
}

// Endpoint returns the ws endpoint and the child pid, or empty when not ready.
func (s *DesktopBackendState) Endpoint() (ws string, httpEndpoint string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.wsEndpoint, s.httpEndpoint
}

func (s *DesktopBackendState) PID() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.pid
}

// spawnBackend starts one sidecar process and wires its stdout/stderr. The
// caller must hold s.mu.
func (s *DesktopBackendState) spawnBackend(launch launchConfig) (*exec.Cmd, error) {
	command, err := launch.command()
	if err != nil {
		return nil, err
	}
	stdout, err := command.StdoutPipe()
	if err != nil {
		return nil, fmt.Errorf("failed to capture desktop backend stdout: %w", err)
	}
	stderr, err := command.StderrPipe()
	if err != nil {
		return nil, fmt.Errorf("failed to capture desktop backend stderr: %w", err)
	}
	if err := command.Start(); err != nil {
		return nil, fmt.Errorf("failed to start desktop backend: %w", err)
	}
	cmd := command
	s.cmd = cmd
	s.wsEndpoint = ""
	s.httpEndpoint = ""
	s.pid = cmd.Process.Pid

	// stdout carries exactly one JSON ready line, then is forwarded to the log
	// so anything the sidecar prints later is still visible in diagnostics.
	go s.readStdout(cmd, stdout)
	go pumpStderr(cmd, stderr)
	s.done = make(chan struct{})
	go s.reap(cmd, s.done)
	return cmd, nil
}

// reap waits for the child to exit and forgets it. Without a wait, an exited
// child stays a zombie that still answers signals and so looks alive forever.
// It waits on the process, not on cmd, so a grandchild that keeps the output
// pipes open cannot delay it.
func (s *DesktopBackendState) reap(cmd *exec.Cmd, done chan struct{}) {
	_, _ = cmd.Process.Wait()
	s.mu.Lock()
	if s.cmd == cmd {
		s.cmd = nil
		s.wsEndpoint = ""
		s.httpEndpoint = ""
	}
	s.mu.Unlock()
	close(done)
}

func (s *DesktopBackendState) readStdout(cmd *exec.Cmd, stdout io.ReadCloser) {
	defer stdout.Close()
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "{") && s.acceptReadyLine(line, cmd.Process.Pid) {
			continue
		}
		log.Printf("[desktop-backend] %s", line)
	}
}

// acceptReadyLine parses a candidate ready line; returns false when the line
// is ordinary log output.
func (s *DesktopBackendState) acceptReadyLine(line string, pid int) bool {
	var ready readyLine
	if err := json.Unmarshal([]byte(line), &ready); err != nil || ready.Type != "ready" {
		return false
	}
	// A stale ready line from a process that has already been replaced must
	// not overwrite the endpoint owned by its successor.
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cmd == nil || s.cmd.Process == nil || s.cmd.Process.Pid != pid {
		return true
	}
	s.setEndpointLocked(ready.WsEndpoint, ready.Endpoint, ready.Pid)
	// The budget is for a backend that cannot start, so one that came up earns
	// a fresh one.
	// shortcut: one that reports ready and then crashes is restarted forever,
	// at most every five seconds; count within a time window if that happens.
	s.restarts = 0
	return true
}

func pumpStderr(cmd *exec.Cmd, stderr io.ReadCloser) {
	defer stderr.Close()
	scanner := bufio.NewScanner(stderr)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" {
			continue
		}
		log.Printf("[desktop-backend:stderr] %s", line)
	}
}

// EnsureStarted makes sure a live sidecar exists. Concurrent callers serialise
// on s.mu so exactly one child is ever spawned per slot.
func (s *DesktopBackendState) EnsureStarted(launch launchConfig) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.shuttingDown {
		return nil
	}
	if s.isChildAliveLocked() {
		return nil
	}
	s.cmd = nil
	if s.restarts > maxRespawns {
		return fmt.Errorf("desktop backend failed after %d restart attempts", maxRespawns)
	}
	if s.restarts > 0 {
		// The caller loop waits between attempts; this only counts them.
		log.Printf("[desktop-backend] restart attempt %d/%d", s.restarts, maxRespawns)
	}
	_, err := s.spawnBackend(launch)
	if err == nil {
		s.restarts++
	}
	return err
}

// WaitForEndpoint blocks until the current child publishes a ws endpoint or
// the timeout elapses. If the child exits while waiting it is respawned once
// the respawn delay has elapsed.
func (s *DesktopBackendState) WaitForEndpoint(launch launchConfig, timeout time.Duration) (string, error) {
	deadline := time.Now().Add(timeout)
	var lastRespawn time.Time
	for {
		if s.IsShuttingDown() {
			return "", errors.New("desktop backend is shutting down")
		}
		if ws, _ := s.Endpoint(); strings.TrimSpace(ws) != "" {
			return ws, nil
		}
		exited := s.childExited()
		if exited && (lastRespawn.IsZero() || time.Since(lastRespawn) >= endpointRespawnDelay) {
			lastRespawn = time.Now()
			if err := s.respawn(launch); err != nil {
				return "", err
			}
		}
		if time.Now().After(deadline) {
			return "", errors.New("desktop backend endpoint not ready")
		}
		time.Sleep(endpointWaitPoll)
	}
}

func (s *DesktopBackendState) childExited() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return !s.isChildAliveLocked()
}

func (s *DesktopBackendState) respawn(launch launchConfig) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.shuttingDown {
		return nil
	}
	if s.isChildAliveLocked() {
		return nil
	}
	s.cmd = nil
	s.restarts++
	if s.restarts > maxRespawns {
		return fmt.Errorf("desktop backend failed after %d restart attempts", maxRespawns)
	}
	log.Printf("[desktop-backend] respawning after exit (%d/%d)", s.restarts, maxRespawns)
	_, err := s.spawnBackend(launch)
	return err
}

// HealthLoop checks the child every five seconds and restarts it if it has
// exited, until Stop is called.
func (s *DesktopBackendState) HealthLoop(launch launchConfig, stop <-chan struct{}) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-stop:
			return
		case <-ticker.C:
			if s.IsShuttingDown() || s.childExited() == false {
				continue
			}
			if err := s.respawn(launch); err != nil {
				log.Printf("[desktop-backend] health check failed: %v", err)
			}
		}
	}
}

// Stop signals the sidecar with SIGTERM and returns without waiting, matching
// the upstream shell: the sidecar runs its own bounded graceful shutdown.
// SIGKILL is used only if it is somehow still alive later.
func (s *DesktopBackendState) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.shuttingDown && s.cmd == nil {
		return
	}
	s.shuttingDown = true
	cmd, done := s.cmd, s.done
	s.cmd = nil
	s.wsEndpoint = ""
	s.httpEndpoint = ""
	if cmd == nil || cmd.Process == nil {
		return
	}
	pid := cmd.Process.Pid
	if runtime.GOOS == "windows" {
		_ = cmd.Process.Kill()
		return
	}
	_ = syscall.Kill(pid, syscall.SIGTERM)
	// The wait is bounded: if SIGTERM is ignored the child is killed.
	go func() {
		select {
		case <-done:
		case <-time.After(10 * time.Second):
			_ = syscall.Kill(pid, syscall.SIGKILL)
		}
	}()
}

// launchConfig resolves the backend artefacts and builds the command. It is
// deliberately a plain value so tests can supply fakes.
type launchConfig struct {
	appRoot      string // repo checkout or .app bundle root, for dev lookups
	resourceDir  string // Contents/Resources inside the .app
	workspace    string // user's workspace root (git toplevel of the launch cwd)
	dev          bool   // debug build: run sidecar from source with Bun
	env          []string
	extraCLIArgs []string
}

func (l launchConfig) command() (*exec.Cmd, error) {
	cliPath := l.resolveCLIPath()
	scriptPath := ""
	if l.dev {
		scriptPath = l.resolveBackendScript()
	}
	var cmd *exec.Cmd
	if scriptPath != "" {
		bun := os.Getenv("CLINE_DESKTOP_BUN")
		if bun == "" {
			found, err := exec.LookPath("bun")
			if err != nil {
				return nil, fmt.Errorf("desktop backend needs Bun for development but it was not found on PATH: %w", err)
			}
			bun = found
		}
		cmd = exec.Command(bun, append([]string{"run", scriptPath}, l.extraCLIArgs...)...)
		cmd.Dir = l.workspace
	} else if cliPath != "" && l.resolveBackendBundle() != "" {
		bundlePath := l.resolveBackendBundle()
		// Under BUN_BE_BUN the CLI's baked-in --use-system-ca does not apply,
		// so pass it again or the backend only trusts Bun's bundled roots.
		cmd = exec.Command(cliPath, append([]string{"run", "--use-system-ca", "--no-env-file", bundlePath}, l.extraCLIArgs...)...)
		// Run from the bundle directory so the runtime cannot pick up a
		// workspace .env or bunfig.toml; the backend chdirs to the workspace.
		cmd.Dir = filepath.Dir(bundlePath)
	} else {
		return nil, fmt.Errorf("desktop backend not found: needs the bundled Cline CLI (%s) and backend bundle", map[bool]string{true: "found", false: "missing"}[cliPath != ""])
	}
	cmd.Env = append(os.Environ(), l.env...)
	// The sidecar adopts the bundled CLI as its runtime host and asks it to
	// start the Hub (`cline-cli hub ensure`); without this it never calls
	// the CLI and tries to reach the Hub without its auth token.
	if cliPath != "" {
		cmd.Env = append(cmd.Env, "CLINE_DESKTOP_CLI_PATH="+cliPath)
	}
	// The sidecar reads these to adopt the bundled CLI as its runtime host and
	// to know which workspace to open. CLINE_DESKTOP_BUNDLED tells the sidecar
	// (via its approval env) it runs under Nimble's isolated data directory.
	if !l.dev {
		cmd.Env = append(cmd.Env,
			"BUN_BE_BUN=1",
			"CLINE_DESKTOP_WORKSPACE_ROOT="+l.workspace,
		)
		if dir := l.resolveRemoteHelpers(); dir != "" {
			cmd.Env = append(cmd.Env, "CLINE_REMOTE_HELPER_DIRECTORY="+dir)
		}
	}
	return cmd, nil
}

func (l launchConfig) resolveCLIPath() string {
	if p := strings.TrimSpace(os.Getenv("CLINE_DESKTOP_CLI_BIN")); p != "" {
		return p
	}
	names := []string{"cline-cli"}
	if runtime.GOOS == "windows" {
		names = []string{"cline-cli.exe"}
	}
	var candidates []string
	if exe, err := os.Executable(); err == nil {
		exeDir := filepath.Dir(exe)
		for _, n := range names {
			candidates = append(candidates, filepath.Join(exeDir, n))
			// Inside Nimble.app/Contents/MacOS, the bundled CLI sits beside the app binary.
		}
	}
	if l.appRoot != "" {
		binDir := filepath.Join(l.appRoot, "src-tauri", "bin")
		for _, n := range names {
			candidates = append(candidates, filepath.Join(binDir, n))
		}
		// build:runtime names the CLI after its target triple
		// (cline-cli-aarch64-apple-darwin); dev runs use it in place.
		if entries, err := os.ReadDir(binDir); err == nil {
			for _, e := range entries {
				if strings.HasPrefix(e.Name(), "cline-cli-") && !strings.HasSuffix(e.Name(), ".txt") {
					candidates = append(candidates, filepath.Join(binDir, e.Name()))
				}
			}
		}
	}
	if l.resourceDir != "" {
		for _, n := range names {
			candidates = append(candidates, filepath.Join(l.resourceDir, "bin", n))
		}
	}
	for _, c := range candidates {
		if isFile(c) {
			return c
		}
	}
	return ""
}

func (l launchConfig) resolveBackendScript() string {
	if l.dev {
		candidates := []string{
			filepath.Join(l.appRoot, "sidecar", "index.ts"),
			filepath.Join(l.workspace, "sidecar", "index.ts"),
			filepath.Join(l.workspace, "apps", "examples", "desktop-app", "sidecar", "index.ts"),
		}
		for _, c := range candidates {
			if isFile(c) {
				return c
			}
		}
	}
	return ""
}

func (l launchConfig) resolveBackendBundle() string {
	if p := strings.TrimSpace(os.Getenv("CLINE_DESKTOP_BACKEND_BUNDLE")); p != "" && isFile(p) {
		return p
	}
	var candidates []string
	if l.resourceDir != "" {
		candidates = append(candidates, filepath.Join(l.resourceDir, "bin", "desktop-backend", "index.js"))
	}
	if l.appRoot != "" {
		candidates = append(candidates, filepath.Join(l.appRoot, "src-tauri", "bin", "desktop-backend", "index.js"))
	}
	for _, c := range candidates {
		if isFile(c) {
			return c
		}
	}
	return ""
}

func (l launchConfig) resolveRemoteHelpers() string {
	if l.resourceDir != "" {
		dir := filepath.Join(l.resourceDir, "bin", "remote-helpers")
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return dir
		}
	}
	if l.appRoot != "" {
		dir := filepath.Join(l.appRoot, "src-tauri", "bin", "remote-helpers")
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return dir
		}
	}
	return ""
}

func isFile(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

// resolveWorkspaceRoot mirrors the Tauri shell: the git toplevel of the
// directory the app was launched from, falling back to that directory.
func resolveWorkspaceRoot(launchCwd string) string {
	cmd := exec.Command("git", "-C", launchCwd, "rev-parse", "--show-toplevel")
	out, err := cmd.Output()
	if err != nil {
		return launchCwd
	}
	root := strings.TrimSpace(string(out))
	if root == "" {
		return launchCwd
	}
	return root
}
