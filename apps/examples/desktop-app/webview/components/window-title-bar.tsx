"use client";

import { Minus, Square, X } from "lucide-react";
import {
	createContext,
	type CSSProperties,
	type ReactNode,
	useContext,
	useEffect,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { isTauriAvailable } from "@/lib/desktop-client";
import { listen, nativeWindow } from "@/lib/native-bridge";
import { cn } from "@/lib/utils";

/**
 * The Wails runtime starts a native window drag from any element whose
 * computed --wails-draggable is "drag" (the Tauri shell used the
 * data-tauri-drag-region attribute instead). The attribute is kept for the
 * existing tests; the custom property is what moves the window.
 */
const DRAG_REGION_STYLE = {
	"--wails-draggable": "drag",
} as CSSProperties;

type WindowTitleBarContextValue = {
	contentEnabled: boolean;
	portalTarget: HTMLDivElement | null;
	setPortalTarget: (target: HTMLDivElement | null) => void;
};

const WindowTitleBarContext = createContext<WindowTitleBarContextValue | null>(
	null,
);

/**
 * Keeps title-bar content mounted while shell views change.
 */
export function WindowTitleBarProvider({
	children,
	contentEnabled = true,
}: {
	children: ReactNode;
	contentEnabled?: boolean;
}) {
	const [portalTarget, setPortalTarget] = useState<HTMLDivElement | null>(null);

	return (
		<WindowTitleBarContext.Provider
			value={{ contentEnabled, portalTarget, setPortalTarget }}
		>
			{children}
			<WindowControls />
		</WindowTitleBarContext.Provider>
	);
}

function isWindowsDesktop(): boolean {
	return (
		isTauriAvailable() &&
		typeof navigator !== "undefined" &&
		/Windows/i.test(navigator.userAgent)
	);
}

/** Native window actions for the borderless Windows frame. */
export function WindowControls() {
	const [isWindows, setIsWindows] = useState(false);
	const [isMaximized, setIsMaximized] = useState(false);

	useEffect(() => {
		if (!isWindowsDesktop()) {
			return;
		}
		setIsWindows(true);
		document.documentElement.dataset.windowsCustomTitlebar = "";
		void nativeWindow.isMaximized().then(setIsMaximized);
		// Wails reports maximise/restore as window events; re-read the state
		// on any change rather than trusting the event payload.
		const stop = listen("window:resize", () => {
			void nativeWindow.isMaximized().then(setIsMaximized);
		});
		return () => {
			delete document.documentElement.dataset.windowsCustomTitlebar;
			stop();
		};
	}, []);

	if (!isWindows) {
		return null;
	}

	return (
		<div
			className="pointer-events-auto fixed top-0 right-0 z-[110] flex h-(--window-title-bar-height) bg-background"
			data-slot="window-controls"
			onPointerDownCapture={(event) => {
				// Caption actions stay above app overlays, even when a modal disables
				// body pointer events. Keep its focus and outside-click state unchanged.
				event.preventDefault();
				event.stopPropagation();
			}}
		>
			<button
				aria-label="Minimize"
				className="flex w-12 items-center justify-center text-foreground hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
				onClick={() => void nativeWindow.minimize()}
				type="button"
			>
				<Minus aria-hidden="true" className="size-4" strokeWidth={1.5} />
			</button>
			<button
				aria-label={isMaximized ? "Restore" : "Maximize"}
				className="flex w-12 items-center justify-center text-foreground hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
				onClick={() => void nativeWindow.toggleMaximize()}
				type="button"
			>
				{isMaximized ? (
					<span aria-hidden="true" className="relative size-3.5">
						<span className="absolute top-0 right-0 size-2.5 border border-current" />
						<span className="absolute bottom-0 left-0 size-2.5 border border-current bg-background" />
					</span>
				) : (
					<Square aria-hidden="true" className="size-3.5" strokeWidth={1.5} />
				)}
			</button>
			<button
				aria-label="Close"
				className="flex w-12 items-center justify-center text-foreground hover:bg-red-600 hover:text-white focus-visible:bg-red-600 focus-visible:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
				onClick={() => void nativeWindow.close()}
				type="button"
			>
				<X aria-hidden="true" className="size-4" strokeWidth={1.5} />
			</button>
		</div>
	);
}

/**
 * Reserves the native title-bar row at the shell boundary. The normal app
 * shell hosts projected controls; full-screen shell overlays only need the
 * draggable surface.
 */
export function WindowTitleBar({
	className,
	hostContent = true,
}: {
	className?: string;
	hostContent?: boolean;
}) {
	const context = useContext(WindowTitleBarContext);
	if (!context) {
		throw new Error(
			"WindowTitleBar must be used within WindowTitleBarProvider.",
		);
	}

	return (
		<div
			className={cn(
				"isolate h-(--window-title-bar-height) shrink-0",
				className,
			)}
			data-slot="window-title-bar"
			data-tauri-drag-region="deep"
			style={DRAG_REGION_STYLE}
		>
			{hostContent ? (
				<div
					aria-hidden={context.contentEnabled ? undefined : true}
					className="h-full min-w-0"
					data-slot="window-title-bar-content-host"
					hidden={!context.contentEnabled}
					inert={context.contentEnabled ? undefined : true}
					ref={context.setPortalTarget}
				/>
			) : null}
		</div>
	);
}

/** Projects page-owned controls into the persistent shell title bar. */
export function WindowTitleBarContent({ children }: { children: ReactNode }) {
	const context = useContext(WindowTitleBarContext);
	if (!context) {
		throw new Error(
			"WindowTitleBarContent must be used within WindowTitleBarProvider.",
		);
	}

	return context.portalTarget
		? createPortal(children, context.portalTarget)
		: null;
}
