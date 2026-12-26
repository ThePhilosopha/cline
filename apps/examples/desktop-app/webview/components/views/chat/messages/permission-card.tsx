"use client";

import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import { destroysFiles, plainPermission } from "@/lib/plain-actions";

/** One thing Nimble asks to do, in plain words, with everything it would use. */
export function PermissionCard({
	toolName,
	input,
	meta,
	error,
	pending = false,
	onAllow,
	onDecline,
}: {
	toolName: string;
	input: unknown;
	meta?: ReactNode;
	error?: string;
	pending?: boolean;
	onAllow: (forConversation: boolean) => void;
	onDecline: () => void;
}) {
	const titleId = useId();
	const { title, detail, isCommand } = plainPermission(toolName, input);
	const destroys = isCommand && destroysFiles(detail);
	return (
		<article aria-labelledby={titleId} className="n-card rounded-[13px] p-3.5">
			<div className="flex flex-wrap items-baseline justify-between gap-x-3">
				<h4
					className="min-w-0 break-words text-sm font-semibold text-foreground"
					id={titleId}
				>
					{title}
				</h4>
				{meta ? (
					<span className="text-xs text-muted-foreground">{meta}</span>
				) : null}
			</div>
			{isCommand ? (
				<p className="mt-1 text-xs text-muted-foreground">
					{destroys
						? "This can delete or move files."
						: "This can change files on this computer."}
				</p>
			) : null}
			<details className="mt-1.5 text-xs text-muted-foreground" open={destroys}>
				<summary className="w-fit cursor-pointer rounded-sm py-1 focus-visible:outline-2 focus-visible:outline-[var(--n-accent)]">
					Show details
				</summary>
				<pre className="cline-chat-selectable mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-[var(--n-line)] bg-black/25 p-2.5 font-mono text-xs text-foreground">
					{detail}
				</pre>
			</details>
			{error ? (
				<p className="mt-2 text-xs text-destructive" role="alert">
					{error}
				</p>
			) : null}
			<div className="mt-3 flex flex-wrap gap-2">
				<Button
					disabled={pending}
					onClick={() => onAllow(false)}
					size="sm"
					type="button"
				>
					Allow
				</Button>
				{toolName === "fetch_web_content" ? (
					<Button
						disabled={pending}
						onClick={() => onAllow(true)}
						size="sm"
						type="button"
						variant="outline"
					>
						Allow for this conversation
					</Button>
				) : null}
				<Button
					disabled={pending}
					onClick={onDecline}
					size="sm"
					type="button"
					variant="ghost"
				>
					Not now
				</Button>
			</div>
		</article>
	);
}
