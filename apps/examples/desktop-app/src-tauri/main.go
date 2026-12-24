package main

import (
	"embed"
	"io/fs"
	"log"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// The Next.js export (webview/out) is copied to src-tauri/out before
// `go build`, so the exported UI is embedded in the app binary. In development
// the Wails asset server proxies to `bun run dev:web` on :3125 instead
// (FRONTEND_DEVSERVER_URL).
//
//go:embed all:out
var webAssets embed.FS

// appVersion is injected at build time. It is the desktop app version.
var appVersion = "0.1.0"

func isDarwin() bool { return runtime.GOOS == "darwin" }

func main() {
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)
	launchCwd, err := os.Getwd()
	if err != nil {
		launchCwd = "."
	}
	workspace := resolveWorkspaceRoot(launchCwd)
	dev := os.Getenv("NIMBLE_DEV") == "1"
	resourceDir := resolveResourceDir()

	dataDir, err := nimbleDataDir()
	if err != nil {
		log.Fatalf("cannot create Nimble data directory: %v", err)
	}

	launch := launchConfig{
		appRoot:     resolveAppRoot(dev),
		resourceDir: resourceDir,
		workspace:   workspace,
		dev:         dev,
		env:         append(isolationEnv(dataDir), telemetryEnv()...),
	}

	backend := &DesktopBackendState{}
	var notif *notifications.NotificationService
	if inAppBundle() {
		// UserNotifications raises when the process is not inside a bundle,
		// so a bare `go run` / dev binary simply runs without notifications.
		notif = notifications.New()
	}

	var app *application.App
	var window *application.WebviewWindow
	var service *NativeService

	logLevel := slog.LevelInfo
	if dev {
		// Dev logs the asset proxy and binding traffic to the terminal.
		logLevel = slog.LevelDebug
	}
	app = application.New(application.Options{
		Name:        "Nimble",
		Description: "Nimble — an AI desktop assistant.",
		LogLevel:    logLevel,
		Services:    appServices(notif, func() *NativeService { return service }),
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "com.nimble.app",
			OnSecondInstanceLaunch: func(_ application.SecondInstanceData) {
				if window != nil {
					window.Show()
					window.Restore()
					window.Focus()
				}
			},
		},
		Assets: application.AssetOptions{
			Handler: assetHandler(),
		},
		Mac: application.MacOptions{
			// Closing the window hides it; the app stays alive in the tray,
			// as the Tauri shell did.
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		OnShutdown: func() {
			backend.Stop()
			if service != nil && service.terminal != nil {
				service.terminal.KillAll()
			}
		},
	})
	globalApp = app

	service = NewNativeService(app, backend, launch)
	service.resourceDir = resourceDir
	service.notifications = notif

	window = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:   "main",
		Title:  "Nimble",
		Width:  1500,
		Height: 980,
		URL:    "/",
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHiddenInset,
			// Tauri's overlay title bar with a hidden title: web content
			// extends under the traffic lights. 51px matches the app's
			// --window-title-bar-height (3rem).
			InvisibleTitleBarHeight: 51,
		},
		BackgroundColour: application.NewRGB(9, 9, 11),
		DevToolsEnabled:  dev,
	})
	service.window = window

	// Closing the window hides it to the tray; only Quit exits the app.
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		window.Hide()
		e.Cancel()
	})

	setupMacMenu(app, service)
	setupTray(app, service)
	if notif != nil {
		registerNotificationCategory(notif)
		notif.OnNotificationResponse(func(result notifications.NotificationResult) {
			if result.Error != nil {
				return
			}
			// Clicking the notification (default action) opens its session.
			id := result.Response.ID
			if id == "" {
				return
			}
			sessionID := strings.TrimPrefix(id, "nimble-session-")
			if sessionID != "" && sessionID != id {
				queueDesktopAction(DesktopAction{Type: "open-session", SessionID: sessionID})
			}
			if window != nil {
				window.Show()
				window.Restore()
				window.Focus()
			}
		})
	}

	// Start the sidecar alongside the window; a failure is logged and retried
	// by the webview's endpoint command.
	go func() {
		if err := backend.EnsureStarted(launch); err != nil {
			log.Printf("[desktop-backend] startup failed: %v", err)
			return
		}
		// The health loop keeps a crashed child alive; it never blocks startup.
		go backend.HealthLoop(launch, nil)
	}()

	if err := app.Run(); err != nil {
		log.Fatalf("Nimble failed to run: %v", err)
	}
}

// inAppBundle reports whether the executable sits inside a .app bundle.
func inAppBundle() bool {
	exe, err := os.Executable()
	if err != nil {
		return false
	}
	return strings.Contains(filepath.ToSlash(exe), ".app/Contents/MacOS/")
}

// appServices lists the Go objects bound to the webview. The notifications
// service is only registered when it exists (see inAppBundle).
func appServices(notif *notifications.NotificationService, get func() *NativeService) []application.Service {
	services := []application.Service{
		application.NewService(&applicationService{get: get}),
	}
	if notif != nil {
		services = append(services, application.NewService(notif))
	}
	return services
}

func registerNotificationCategory(notif *notifications.NotificationService) {
	_ = notif.RegisterNotificationCategory(notifications.NotificationCategory{
		ID: "nimble-session",
		Actions: []notifications.NotificationAction{
			{ID: "open", Title: "Open"},
		},
	})
}

// resolveResourceDir returns Contents/Resources for a packaged .app, or ""
// when running from a source checkout.
func resolveResourceDir() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	// Nimble.app/Contents/MacOS/Nimble -> Contents/Resources
	contents := filepath.Dir(filepath.Dir(exe))
	if filepath.Base(contents) == "Contents" {
		return filepath.Join(contents, "Resources")
	}
	return ""
}

// resolveAppRoot returns the desktop-app directory in a source checkout.
func resolveAppRoot(dev bool) string {
	if !dev {
		return ""
	}
	if root := os.Getenv("NIMBLE_APP_ROOT"); root != "" {
		return root
	}
	cwd, _ := os.Getwd()
	if isFile(filepath.Join(cwd, "sidecar", "index.ts")) {
		return cwd
	}
	return ""
}

// assetHandler serves the embedded Next.js export. Wails' dev asset server
// proxies to FRONTEND_DEVSERVER_URL before this handler runs, so the same
// handler works in both modes.
func assetHandler() http.Handler {
	return application.AssetFileServerFS(mustSubFS(webAssets, "out"))
}

func mustSubFS(fsys fs.FS, dir string) fs.FS {
	sub, err := fs.Sub(fsys, dir)
	if err != nil {
		log.Fatalf("embedded assets missing %q: %v", dir, err)
	}
	return sub
}

// applicationService is what Wails binds. It is a tiny shim so the actual
// service can be constructed after the app exists. CallNative returns the
// {ok, result?, error?} envelope the frontend bridge expects; the frontend
// unwraps it and throws on error.
type applicationService struct {
	get func() *NativeService
}

func (a *applicationService) CallNative(method string, args map[string]any) map[string]any {
	result, _ := a.get().CallNative(method, args)
	return result
}

// execCommandDetached is a seam for tests and relaunch.
func execCommandDetached(name string, args ...string) *exec.Cmd {
	return exec.Command(name, args...)
}
