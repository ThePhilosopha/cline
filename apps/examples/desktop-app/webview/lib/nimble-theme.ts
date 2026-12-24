/**
 * Nimble appearance themes and backdrop motion.
 *
 * Each theme is one complete palette (backdrop tint, three blob colours and
 * the accent). There is no light/dark switch in Nimble: the theme replaces
 * both. The values live in `styles/nimble.css` under
 * `html[data-nimble-theme="..."]`; this module only stores the choice and
 * keeps the document attribute in sync.
 */
export const NIMBLE_THEME_STORAGE_KEY = "nimble.theme.v1";

export const NIMBLE_THEMES = ["indigo", "teal", "violet", "amber"] as const;

export type NimbleTheme = (typeof NIMBLE_THEMES)[number];

export const DEFAULT_NIMBLE_THEME: NimbleTheme = "indigo";

/** Slow ambient drift of the background blobs. See DESIGN.md §6. */
export const NIMBLE_AMBIENT_STORAGE_KEY = "nimble.backdrop.motion.v1";

export function isNimbleTheme(value: unknown): value is NimbleTheme {
	return (
		typeof value === "string" &&
		(NIMBLE_THEMES as readonly string[]).includes(value)
	);
}

export function readStoredNimbleTheme(): NimbleTheme {
	try {
		const stored = window.localStorage.getItem(NIMBLE_THEME_STORAGE_KEY);
		if (isNimbleTheme(stored)) return stored;
	} catch {
		// Private/embedded contexts can deny localStorage; fall back to default.
	}
	return DEFAULT_NIMBLE_THEME;
}

export function applyNimbleTheme(theme: NimbleTheme): NimbleTheme {
	document.documentElement.dataset.nimbleTheme = theme;
	return theme;
}

export function setStoredNimbleTheme(theme: NimbleTheme): NimbleTheme {
	try {
		window.localStorage.setItem(NIMBLE_THEME_STORAGE_KEY, theme);
	} catch {
		// Ignore storage failures; the in-memory theme still applies.
	}
	return applyNimbleTheme(theme);
}

/** Reduced motion is always respected: ambient default is off when requested. */
export function defaultAmbientMotion(): boolean {
	try {
		return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	} catch {
		return true;
	}
}

export function readStoredAmbientMotion(): boolean {
	try {
		const stored = window.localStorage.getItem(NIMBLE_AMBIENT_STORAGE_KEY);
		if (stored === "on") return true;
		if (stored === "off") return false;
	} catch {
		// Fall through to the reduced-motion default.
	}
	return defaultAmbientMotion();
}

export function applyAmbientMotion(enabled: boolean): boolean {
	document.documentElement.dataset.nimbleAmbient = enabled ? "on" : "off";
	return enabled;
}

export function setStoredAmbientMotion(enabled: boolean): boolean {
	try {
		window.localStorage.setItem(
			NIMBLE_AMBIENT_STORAGE_KEY,
			enabled ? "on" : "off",
		);
	} catch {
		// Ignore storage failures; the in-memory choice still applies.
	}
	return applyAmbientMotion(enabled);
}

/**
 * Runs from the document head before first paint so the stored theme and
 * ambient choice are on the root element when the first stylesheet resolves.
 * Keep self-contained.
 */
export const NIMBLE_THEME_BOOTSTRAP_SCRIPT = `(() => {
	var root = document.documentElement;
	var theme = ${JSON.stringify(DEFAULT_NIMBLE_THEME)};
	try {
		var stored = window.localStorage.getItem(${JSON.stringify(NIMBLE_THEME_STORAGE_KEY)});
		if (stored === "indigo" || stored === "teal" || stored === "violet" || stored === "amber") {
			theme = stored;
		}
	} catch (e) {}
	root.dataset.nimbleTheme = theme;
	var ambient = true;
	try {
		ambient = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
		var saved = window.localStorage.getItem(${JSON.stringify(NIMBLE_AMBIENT_STORAGE_KEY)});
		if (saved === "on") ambient = true;
		if (saved === "off") ambient = false;
	} catch (e) {}
	root.dataset.nimbleAmbient = ambient ? "on" : "off";
})();`;
