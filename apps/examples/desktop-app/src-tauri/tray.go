package main

import (
	"runtime"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// The tray mirrors the Tauri shell's menu: an app version line, a status
// line, "New Session", a running-sessions count, "Settings" and "Quit".
// Update items are intentionally absent: Nimble has no update feed of its
// own and must never install a Cline release over itself.
type trayState struct {
	mu              sync.Mutex
	status          *application.MenuItem
	runningSessions *application.MenuItem
	tray            *application.SystemTray
	hubHealthy      bool
	appName         string
	sessionCount    int
}

var globalTray *trayState

func setupTray(app *application.App, service *NativeService) {
	if len(trayIcon) == 0 {
		return
	}
	tray := app.SystemTray.New()
	tray.SetTooltip(trayTooltipText("Nimble", 0))
	if runtime.GOOS == "darwin" {
		// Template mode lets macOS tint the glyph for the menu-bar appearance.
		tray.SetTemplateIcon(trayIcon)
	} else {
		tray.SetIcon(trayIcon)
	}

	menu := app.NewMenu()
	menu.Add("Nimble v" + appVersion).SetEnabled(false)
	status := menu.Add(trayStatusText(true)).SetEnabled(false)
	menu.AddSeparator()
	menu.Add("New Session").OnClick(func(_ *application.Context) {
		queueDesktopAction(DesktopAction{Type: "new-session"})
	})
	running := menu.Add(runningSessionsText(0)).SetEnabled(false)
	menu.AddSeparator()
	menu.Add("Settings").OnClick(func(_ *application.Context) {
		queueDesktopAction(DesktopAction{Type: "open-settings"})
	})
	menu.AddSeparator()
	menu.Add("Quit").OnClick(func(_ *application.Context) {
		go app.Quit()
	})

	tray.SetMenu(menu)
	tray.OnClick(func() {
		if service != nil && service.window != nil {
			service.window.Show()
			service.window.Restore()
			service.window.Focus()
		}
	})

	globalTray = &trayState{
		status:          status,
		runningSessions: running,
		tray:            tray,
		hubHealthy:      true,
		appName:         "Nimble",
	}
}

// updateTrayStatus is called from the webview's 5-second poll.
func updateTrayStatus(hubHealthy bool, runningSessions int) error {
	if globalTray == nil {
		return nil
	}
	globalTray.mu.Lock()
	defer globalTray.mu.Unlock()
	globalTray.hubHealthy = hubHealthy
	globalTray.sessionCount = runningSessions
	globalTray.status.SetLabel(trayStatusText(hubHealthy))
	globalTray.runningSessions.SetLabel(runningSessionsText(runningSessions))
	if globalTray.tray != nil {
		globalTray.tray.SetTooltip(trayTooltipText(globalTray.appName, runningSessions))
		// The macOS menu-bar title doubles as the running-session badge, as
		// the Tauri shell did with tray.set_title.
		globalTray.tray.SetLabel(trayBadgeText(runningSessions))
	}
	return nil
}
