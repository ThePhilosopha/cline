package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// openPathWithDefaultApp opens a file or directory in the user's default
// application. Mirrors the Rust shell's open_path_with_default_app.
func openPathWithDefaultApp(path string) error {
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", path).Start()
	case "windows":
		return exec.Command("cmd", "/c", "start", "", path).Start()
	default:
		return exec.Command("xdg-open", path).Start()
	}
}

// openExternalURL opens a URL in the user's default browser. Only http(s)
// and mailto URLs are accepted so a compromised renderer cannot ask the shell
// to open arbitrary files or custom schemes.
func openExternalURL(url string) error {
	trimmed := strings.TrimSpace(url)
	lower := strings.ToLower(trimmed)
	if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") && !strings.HasPrefix(lower, "mailto:") {
		return fmt.Errorf("refusing to open unsupported URL: %s", trimmed)
	}
	switch runtime.GOOS {
	case "darwin":
		return exec.Command("open", trimmed).Start()
	case "windows":
		return exec.Command("rundll32", "url.dll,FileProtocolHandler", trimmed).Start()
	default:
		return exec.Command("xdg-open", trimmed).Start()
	}
}

// Data directories. Nimble keeps its own state under ~/Library/Application
// Support/Nimble so it can never overwrite or read a Cline install's sessions,
// settings or credentials. The values are passed to the sidecar and to the
// bundled CLI/Hub it starts, which all resolve storage through these env vars.
const (
	nimbleSupportDir = "Nimble"
)

// nimbleDataDir returns the isolated application data directory, creating it
// if needed.
func nimbleDataDir() (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	var base string
	switch runtime.GOOS {
	case "darwin":
		base = filepath.Join(home, "Library", "Application Support", nimbleSupportDir)
	case "windows":
		base = filepath.Join(os.Getenv("APPDATA"), nimbleSupportDir)
	default:
		base = filepath.Join(os.Getenv("XDG_DATA_HOME"), "nimble")
		if os.Getenv("XDG_DATA_HOME") == "" {
			base = filepath.Join(home, ".local", "share", "nimble")
		}
	}
	if err := os.MkdirAll(base, 0o700); err != nil {
		return "", err
	}
	return base, nil
}

// nimbleHubPort is the dedicated local Hub port for Nimble. Cline's Hub uses
// 25463 by default. The Hub's discovery record (which carries its auth token)
// is isolated by CLINE_DATA_DIR anyway, but the port must be too: a Cline
// (or upstream desktop) Hub already listening on the shared default would
// otherwise force Nimble's Hub to fail with EADDRINUSE, and Nimble must not
// attach to, repair or retire a Hub it does not own. 25467 sits beside the
// dev ports 25463/25466 in @cline/shared.
const nimbleHubPort = "25467"

// isolationEnv returns the CLINE_* env vars that point the sidecar, the CLI
// and the Hub at Nimble's own directories and port. Each subdirectory lives
// under the single Nimble support directory.
func isolationEnv(dataDir string) []string {
	return append(hubBuildEnv(buildEpochMs), []string{
		"CLINE_DIR=" + filepath.Join(dataDir, "cline"),
		"CLINE_AGENTS_HOME=" + filepath.Join(dataDir, "cline"),
		"CLINE_DATA_DIR=" + filepath.Join(dataDir, "cline", "data"),
		"CLINE_SESSION_DATA_DIR=" + filepath.Join(dataDir, "cline", "data", "sessions"),
		"CLINE_KANBAN_DATA_DIR=" + filepath.Join(dataDir, "kanban"),
		"CLINE_HUB_DISCOVERY_PATH=" + filepath.Join(dataDir, "cline", "data", "locks", "hub", "production.json"),
		"CLINE_HUB_PORT=" + nimbleHubPort,
	}...)
}

// buildEpochMs is when this app was packaged, set by package-nimble.ts through
// -ldflags. Empty in development builds.
var buildEpochMs string

// hubBuildEnv identifies this build to the Hub, which outlives the app. Nimble
// bundles the SDK from source, so without this every build looks the same and
// a new app would keep using the previous version's Hub. The id sorts after
// "source-<version>", the id of Hubs started before builds carried a time.
func hubBuildEnv(epochMs string) []string {
	if epochMs == "" {
		return nil
	}
	return []string{
		"CLINE_HUB_BUILD_ID=source-nimble-" + epochMs,
		"CLINE_HUB_BUILD_EPOCH_MS=" + epochMs,
	}
}

// telemetryEnv keeps telemetry off unless the user explicitly turns it on in
// Nimble settings (which writes the opt-in into the app's own config).
func telemetryEnv() []string {
	if strings.TrimSpace(os.Getenv("CLINE_TELEMETRY_OPT_IN")) != "" {
		return nil
	}
	return []string{
		"OTEL_TELEMETRY_ENABLED=0",
		"CLINE_TELEMETRY_OPT_OUT=1",
		"CLINE_DISABLE_TELEMETRY=1",
	}
}

const desktopActionPendingEvent = "desktop_action_pending"

var (
	actionMu      sync.Mutex
	pendingAction []DesktopAction
)

// globalApp is set once the Wails application exists so actions queued by a
// tray or menu click before the webview subscribes are still delivered.
var globalApp *application.App

// DesktopAction is a menu or tray selection delivered to the webview. Field
// names match the Tauri enum's serde output (kebab-case "type", camelCase
// "sessionId").
type DesktopAction struct {
	Type      string `json:"type"`
	SessionID string `json:"sessionId,omitempty"`
}

func queueDesktopAction(action DesktopAction) {
	actionMu.Lock()
	pendingAction = append(pendingAction, action)
	actionMu.Unlock()
	if globalApp != nil {
		globalApp.Event.Emit(desktopActionPendingEvent)
	}
}

func drainDesktopActions() []DesktopAction {
	actionMu.Lock()
	defer actionMu.Unlock()
	out := pendingAction
	pendingAction = nil
	return out
}

// trayStatusText, runningSessionsText, trayTooltipText and trayBadgeText
// mirror the Rust shell's wording exactly so the UI/menu tests stay valid.
func trayStatusText(hubHealthy bool) string {
	if hubHealthy {
		return "Status: Healthy"
	}
	return "Status: Hub Disconnected"
}

func runningSessionsText(runningSessions int) string {
	if runningSessions == 1 {
		return "1 session running"
	}
	return fmt.Sprintf("%d sessions running", runningSessions)
}

func trayTooltipText(appName string, runningSessions int) string {
	if runningSessions == 0 {
		return appName
	}
	return fmt.Sprintf("%s — %s", appName, runningSessionsText(runningSessions))
}

func trayBadgeText(runningSessions int) string {
	if runningSessions > 0 {
		return fmt.Sprintf("%d", runningSessions)
	}
	return ""
}

func windowTitleFor(version string) string {
	trimmed := strings.TrimSpace(version)
	if trimmed == "" {
		return "Nimble"
	}
	return "Nimble v" + trimmed
}
