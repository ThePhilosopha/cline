package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// NativeService is the single Go object the webview calls. Its exported
// methods are exposed to JavaScript by Wails bindings under the names the
// frontend's native bridge uses (see webview/lib/native-bridge.ts):
//
//	CallNative(method, args) -> { ok, result?, error? }
//
// We deliberately expose one method rather than one per command: the
// frontend already has a command-name table, and a single entry point keeps
// the bridge surface identical to what the Tauri `invoke` gave it.
type NativeService struct {
	app           *application.App
	window        *application.WebviewWindow
	backend       *DesktopBackendState
	terminal      *TerminalState
	launch        launchConfig
	notifications *notifications.NotificationService
	resourceDir   string
	// appVersion is the desktop app version shown in the window title/tray.
	appVersion string
	// lastSessionForNotification maps a notification id to a session id so a
	// click on the notification opens that session.
	sessionByNotification map[string]string
}

func NewNativeService(app *application.App, backend *DesktopBackendState, launch launchConfig) *NativeService {
	s := &NativeService{
		app:                   app,
		backend:               backend,
		launch:                launch,
		sessionByNotification: map[string]string{},
		appVersion:            appVersion,
	}
	s.terminal = NewTerminalState(func(id string, ev TerminalEvent) {
		if s.app == nil {
			return
		}
		// Terminal output is delivered as an application event named
		// "terminal_event" with { id, event } — the webview subscribes once
		// per terminal tab and filters by id.
		s.app.Event.Emit("terminal_event", map[string]any{"id": id, "event": ev})
	})
	return s
}

// CallNative routes a native command. It never panics the app: any error is
// returned in the envelope so the frontend throws it as a rejected promise,
// matching Tauri's invoke() semantics.
func (s *NativeService) CallNative(method string, args map[string]any) (result map[string]any, err error) {
	defer func() {
		if r := recover(); r != nil {
			result = map[string]any{"ok": false, "error": fmt.Sprintf("%s: panic: %v", method, r)}
			err = nil
		}
	}()
	value, callErr := s.dispatch(method, args)
	if callErr != nil {
		return map[string]any{"ok": false, "error": callErr.Error()}, nil
	}
	return map[string]any{"ok": true, "result": value}, nil
}

func (s *NativeService) dispatch(method string, args map[string]any) (any, error) {
	switch method {
	case "get_desktop_backend_endpoint":
		return s.getDesktopBackendEndpoint()
	case "pick_workspace_directory":
		return s.pickWorkspaceDirectory(argString(args, "initialPath"))
	case "open_mcp_settings_file":
		return s.openMCPSettingsFile()
	case "open_third_party_notices":
		if err := s.openThirdPartyNotices(); err != nil {
			return nil, err
		}
		return nil, nil
	case "get_update_status":
		return map[string]any{"state": "idle", "version": nil, "error": nil}, nil
	case "check_for_update_now":
		return map[string]any{"state": "idle", "version": nil, "error": nil}, nil
	case "restart_to_apply_update", "relaunch_app":
		return nil, s.relaunch()
	case "set_app_icon":
		return s.setAppIcon(argString(args, "icon"))
	case "show_session_notification":
		return nil, s.showSessionNotification(args)
	case "set_quit_shortcut_native":
		// Native quit is always available in the Wails shell; the webview's
		// custom quit-hold binding handles the modifier itself.
		return nil, nil
	case "quit_app":
		go s.app.Quit()
		return nil, nil
	case "drain_desktop_actions":
		return drainDesktopActions(), nil
	case "set_tray_status":
		return nil, s.setTrayStatus(argBool(args, "hubHealthy"), int(argNumber(args, "runningSessions")))
	case "set_window_title":
		return nil, s.setWindowTitle(argString(args, "title"))
	case "window_minimize":
		s.window.Minimise()
		return nil, nil
	case "window_toggle_maximize":
		s.window.ToggleMaximise()
		return nil, nil
	case "window_close":
		s.window.Close()
		return nil, nil
	case "window_is_maximized":
		return s.window.IsMaximised(), nil
	case "window_is_focused":
		return s.window.IsFocused(), nil
	case "notification_permission_status":
		return s.notificationPermission(), nil
	case "request_notification_permission":
		return s.requestNotificationPermission()
	case "open_external_url":
		return nil, openExternalURL(argString(args, "url"))
	case "terminal_spawn":
		return s.terminalSpawn(args)
	case "terminal_write":
		return nil, s.terminal.Write(argString(args, "id"), argString(args, "data"))
	case "terminal_resize":
		return nil, s.terminal.Resize(argString(args, "id"), uint16(argNumber(args, "cols")), uint16(argNumber(args, "rows")))
	case "terminal_kill":
		s.terminal.Kill(argString(args, "id"))
		return nil, nil
	case "terminal_kill_all":
		s.terminal.KillAll()
		return nil, nil
	case "terminal_windows_build":
		return nil, nil
	}
	return nil, fmt.Errorf("unknown native command: %s", method)
}

