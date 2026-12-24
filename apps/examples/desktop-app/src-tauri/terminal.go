package main

import (
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/creack/pty"
)

// Integrated terminal: one PTY per webview terminal tab. The webview owns the
// xterm.js instance and its scrollback; this file only spawns the shell,
// pumps bytes and tracks exits. Ported from src-tauri/src/terminal.rs.

type TerminalEvent struct {
	Type string  `json:"type"` // "data" | "exit"
	Data string  `json:"data,omitempty"`
	Code *uint32 `json:"code,omitempty"`
}

type terminalSession struct {
	ptmx    *os.File
	cmd     *exec.Cmd
	input   chan []byte
	gen     uint64
	closed  chan struct{}
	closeMu sync.Once
}

type TerminalState struct {
	mu       sync.Mutex
	sessions map[string]*terminalSession
	nextGen  uint64
	// emit delivers an event to the webview for a terminal id.
	emit func(id string, ev TerminalEvent)
}

func NewTerminalState(emit func(id string, ev TerminalEvent)) *TerminalState {
	return &TerminalState{sessions: map[string]*terminalSession{}, emit: emit}
}

// KillAll terminates every live shell; called on app exit so none outlive
// the window.
func (t *TerminalState) KillAll() {
	t.mu.Lock()
	sessions := t.sessions
	t.sessions = map[string]*terminalSession{}
	t.mu.Unlock()
	for _, s := range sessions {
		_ = s.cmd.Process.Kill()
		_ = s.ptmx.Close()
	}
}

func (t *TerminalState) Kill(id string) {
	t.mu.Lock()
	s, ok := t.sessions[id]
	if ok {
		delete(t.sessions, id)
	}
	t.mu.Unlock()
	if ok {
		_ = s.cmd.Process.Kill()
		_ = s.ptmx.Close()
	}
}

type SpawnOptions struct {
	ID   string  `json:"id"`
	Cwd  *string `json:"cwd"`
	Cols uint16  `json:"cols"`
	Rows uint16  `json:"rows"`
}

// homeDir mirrors the Rust helper: $HOME, then %USERPROFILE%.
func homeDir() string {
	if h, err := os.UserHomeDir(); err == nil && h != "" {
		return h
	}
	if h := os.Getenv("USERPROFILE"); h != "" {
		return h
	}
	return ""
}

// resolveCwd returns the requested directory when it exists, otherwise the
// user's home: a deleted worktree or a draft with no workspace should still
// open a shell.
func resolveCwd(requested *string) string {
	if requested != nil {
		trimmed := strings.TrimSpace(*requested)
		if trimmed != "" {
			if info, err := os.Stat(trimmed); err == nil && info.IsDir() {
				return trimmed
			}
		}
	}
	return homeDir()
}

func shellCommand() (string, []string) {
	if runtime.GOOS == "windows" {
		return "powershell.exe", []string{"-NoLogo"}
	}
	shell := strings.TrimSpace(os.Getenv("SHELL"))
	if shell == "" {
		if runtime.GOOS == "darwin" {
			shell = "/bin/zsh"
		} else {
			shell = "/bin/bash"
		}
	}
	args := []string{}
	// A GUI-launched app inherits a minimal PATH; a login shell sources the
	// user's profile so the terminal has the same PATH as Terminal.app.
	if loginShellSupported(shell) {
		args = append(args, "-l")
	}
	return shell, args
}

func loginShellSupported(shell string) bool {
	switch filepath.Base(shell) {
	case "zsh", "bash", "fish", "sh", "dash", "ksh", "tcsh", "csh":
		return true
	}
	return false
}

// splitUTF8 decodes as much as possible, replacing invalid bytes, but holds
// back an incomplete trailing sequence so a multi-byte character split across
// two reads is not emitted as replacement characters. Ported verbatim from
// terminal.rs so the same tests apply.
func splitUTF8(bytes []byte) (string, []byte) {
	var text strings.Builder
	rest := bytes
	for len(rest) > 0 {
		if utf8.FullRune(rest) {
			r, size := utf8.DecodeRune(rest)
			if r == utf8.RuneError && size == 1 {
				// Invalid encoding: emit replacement and skip one byte.
				text.WriteRune(utf8.RuneError)
				rest = rest[1:]
				continue
			}
			text.WriteRune(r)
			rest = rest[size:]
			continue
		}
		// Incomplete trailing sequence: carry it to the next read.
		break
	}
	// Whatever remains is an incomplete sequence; carry a copy so callers
	// cannot alias the read buffer.
	carry := make([]byte, len(rest))
	copy(carry, rest)
	return text.String(), carry
}

