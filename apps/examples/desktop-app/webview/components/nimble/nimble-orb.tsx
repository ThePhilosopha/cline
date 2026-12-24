"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";

/**
 * Nimble's assistant mark: a sphere of small particles orbiting in 3D.
 *
 * Adapted from "Particle Orb CSS" by Nate Wiley
 * (https://codepen.io/natewiley/pen/GgONKy), MIT License. The Pen's Sass
 * loop becomes one shared keyframe plus per-particle CSS variables
 * (`--n-orb-z`, `--n-orb-y`, `--n-orb-h`, `--n-orb-i`, `--n-orb-d`), so the
 * webview ships one animation rule instead of 300 generated ones. Styles live
 * in `styles/nimble-orb.css`; colours come from the active theme's accent.
 *
 * Purely decorative: `aria-hidden`, no pointer events. Reduced motion and a
 * hidden window both fall back to a still dot field (see the stylesheet).
 */

export type NimbleOrbState = "resting" | "working" | "static";

export const NIMBLE_ORB_PARTICLES = 220;

type OrbParticle = {
	z: number;
	y: number;
	h: number;
	i: number;
};

/** Deterministic so the orb looks the same on every launch and in tests. */
function buildParticles(count: number): OrbParticle[] {
	let seed = 0x9e3779b9;
	const next = () => {
		// xorshift32
		seed ^= seed << 13;
		seed ^= seed >>> 17;
		seed ^= seed << 5;
		return (seed >>> 0) / 0xffffffff;
	};
	return Array.from({ length: count }, (_, index) => ({
		z: Math.floor(next() * 360),
		y: Math.floor(next() * 360),
		h: Math.floor(next() * 26) - 13,
		i: index * 10,
	}));
}

export function NimbleOrb({
	state = "resting",
	size = "default",
	className,
}: {
	state?: NimbleOrbState;
	/** `sm` is the onboarding card size; `default` matches the welcome orb. */
	size?: "default" | "sm";
	className?: string;
}) {
	const particles = useMemo(() => buildParticles(NIMBLE_ORB_PARTICLES), []);
	return (
		<span
			aria-hidden="true"
			className={cn("n-orb", size === "sm" && "n-orb--sm", className)}
			data-nimble-orb=""
			data-nimble-orb-state={state}
		>
			<span className="n-orb__scene">
				{particles.map((particle, index) => (
					<span
						className="n-orb__dot"
						// biome-ignore lint/suspicious/noArrayIndexKey: particles are a fixed decorative list
						key={index}
						style={
							{
								"--n-orb-z": `${particle.z}deg`,
								"--n-orb-y": `${particle.y}deg`,
								"--n-orb-h": particle.h,
								"--n-orb-i": `${particle.i}ms`,
							} as React.CSSProperties
						}
					/>
				))}
			</span>
		</span>
	);
}
