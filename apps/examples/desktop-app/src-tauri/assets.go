package main

import "embed"

// appIcons holds the selectable macOS Dock icons copied from the upstream
// icons/app/macos assets. They are embedded so Go can swap the Dock icon at
// runtime via app.SetIcon, as the Tauri shell did.
//
//go:embed assets/icons/*.png
var appIcons embed.FS

// trayIcon is the upstream monochrome template glyph for the macOS menu bar.
//
//go:embed assets/tray-template.png
var trayIcon []byte
