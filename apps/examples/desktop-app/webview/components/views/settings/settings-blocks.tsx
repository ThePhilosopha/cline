import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

/** A headed group of settings: one card, rows split by hairlines. */
export function SettingsGroup({
	title,
	description,
	children,
}: {
	title: string;
	description?: ReactNode;
	children: ReactNode;
}) {
	const headingId = useId();
	return (
		<section aria-labelledby={headingId} className="mb-8 last:mb-0">
			<h2 className="text-[15px] font-semibold text-foreground" id={headingId}>
				{title}
			</h2>
			{description ? (
				<p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
			) : null}
			<div className="n-card mt-3 divide-y divide-border">{children}</div>
		</section>
	);
}

/** Label and description on the left, control on the right (or below). */
export function SettingsRow({
	title,
	description,
	error,
	children,
	stacked,
}: {
	title: string;
	description?: ReactNode;
	error?: ReactNode;
	children: ReactNode;
	stacked?: boolean;
}) {
	return (
		<div
			className={cn(
				"flex gap-x-5 gap-y-3 px-4 py-3.5",
				stacked ? "flex-col" : "flex-wrap items-center justify-between",
			)}
		>
			<div className={cn("min-w-0", !stacked && "flex-1 basis-56")}>
				<p className="text-[13px] font-semibold text-foreground">{title}</p>
				{description ? (
					<p className="text-[13px] text-muted-foreground">{description}</p>
				) : null}
				{error ? (
					<p className="mt-1 text-xs text-destructive" role="alert">
						{error}
					</p>
				) : null}
			</div>
			{children}
		</div>
	);
}
