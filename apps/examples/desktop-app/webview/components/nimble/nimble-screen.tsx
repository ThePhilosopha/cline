"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useNimbleScreen } from "@/contexts/nimble-screen-context";
import { cn } from "@/lib/utils";

/**
 * Plays Nimble's screen change: the outgoing view fades and lifts away for
 * 160ms, a short beat passes, then the new view fades and settles in place
 * (420ms, 80ms delay). The previous children are kept for the brief fade-out
 * so the swap reads as out-then-in rather than an instant cut. Reports the
 * key to NimbleScreenProvider so the backdrop drifts once.
 */
export function NimbleScreen({
	screenKey,
	className,
	children,
}: {
	screenKey: string;
	className?: string;
	children: ReactNode;
}) {
	const { setScreenKey } = useNimbleScreen();
	// The screen on show. A new one waits for the old to fade, so it is built
	// once: building it early and again after the fade would lose its state.
	const [shownKey, setShownKey] = useState(screenKey);
	const [arriving, setArriving] = useState(false);
	const leaving = shownKey !== screenKey;
	const shown = useRef(children);

	useEffect(() => {
		setScreenKey(screenKey);
	}, [screenKey, setScreenKey]);

	useEffect(() => {
		if (!leaving) shown.current = children;
	});

	useEffect(() => {
		if (!leaving) return;
		const swap = window.setTimeout(() => {
			setShownKey(screenKey);
			setArriving(true);
		}, 160);
		return () => window.clearTimeout(swap);
	}, [leaving, screenKey]);

	useEffect(() => {
		if (!arriving || leaving) return;
		const done = window.setTimeout(() => setArriving(false), 560);
		return () => window.clearTimeout(done);
	}, [arriving, leaving]);

	return (
		<div
			className={cn(
				"n-screen relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
				leaving && "n-screen--out",
				arriving && !leaving && "n-screen--in",
				className,
			)}
			data-screen-key={screenKey}
		>
			{leaving ? shown.current : children}
		</div>
	);
}
