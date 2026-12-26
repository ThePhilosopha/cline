/**
 * Native shell bridge for the Nimble (Wails) desktop app.
 *
 * The Tauri shell exposed `invoke()` from `@tauri-apps/api/core`, window
 * controls from `@tauri-apps/api/window`, events from `@tauri-apps/api/event`,
 * and notification permission from `@tauri-apps/plugin-notification`.
 * Nimble replaces those with a single Go method, `CallNative(method, args)`,
 * bound through the Wails runtime (`@wailsio/runtime`'s `Call.ByName`), plus
 * Wails events. Everything else in the frontend stays as it was.
 *
 * This module is the ONLY place that knows about Wails. The handful of files
 * that used Tauri import from here instead.
 */
import { Call, Events } from "@wailsio/runtime";

/**
 * True when the page runs inside the Wails/Nimble shell.
 *
 * Detected from the document origin, not from `window._wails`: importing
 * `@wailsio/runtime` in a browser/jsdom test also defines `_wails.invoke`
 * (the runtime's own browser fallback), so the global cannot tell a real
 * shell from a test page. Wails' macOS webview loads `wails://localhost`,
 * and its Windows/Linux webviews `http(s)://wails.localhost`.
 */
export function isNativeShellAvailable(): boolean {
	if (typeof window === "undefined" || !window.location) return false;
	const { protocol, hostname } = window.location;
	return protocol === "wails:" || hostname === "wails.localhost";
}

type NativeEnvelope = {
	ok: boolean;
	result?: unknown;
	error?: string;
};

let callNativeBound:
	| ((method: string, args?: Record<string, unknown>) => Promise<unknown>)
	| null = null;

function callNative(
	method: string,
	args?: Record<string, unknown>,
): Promise<unknown> {
	// Wails binds the Go service as `<go package>.<Type>.<Method>`. The shell
	// is package main, so the package segment is "main".
	callNativeBound ??= (m, a) =>
		Call.ByName("main.applicationService.CallNative", m, a ?? null);
	return callNativeBound(method, args);
}

/**
 * Invokes a native command and resolves with its result. Mirrors the Tauri
 * `invoke(command, args)` contract: a non-ok envelope rejects with an Error
 * carrying the Go error text, so existing error handling keeps working.
 */
export async function invoke<T>(
	command: string,
	args?: Record<string, unknown>,
): Promise<T> {
	const envelope = (await callNative(command, args)) as NativeEnvelope | null;
	if (!envelope || typeof envelope !== "object") {
		throw new Error(`Native command ${command} returned no result`);
	}
	if (!envelope.ok) {
		throw new Error(envelope.error || `Native command ${command} failed`);
	}
	return envelope.result as T;
}

/** Subscribe to a shell event. Returns an unsubscribe function. */
export function listen<T>(
	name: string,
	handler: (payload: T) => void,
): () => void {
	return Events.On(name, (event) => {
		handler((event.data ?? null) as T);
	});
}

/** Native window actions used by the custom title bar (Windows/Linux). */
export const nativeWindow = {
	minimize: () => invoke<void>("window_minimize"),
	toggleMaximize: () => invoke<void>("window_toggle_maximize"),
	close: () => invoke<void>("window_close"),
	isMaximized: () => invoke<boolean>("window_is_maximized"),
	setTitle: (title: string) => invoke<void>("set_window_title", { title }),
};

/** Shell focus state, used by desktop notifications to suppress them. */
export async function isWindowFocused(): Promise<boolean> {
	try {
		return await invoke<boolean>("window_is_focused");
	} catch {
		return typeof document !== "undefined" && document.hasFocus();
	}
}

/** Notification permission as the shell reports it. */
export async function notificationPermissionStatus(): Promise<
	NotificationPermission | "unsupported"
> {
	try {
		return await invoke<NotificationPermission>(
			"notification_permission_status",
		);
	} catch {
		return "unsupported";
	}
}

export async function requestNotificationPermissionNative(): Promise<
	NotificationPermission | "unsupported"
> {
	try {
		return await invoke<NotificationPermission>(
			"request_notification_permission",
		);
	} catch {
		return "unsupported";
	}
}
