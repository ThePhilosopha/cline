"use client";

import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
} from "react";
import {
	applyAmbientMotion,
	applyNimbleTheme,
	DEFAULT_NIMBLE_THEME,
	type NimbleTheme,
	readStoredAmbientMotion,
	readStoredNimbleTheme,
	setStoredAmbientMotion,
	setStoredNimbleTheme,
} from "@/lib/nimble-theme";

type NimbleThemeContextValue = {
	theme: NimbleTheme;
	setTheme: (next: NimbleTheme) => void;
	/** Very slow ambient drift of the backdrop blobs ("Move the background gently"). */
	ambient: boolean;
	setAmbient: (next: boolean) => void;
};

const NimbleThemeContext = createContext<NimbleThemeContextValue | null>(null);

export function NimbleThemeProvider({ children }: { children: ReactNode }) {
	// Start from the default on both server and first client render so the
	// markup matches; the bootstrap script already put the stored theme on
	// the root element before paint, and the effect below adopts it.
	const [theme, setThemeState] = useState<NimbleTheme>(DEFAULT_NIMBLE_THEME);
	const [ambient, setAmbientState] = useState<boolean>(true);

	useEffect(() => {
		const stored = readStoredNimbleTheme();
		setThemeState(stored);
		applyNimbleTheme(stored);
		const storedAmbient = readStoredAmbientMotion();
		setAmbientState(storedAmbient);
		applyAmbientMotion(storedAmbient);
	}, []);

	const setTheme = useCallback((next: NimbleTheme) => {
		setThemeState(setStoredNimbleTheme(next));
	}, []);

	const setAmbient = useCallback((next: boolean) => {
		setAmbientState(setStoredAmbientMotion(next));
	}, []);

	const value = useMemo(
		() => ({ theme, setTheme, ambient, setAmbient }),
		[theme, setTheme, ambient, setAmbient],
	);

	return (
		<NimbleThemeContext.Provider value={value}>
			{children}
		</NimbleThemeContext.Provider>
	);
}

export function useNimbleTheme(): NimbleThemeContextValue {
	const context = useContext(NimbleThemeContext);
	if (!context) {
		throw new Error("useNimbleTheme must be used inside NimbleThemeProvider");
	}
	return context;
}