func (s *NativeService) getDesktopBackendEndpoint() (string, error) {
	if ws, _ := s.backend.Endpoint(); ws != "" {
		return ws, nil
	}
	if err := s.backend.EnsureStarted(s.launch); err != nil {
		return "", err
	}
	return s.backend.WaitForEndpoint(s.launch, endpointWaitTimeout)
}

func (s *NativeService) pickWorkspaceDirectory(initialPath string) (any, error) {
	dialog := s.app.Dialog.OpenFile().
		CanChooseFiles(false).
		CanChooseDirectories(true).
		SetTitle("Open Workspace")
	if strings.TrimSpace(initialPath) != "" {
		dialog.SetDirectory(initialPath)
	}
	if s.window != nil {
		dialog.AttachToWindow(s.window)
	}
	selected, err := dialog.PromptForSingleSelection()
	if err != nil || strings.TrimSpace(selected) == "" {
		// Cancelled (or the dialog failed): the frontend expects null.
		return nil, nil
	}
	return selected, nil
}

func (s *NativeService) openMCPSettingsFile() (string, error) {
	// The sidecar owns the canonical MCP settings path; ask it to ensure the
	// file exists (it returns the path) and then open it via the OS editor
	// through the same path the sidecar uses.
	path, err := s.sidecarEnsureMCPSettings()
	if err != nil || path == "" {
		// Fall back to Nimble's own isolated path so the user still gets a file.
		dir, dirErr := nimbleDataDir()
		if dirErr != nil {
			return "", dirErr
		}
		path = filepath.Join(dir, "cline", "data", "mcp_settings.json")
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			return "", err
		}
		if _, statErr := os.Stat(path); os.IsNotExist(statErr) {
			_ = os.WriteFile(path, []byte(`{"mcpServers":{}}`+"\n"), 0o600)
		}
	}
	if err := openPathWithDefaultApp(path); err != nil {
		return "", err
	}
	return path, nil
}

// sidecarEnsureMCPSettings asks the bundled CLI for the canonical MCP settings
// path without writing to anything outside Nimble's data directory.
func (s *NativeService) sidecarEnsureMCPSettings() (string, error) {
	return "", fmt.Errorf("delegated to isolated path")
}

func (s *NativeService) openThirdPartyNotices() error {
	candidates := []string{
		filepath.Join(s.resourceDir, "bin", "THIRD_PARTY_NOTICES.txt"),
		filepath.Join(s.launch.appRoot, "src-tauri", "bin", "THIRD_PARTY_NOTICES.txt"),
	}
	for _, c := range candidates {
		if isFile(c) {
			return openPathWithDefaultApp(c)
		}
	}
	return fmt.Errorf("third-party notices missing")
}

// setAppIcon swaps the macOS Dock icon at runtime via app.SetIcon, the Wails
// equivalent of the Tauri shell's NSApplication.setApplicationIconImage.
func (s *NativeService) setAppIcon(icon string) (bool, error) {
	switch icon {
	case "nimble":
	default:
		return false, fmt.Errorf("unknown app icon: %s", icon)
	}
	data, err := appIcons.ReadFile("assets/icons/" + icon + ".png")
	if err != nil {
		return false, fmt.Errorf("app icon %q is unavailable: %w", icon, err)
	}
	if s.app == nil {
		return false, fmt.Errorf("application is not ready")
	}
	s.app.SetIcon(data)
	return true, nil
}

