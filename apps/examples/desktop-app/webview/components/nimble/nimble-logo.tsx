"use client";

import { cn } from "@/lib/utils";

/**
 * Nimble mark: a continuous "N" drawn as one zig stroke (up, diagonal, up)
 * inside a rounded-square tile. The tile takes the active theme's accent.
 */
export function NimbleMark({ className }: { className?: string }) {
	return (
		<span aria-hidden="true" className={cn("nimble-mark", className)}>
			<svg
				fill="none"
				height="62%"
				stroke="currentColor"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="2.6"
				viewBox="0 0 24 24"
				width="62%"
			>
				<path d="M6.5 17.5V6.5l11 11v-11" />
			</svg>
		</span>
	);
}

/** Monochrome mark for use on a coloured surface or beside text. */
export function NimbleGlyph({ className }: { className?: string }) {
	return (
		<svg
			aria-hidden="true"
			className={className}
			fill="none"
			stroke="currentColor"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="2.6"
			viewBox="0 0 24 24"
		>
			<path d="M6.5 17.5V6.5l11 11v-11" />
		</svg>
	);
}

/** Mark plus wordmark, used on welcome/onboarding surfaces. */
export function NimbleLogo({ className }: { className?: string }) {
	return (
		<span
			aria-label="Nimble"
			className={cn("inline-flex items-center gap-2", className)}
			role="img"
		>
			<NimbleMark className="size-6 rounded-[8px]" />
			<span className="font-semibold tracking-[-0.012em]">Nimble</span>
		</span>
	);
}
