"use client";

import {
	createContext,
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

/**
 * Coordinates the backdrop drift with screen changes.
 *
 * `NimbleBackdrop` renders the drifting blobs and listens for `driftNonce`.
 * `App` calls `screenKey` whenever the visible screen changes; the first
 * key only sets the baseline (no motion on launch), and later changes bump
 * the nonce so the backdrop drifts once and rests.
 */
type NimbleScreenContextValue = {
	screenKey: string;
	driftNonce: number;
	setScreenKey: (key: string) => void;
};

const NimbleScreenContext = createContext<NimbleScreenContextValue | null>(
	null,
);

export function NimbleScreenProvider({ children }: { children: ReactNode }) {
	const [screenKey, setScreenKeyState] = useState("");
	const [driftNonce, setDriftNonce] = useState(0);
	const firstRef = useRef(true);

	const setScreenKey = useCallback((key: string) => {
		setScreenKeyState((current) => {
			if (current === key) return current;
			if (firstRef.current) {
				firstRef.current = false;
				return key;
			}
			setDriftNonce((n) => n + 1);
			return key;
		});
	}, []);

	// Pause the drift animation while the window is hidden (tray / minimised).
	useEffect(() => {
		const sync = () => {
			document.documentElement.dataset.nimbleHidden = document.hidden
				? "true"
				: "false";
		};
		sync();
		document.addEventListener("visibilitychange", sync);
		return () => document.removeEventListener("visibilitychange", sync);
	}, []);

	const value = useMemo(
		() => ({ screenKey, driftNonce, setScreenKey }),
		[screenKey, driftNonce, setScreenKey],
	);

	return (
		<NimbleScreenContext.Provider value={value}>
			{children}
		</NimbleScreenContext.Provider>
	);
}

export function useNimbleScreen(): NimbleScreenContextValue {
	const context = useContext(NimbleScreenContext);
	if (!context) {
		throw new Error("useNimbleScreen must be used inside NimbleScreenProvider");
	}
	return context;
}

/**
 * Report a screen key from anywhere under the provider. Safe to call on every
 * render; `setScreenKey` ignores repeats.
 */
export function useReportNimbleScreen(key: string): void {
	const { setScreenKey } = useNimbleScreen();
	useEffect(() => {
		setScreenKey(key);
	}, [key, setScreenKey]);
}
