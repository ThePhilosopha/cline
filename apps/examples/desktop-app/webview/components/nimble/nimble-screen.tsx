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
	const [phase, setPhase] = useState<"idle" | "out" | "in">("idle");
	const [outgoing, setOutgoing] = useState<ReactNode>(null);
	const prevChildren = useRef<ReactNode>(children);
	const prevKey = useRef(screenKey);
	const latestChildren = useRef(children);
	latestChildren.current = children;
	const latestKey = useRef(screenKey);
	latestKey.current = screenKey;

	// Detect a key change. Declared before the tracker below so in the same
	// commit this effect still sees the previous render's children.
	useEffect(() => {
		setScreenKey(screenKey);
		if (prevKey.current === screenKey) return;
		prevKey.current = screenKey;
		setOutgoing(prevChildren.current);
		setPhase("out");
		const swap = window.setTimeout(() => {
			setOutgoing(null);
			setPhase("in");
		}, 160);
		return () => window.clearTimeout(swap);
	}, [screenKey, setScreenKey]);

	// Track the children of the last committed render (runs after the effect
	// above in the same commit).
	useEffect(() => {
		prevChildren.current = latestChildren.current;
	});

	useEffect(() => {
		if (phase !== "in") return;
		const done = window.setTimeout(() => setPhase("idle"), 560);
		return () => window.clearTimeout(done);
	}, [phase]);

	return (
		<div
			className={cn(
				"n-screen relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
				phase === "out" && "n-screen--out",
				phase === "in" && "n-screen--in",
				className,
			)}
			data-screen-key={latestKey.current}
		>
			{outgoing !== null ? outgoing : children}
		</div>
	);
}