// Spawn starts a shell in a new PTY and streams its output to the webview.
func (t *TerminalState) Spawn(options SpawnOptions, id string) error {
	shell, args := shellCommand()
	cmd := exec.Command(shell, args...)
	if cwd := resolveCwd(options.Cwd); cwd != "" {
		cmd.Dir = cwd
	}
	cmd.Env = append(os.Environ(),
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
		"TERM_PROGRAM=Nimble",
	)
	cols, rows := options.Cols, options.Rows
	if cols < 1 {
		cols = 1
	}
	if rows < 1 {
		rows = 1
	}
	ptmx, err := pty.StartWithSize(cmd, &pty.Winsize{Rows: rows, Cols: cols})
	if err != nil {
		return err
	}

	t.mu.Lock()
	t.nextGen++
	gen := t.nextGen
	session := &terminalSession{ptmx: ptmx, cmd: cmd, gen: gen, input: make(chan []byte, 64), closed: make(chan struct{})}
	if previous, ok := t.sessions[id]; ok {
		_ = previous.cmd.Process.Kill()
		_ = previous.ptmx.Close()
	}
	t.sessions[id] = session
	t.mu.Unlock()

	go func() {
		for chunk := range session.input {
			if _, err := ptmx.Write(chunk); err != nil {
				return
			}
		}
	}()

	// Output reader: emits decoded text as it arrives. When the PTY closes
	// (the shell exited), wait for the exit code and emit it after the data.
	go func() {
		buf := make([]byte, 16*1024)
		var carry []byte
		for {
			n, readErr := ptmx.Read(buf)
			if n > 0 {
				carry = append(carry, buf[:n]...)
				text, rest := splitUTF8(carry)
				carry = rest
				if text != "" {
					t.emit(id, TerminalEvent{Type: "data", Data: text})
				}
			}
			if readErr != nil {
				break
			}
		}
		if len(carry) > 0 {
			text, _ := splitUTF8(append(carry, 0xEF, 0xBF, 0xBD))
			t.emit(id, TerminalEvent{Type: "data", Data: text})
		}
		var code *uint32
		if err := cmd.Wait(); err == nil {
			zero := uint32(0)
			code = &zero
		} else if exitErr, ok := err.(*exec.ExitError); ok {
			c := uint32(exitErr.ExitCode())
			code = &c
		}
		// Only remove the session if it is still this generation; a respawn
		// under the same id must not be evicted by the previous shell.
		t.mu.Lock()
		if current, ok := t.sessions[id]; ok && current.gen == gen {
			delete(t.sessions, id)
		}
		t.mu.Unlock()
		_ = ptmx.Close()
		t.emit(id, TerminalEvent{Type: "exit", Code: code})
	}()

	return nil
}

func (t *TerminalState) Write(id string, data string) error {
	t.mu.Lock()
	s, ok := t.sessions[id]
	t.mu.Unlock()
	if !ok {
		return errTerminalGone
	}
	select {
	case s.input <- []byte(data):
		return nil
	default:
		return nil
	}
}

func (t *TerminalState) Resize(id string, cols, rows uint16) error {
	t.mu.Lock()
	s, ok := t.sessions[id]
	t.mu.Unlock()
	if !ok {
		return errTerminalGone
	}
	return pty.Setsize(s.ptmx, &pty.Winsize{Rows: rows, Cols: cols})
}

type terminalGoneError struct{}

func (terminalGoneError) Error() string { return "The terminal is no longer running." }

var errTerminalGone error = terminalGoneError{}

// io is imported only to keep the reader's error contract documented.
var _ io.Reader = (*os.File)(nil)
