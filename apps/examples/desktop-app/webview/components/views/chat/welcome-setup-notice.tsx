"use client";

import {
	isLocalRuntime,
	LOCAL_RUNTIMES,
	type LocalModelsStatus,
} from "@cline/shared/browser";
import { Cable } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { desktopClient } from "@/lib/desktop-client";
import { normalizeProviderId } from "@/lib/provider-id";

/**
 * Shown on the welcome screen when no model provider has credentials yet.
 * Without it the composer looks fully functional and the first prompt dies
 * with an opaque failure — the single worst moment of the first-run flow.
 * An assistant on this computer needs no credentials, so for one of those it
 * only speaks up when it does not answer.
 */
export function WelcomeSetupNotice({
	provider,
	onOpenSetup,
	onOpenModelSettings,
}: {
	provider: string;
	onOpenSetup: () => void;
	onOpenModelSettings: () => void;
}) {
	const id = normalizeProviderId(provider);
	const runtime = isLocalRuntime(id) ? id : undefined;
	const [reachable, setReachable] = useState<boolean>();
	useEffect(() => {
		setReachable(undefined);
		if (!runtime) return;
		let current = true;
		const check = () =>
			desktopClient
				.invoke<LocalModelsStatus>("get_local_models_status", { runtime })
				.then((status) => current && setReachable(status.reachable))
				.catch(() => {});
		void check();
		// Opening the assistant and coming back is enough to clear the card.
		window.addEventListener("focus", check);
		return () => {
			current = false;
			window.removeEventListener("focus", check);
		};
	}, [runtime]);
	if (runtime && reachable !== false) return null;
	return (
		// <output> carries an implicit "status" role, announcing the notice to
		// assistive tech when it appears.
		<output className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 backdrop-blur-sm">
			<div className="flex min-w-0 items-start gap-3">
				<span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
					<Cable className="size-4" />
				</span>
				<div className="min-w-0">
					<p className="text-sm font-semibold text-foreground">
						{runtime
							? `${LOCAL_RUNTIMES[runtime].name} is not running`
							: "Connect an assistant to get started"}
					</p>
					<p className="mt-0.5 text-[13px] text-muted-foreground">
						{runtime
							? "Open it, then come back here."
							: "Use an AI service you already have a key for, or run one on this computer."}
					</p>
				</div>
			</div>
			<div className="flex shrink-0 items-center gap-2">
				{runtime ? null : (
					<Button
						className="rounded-full"
						onClick={onOpenSetup}
						size="sm"
						type="button"
					>
						Connect
					</Button>
				)}
				<Button
					className="rounded-full"
					onClick={onOpenModelSettings}
					size="sm"
					type="button"
					variant="ghost"
				>
					More options
				</Button>
			</div>
		</output>
	);
}
