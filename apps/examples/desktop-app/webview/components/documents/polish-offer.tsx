"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@/components/ui/dialog";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { plainError } from "@/hooks/use-projects";
import { desktopClient } from "@/lib/desktop-client";
import type { LookChoice } from "../../../sidecar/documents/open-documents";
import type { ShownOffer } from "../../../sidecar/documents/polish";
import { DESIGNS, type DesignId } from "../../../sidecar/documents/shared";
import { MatchList } from "./design-menu";

/** Three designs of one document, waiting for the person to choose. */
export function PolishOffer({
	sessionId,
	working,
	onOpenDocument,
	onAgain,
}: {
	sessionId: string;
	/** Whether a job is running; the offer waits until it ends. */
	working: boolean;
	onOpenDocument: (projectId: string, path: string) => void;
	onAgain: (name: string) => void;
}) {
	const [offer, setOffer] = useState<ShownOffer | null>(null);
	const [larger, setLarger] = useState<DesignId | null>(null);
	const opener = useRef<HTMLButtonElement | null>(null);
	const [matching, setMatching] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (working) return;
		let current = true;
		desktopClient
			.invoke<ShownOffer | null>(
				"get_polish_offer",
				{ sessionId },
				{ timeoutMs: null },
			)
			.then((next) => {
				if (!current) return;
				setOffer(next);
				setError(null);
			})
			.catch(() => {
				// The conversation still reads well without the designs.
			});
		return () => {
			current = false;
		};
	}, [sessionId, working]);

	const choose = useCallback(
		async (look: LookChoice) => {
			if (!offer || saving) return;
			setSaving(true);
			setError(null);
			try {
				const { path } = await desktopClient.invoke<{ path: string }>(
					"choose_polish",
					{ sessionId, look },
					{ timeoutMs: null },
				);
				setOffer({ ...offer, chosen: path });
				onOpenDocument(offer.projectId, path);
			} catch (cause) {
				setError(plainError(cause, "Nimble could not save this design."));
			}
			setLarger(null);
			setSaving(false);
		},
		[offer, onOpenDocument, saving, sessionId],
	);

	if (working || !offer) return null;
	const { chosen, differences, original, previews, problem } = offer;
	const shown = previews?.find(({ design }) => design === larger);
	return (
		<section
			aria-label={`Designs for ${offer.name}`}
			className="n-card rounded-[13px] p-3.5 text-[13px]"
		>
			<h3 className="text-[15px] font-semibold text-foreground">
				Choose a design for {offer.name}
			</h3>
			{problem ? (
				<div className="mt-1.5 flex flex-wrap items-center gap-3">
					<p className="text-muted-foreground">{problem}</p>
					<Button
						onClick={() => onAgain(offer.name)}
						size="sm"
						type="button"
						variant="outline"
					>
						Make new designs
					</Button>
				</div>
			) : null}
			{previews ? (
				<>
					<ul className="mt-3 flex flex-wrap gap-4">
						{previews.map(({ design, html }) => {
							const { name, hint } = DESIGNS[design];
							const suggested = design === offer.suggested;
							return (
								<li className="flex w-[210px] flex-col" key={design}>
									<button
										aria-label={`See ${name} larger`}
										className="block h-[272px] w-[210px] cursor-zoom-in overflow-hidden rounded-md bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--n-accent)]"
										onClick={(event) => {
											opener.current = event.currentTarget;
											setLarger(design);
										}}
										type="button"
									>
										<iframe
											aria-hidden="true"
											className="pointer-events-none h-[1030px] w-[796px] origin-top-left scale-[0.264] border-0"
											sandbox=""
											srcDoc={html}
											tabIndex={-1}
											title={`${offer.name} in the ${name} design`}
										/>
									</button>
									<p className="mt-2 flex items-center gap-2 font-semibold text-foreground">
										{name}
										{suggested ? (
											<span className="rounded-full border border-[var(--n-accent)] px-2 py-px text-[11px] font-medium">
												Suggested
											</span>
										) : null}
									</p>
									<p className="mb-2.5 mt-0.5 text-[12.5px] leading-snug text-muted-foreground">
										{suggested ? offer.reason : hint}
									</p>
									<Button
										aria-label={`Use the ${name} design`}
										className="mt-auto"
										disabled={saving}
										onClick={() => void choose({ design, accent: 0 })}
										size="sm"
										type="button"
										variant={suggested ? "default" : "outline"}
									>
										Use this design
									</Button>
								</li>
							);
						})}
					</ul>
					<Popover onOpenChange={setMatching} open={matching}>
						<PopoverTrigger asChild>
							<Button
								className="mt-3"
								disabled={saving}
								size="sm"
								type="button"
								variant="ghost"
							>
								Match another document
							</Button>
						</PopoverTrigger>
						<PopoverContent
							align="start"
							aria-label="Match another document"
							className="max-h-72 w-72 overflow-y-auto p-3"
						>
							<MatchList
								onChoose={(look) => {
									setMatching(false);
									void choose(look);
								}}
								path={offer.path}
								projectId={offer.projectId}
							/>
						</PopoverContent>
					</Popover>
				</>
			) : null}
			{original && previews ? (
				<div className="mt-3 border-t border-[var(--n-line)] pt-3 text-muted-foreground">
					{!differences ? (
						<p>
							Nimble could not compare the words with {original}. Please check
							them yourself.
						</p>
					) : differences.missing.length + differences.added.length === 0 ? (
						<p>Every word matches the original.</p>
					) : (
						<>
							<p className="font-medium text-foreground">
								These words differ from the original:
							</p>
							{differences.missing.length > 0 ? (
								<p>
									Only in {original}: {differences.missing.join(", ")}
								</p>
							) : null}
							{differences.added.length > 0 ? (
								<p>Only in the new version: {differences.added.join(", ")}</p>
							) : null}
							{differences.more > 0 ? (
								<p>And {differences.more} more.</p>
							) : null}
						</>
					)}
				</div>
			) : null}
			{chosen ? (
				<div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[var(--n-line)] pt-3">
					<output className="text-foreground">
						Saved as {chosen}. The original is untouched.
					</output>
					<Button
						onClick={() => onOpenDocument(offer.projectId, chosen)}
						size="sm"
						type="button"
						variant="outline"
					>
						Open
					</Button>
				</div>
			) : null}
			{error ? (
				<p className="mt-3 text-destructive" role="alert">
					{error}
				</p>
			) : null}
			<Dialog onOpenChange={(open) => !open && setLarger(null)} open={!!shown}>
				{shown ? (
					<DialogContent
						className="flex h-[min(56rem,90vh)] flex-col sm:max-w-3xl"
						onCloseAutoFocus={(event) => {
							event.preventDefault();
							opener.current?.focus();
						}}
					>
						<DialogTitle>{DESIGNS[shown.design].name}</DialogTitle>
						<DialogDescription className="sr-only">
							The first pages of {offer.name} in this design
						</DialogDescription>
						<iframe
							className="min-h-0 w-full flex-1 rounded-md border-0 bg-white"
							sandbox=""
							srcDoc={shown.html}
							title={`${offer.name} in the ${DESIGNS[shown.design].name} design`}
						/>
						<Button
							className="self-end"
							disabled={saving}
							onClick={() => void choose({ design: shown.design, accent: 0 })}
							type="button"
						>
							Use this design
						</Button>
					</DialogContent>
				) : null}
			</Dialog>
		</section>
	);
}