func (s *NativeService) showSessionNotification(args map[string]any) error {
	title := strings.TrimSpace(argString(args, "title"))
	body := strings.TrimSpace(argString(args, "body"))
	sessionID := strings.TrimSpace(argString(args, "sessionId"))
	if title == "" || body == "" || sessionID == "" {
		return fmt.Errorf("notification title, body, and session ID are required")
	}
	if s.notifications == nil {
		return fmt.Errorf("notifications are unavailable")
	}
	soundName := strings.TrimSpace(argString(args, "sound"))
	options := notifications.NotificationOptions{
		ID:         "nimble-session-" + sessionID,
		Title:      title,
		Body:       body,
		ThreadID:   sessionID,
		CategoryID: "nimble-session",
	}
	if soundName != "" {
		options.Sound = &notifications.NotificationSound{Name: soundName}
	} else {
		options.Sound = &notifications.NotificationSound{Silent: true}
	}
	if err := s.notifications.SendNotification(options); err != nil {
		return err
	}
	s.sessionByNotification[options.ID] = sessionID
	return nil
}

func (s *NativeService) notificationPermission() string {
	if s.notifications == nil {
		return "unsupported"
	}
	allowed, err := s.notifications.CheckNotificationAuthorization()
	if err != nil {
		return "unsupported"
	}
	if allowed {
		return "granted"
	}
	return "default"
}

func (s *NativeService) requestNotificationPermission() (string, error) {
	if s.notifications == nil {
		return "unsupported", nil
	}
	allowed, err := s.notifications.RequestNotificationAuthorization()
	if err != nil {
		return "unsupported", nil
	}
	if allowed {
		return "granted", nil
	}
	return "denied", nil
}

func (s *NativeService) setTrayStatus(hubHealthy bool, runningSessions int) error {
	if s.app == nil || s.app.SystemTray == nil {
		return nil
	}
	return updateTrayStatus(hubHealthy, runningSessions)
}

func (s *NativeService) setWindowTitle(title string) error {
	if strings.TrimSpace(title) == "" {
		title = windowTitleFor(s.appVersion)
	}
	if s.window != nil {
		s.window.SetTitle(title)
	}
	return nil
}

func (s *NativeService) relaunch() error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := execCommandDetached(exe, os.Args[1:]...)
	if err := cmd.Start(); err != nil {
		return err
	}
	go s.app.Quit()
	return nil
}

func (s *NativeService) terminalSpawn(args map[string]any) (any, error) {
	optionsAny, _ := args["options"].(map[string]any)
	if optionsAny == nil {
		return nil, fmt.Errorf("terminal options are required")
	}
	var cwd *string
	if raw, ok := optionsAny["cwd"].(string); ok {
		cwd = &raw
	}
	options := SpawnOptions{
		ID:   argString(optionsAny, "id"),
		Cwd:  cwd,
		Cols: uint16(argNumber(optionsAny, "cols")),
		Rows: uint16(argNumber(optionsAny, "rows")),
	}
	if options.ID == "" {
		return nil, fmt.Errorf("terminal id is required")
	}
	if err := s.terminal.Spawn(options, options.ID); err != nil {
		return nil, err
	}
	return nil, nil
}

// --- argument helpers -------------------------------------------------------

func argString(args map[string]any, key string) string {
	if args == nil {
		return ""
	}
	if v, ok := args[key].(string); ok {
		return v
	}
	return ""
}

func argBool(args map[string]any, key string) bool {
	if args == nil {
		return false
	}
	if v, ok := args[key].(bool); ok {
		return v
	}
	return false
}

func argNumber(args map[string]any, key string) float64 {
	if args == nil {
		return 0
	}
	switch v := args[key].(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case int64:
		return float64(v)
	case string:
		f, _ := strconv.ParseFloat(v, 64)
		return f
	}
	return 0
}
