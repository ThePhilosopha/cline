"use client";

import { useEffect, useRef } from "react";
import { useNimbleScreen } from "@/contexts/nimble-screen-context";

/**
 * The coloured backdrop that gives the glass something to refract.
 *
 * One fixed layer behind the app: a flat tint from the active theme plus three
 * heavily blurred colour blobs. It drifts for ~3.2s only when the screen
 * changes (see NimbleScreenProvider) via a CSS keyframe that is removed when
 * it finishes, so the backdrop is truly static while the user works.
 */
export function NimbleBackdrop() {
	const { driftNonce } = useNimbleScreen();
	const ref = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (driftNonce === 0) return;
		const node = ref.current;
		if (!node) return;
		// Slight delay so the screen swap starts first and the colours follow.
		const start = window.setTimeout(() => {
			node.classList.remove("is-drifting");
			// Force a reflow so the animation restarts on rapid navigation.
			void node.offsetWidth;
			node.classList.add("is-drifting");
		}, 100);
		const stop = window.setTimeout(() => {
			node.classList.remove("is-drifting");
		}, 3400);
		return () => {
			window.clearTimeout(start);
			window.clearTimeout(stop);
		};
	}, [driftNonce]);

	return (
		<div aria-hidden="true" className="n-backdrop" ref={ref}>
			<div className="n-backdrop__blobs">
				<span className="n-blob n-blob--1" />
				<span className="n-blob n-blob--2" />
				<span className="n-blob n-blob--3" />
			</div>
		</div>
	);
}
