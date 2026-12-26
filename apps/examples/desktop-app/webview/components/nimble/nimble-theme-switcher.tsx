"use client";

import { Switch } from "@cline/ui";
import { useNimbleTheme } from "@/contexts/nimble-theme-context";
import { NIMBLE_THEMES, type NimbleTheme } from "@/lib/nimble-theme";
import { cn } from "@/lib/utils";

const THEME_LABELS: Record<NimbleTheme, string> = {
	indigo: "Indigo",
	teal: "Teal",
	violet: "Violet",
	amber: "Amber",
};

/**
 * Compact theme picker: four gradient-dot swatches. Used in the top bar and
 * in Settings (the wider Settings card uses NimbleThemeCard).
 */
export function NimbleThemeSwatches({ className }: { className?: string }) {
	const { theme, setTheme } = useNimbleTheme();
	return (
		<div
			aria-label="Theme"
			className={cn(
				"inline-flex items-center gap-2 rounded-xl border border-border bg-glass px-2.5 py-1.5",
				className,
			)}
			role="group"
			style={{
				backgroundColor: "var(--n-glass)",
				boxShadow: "inset 0 1px 0 var(--n-hi)",
			}}
		>
			{NIMBLE_THEMES.map((option) => (
				<button
					aria-label={THEME_LABELS[option]}
					aria-pressed={theme === option}
					className={cn(
						"size-5 cursor-pointer rounded-full border-2 border-transparent p-0 transition-transform duration-200 hover:scale-110",
						theme === option &&
							"border-white ring-2 ring-white/50 ring-offset-2 ring-offset-[#0d0e14]",
					)}
					data-theme={option}
					key={option}
					title={THEME_LABELS[option]}
					type="button"
					onClick={() => setTheme(option)}
				>
					<span className="n-theme-dot block size-full" data-theme={option} />
				</button>
			))}
		</div>
	);
}

/** Settings switch: slow ambient drift of the backdrop blobs. */
export function NimbleAmbientSwitch() {
	const { ambient, setAmbient } = useNimbleTheme();
	return (
		<Switch
			aria-label="Move the background gently"
			checked={ambient}
			onCheckedChange={setAmbient}
		/>
	);
}

/** Settings card: wide theme options with label and gradient dot. */
export function NimbleThemeCard() {
	const { theme, setTheme } = useNimbleTheme();
	return (
		<div
			aria-label="Theme"
			className="grid grid-cols-[repeat(auto-fit,minmax(128px,1fr))] gap-2 rounded-[15px] border border-border p-3"
			role="group"
			style={{
				backgroundColor: "var(--n-glass)",
				boxShadow: "inset 0 1px 0 var(--n-hi)",
			}}
		>
			{NIMBLE_THEMES.map((option) => (
				<button
					aria-pressed={theme === option}
					className={cn(
						"flex cursor-pointer items-center gap-2 rounded-[11px] border border-border px-2.5 py-2 text-xs font-medium transition-[transform,border-color,background-color] duration-200 hover:-translate-y-px",
						theme === option && "border-[var(--n-accent)]",
					)}
					key={option}
					type="button"
					onClick={() => setTheme(option)}
					style={{
						backgroundColor:
							theme === option ? "var(--n-accent-soft)" : "var(--n-glass)",
						boxShadow:
							theme === option
								? "inset 0 1px 0 var(--n-hi), 0 0 0 2px var(--n-accent-soft)"
								: "inset 0 1px 0 var(--n-hi)",
					}}
				>
					<span className="n-theme-dot" data-theme={option} />
					{THEME_LABELS[option]}
				</button>
			))}
		</div>
	);
}
