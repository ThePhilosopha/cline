package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
)

// setupMacMenu builds the application menu. The Tauri shell added
// "Keybindings…" (to the app menu and Help), "Export Diagnostics…" and zoom
// items to View on top of the default macOS menu; the same items are queued as
// DesktopActions so the webview's existing handlers do the work.
func setupMacMenu(app *application.App, service *NativeService) {
	menu := app.NewMenu()
	if !isDarwin() {
		// Other platforms get a minimal menu for now; Windows/Linux parity is
		// a later milestone.
		menu.AddRole(application.FileMenu)
		menu.AddRole(application.EditMenu)
		menu.AddRole(application.ViewMenu)
		menu.AddRole(application.WindowMenu)
		menu.AddRole(application.HelpMenu)
		app.Menu.Set(menu)
		return
	}

	// The default macOS application menu: About, Services, Hide, Quit.
	menu.AddRole(application.AppMenu)
	menu.AddRole(application.EditMenu)
	menu.AddRole(application.ViewMenu)
	menu.AddRole(application.WindowMenu)
	menu.AddRole(application.HelpMenu)

	// "Keybindings…" below About in the application menu, and in Help beside
	// "Export Diagnostics…", matching the Tauri shell.
	if appMenuItem := menu.FindByRole(application.AppMenu); appMenuItem != nil {
		if appMenu := appMenuItem.GetSubmenu(); appMenu != nil {
			appMenu.AddSeparator()
			appMenu.Add("Keybindings…").OnClick(func(_ *application.Context) {
				queueDesktopAction(DesktopAction{Type: "open-keybindings"})
			})
		}
	}

	if viewItem := menu.FindByRole(application.ViewMenu); viewItem != nil {
		if viewMenu := viewItem.GetSubmenu(); viewMenu != nil {
			viewMenu.Add("Zoom In").SetAccelerator("CmdOrCtrl+=").OnClick(func(_ *application.Context) {
				queueDesktopAction(DesktopAction{Type: "zoom-in"})
			})
			viewMenu.Add("Zoom Out").SetAccelerator("CmdOrCtrl+-").OnClick(func(_ *application.Context) {
				queueDesktopAction(DesktopAction{Type: "zoom-out"})
			})
			viewMenu.Add("Actual Size").SetAccelerator("CmdOrCtrl+0").OnClick(func(_ *application.Context) {
				queueDesktopAction(DesktopAction{Type: "zoom-reset"})
			})
		}
	}

	if helpItem := menu.FindByRole(application.HelpMenu); helpItem != nil {
		if helpMenu := helpItem.GetSubmenu(); helpMenu != nil {
			helpMenu.Add("Keybindings…").OnClick(func(_ *application.Context) {
				queueDesktopAction(DesktopAction{Type: "open-keybindings"})
			})
			helpMenu.Add("Export Diagnostics…").OnClick(func(_ *application.Context) {
				queueDesktopAction(DesktopAction{Type: "export-diagnostics"})
			})
		}
	}

	app.Menu.Set(menu)
}
