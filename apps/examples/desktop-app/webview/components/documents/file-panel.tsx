"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { plainError } from "@/hooks/use-projects";
import { desktopClient } from "@/lib/desktop-client";
import { CloseButton, Notice, PanelFrame } from "./panel-parts";

/** A PDF to look at, or an older document to copy as Word. */
export function FilePanel({
	projectId,
	path,
	onOpen,
	onClose,
}: {
	projectId: string;
	/** Folder-relative. */
	path: string;
	onOpen: (path: string) => void;
	onClose: () => void;
}) {
	const name = path.split("/").at(-1) ?? path;
	const isPdf = /\.pdf$/i.test(path);
	const [pages, setPages] = useState<string[]>([]);
	const [total, setTotal] = useState<number>();
	const [readable, setReadable] = useState(true);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);

	const attempt = useCallback(
		async (work: () => Promise<void>, fallback: string) => {
			setBusy(true);
			setProblem(null);
			try {
				await work();
			} catch (cause) {
				setProblem(plainError(cause, fallback));
			}
			setBusy(false);
		},
		[],
	);
	const loadPages = useCallback(
		(from: number) =>
			attempt(async () => {
				const next = await desktopClient.invoke<{
					total: number;
					images: string[];
					readable?: boolean;
				}>(
					"document_pages",
					{ id: projectId, path, from },
					{ timeoutMs: null },
				);
				setPages((shown) => [...shown.slice(0, from), ...next.images]);
				setTotal(next.total);
				if (next.readable !== undefined) setReadable(next.readable);
			}, "Nimble could not show this PDF."),
		[attempt, path, projectId],
	);
	useEffect(() => {
		if (isPdf) void loadPages(0);
	}, [isPdf, loadPages]);

	const more = Math.min(5, (total ?? 0) - pages.length);
	return (
		<PanelFrame name={name}>
			<div className="flex min-h-0 min-w-0 flex-1 flex-col">
				<header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--n-line)] px-3 py-2">
					<CloseButton onClose={onClose} />
					<h2
						className="mr-auto min-w-24 flex-1 truncate text-sm font-semibold text-foreground"
						title={path}
					>
						{name}
					</h2>
					<Button
						onClick={() =>
							void attempt(async () => {
								await desktopClient.invoke("open_project_file", {
									id: projectId,
									path,
								});
							}, "Nimble could not open that file.")
						}
						size="sm"
						type="button"
						variant="ghost"
					>
						<ExternalLink aria-hidden="true" className="size-3.5" />
						Open in your app
					</Button>
				</header>
				{problem ? <Notice urgent>{problem}</Notice> : null}
				{readable ? null : (
					<Notice>
						This PDF has no readable words. It may be a scan, so Nimble can show
						it but not work with its text.
					</Notice>
				)}
				{isPdf ? (
					<div className="min-h-0 flex-1 overflow-y-auto p-6">
						{pages.map((page, index) => (
							// biome-ignore lint/performance/noImgElement: the picture is already in memory.
							<img
								alt={`Page ${index + 1} of ${total}`}
								className="mx-auto mb-5 block w-full max-w-[816px] bg-white shadow-lg"
								// biome-ignore lint/suspicious/noArrayIndexKey: pages never change place.
								key={index}
								src={page}
							/>
						))}
						{busy ? (
							<output className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
								<Loader2 aria-hidden="true" className="size-4 animate-spin" />
								Opening the pages
							</output>
						) : more > 0 ? (
							<Button
								className="mx-auto flex"
								onClick={() => void loadPages(pages.length)}
								type="button"
								variant="outline"
							>
								Show {more} more {more === 1 ? "page" : "pages"}
							</Button>
						) : null}
					</div>
				) : (
					<div className="p-6">
						<p className="text-sm font-semibold text-foreground">
							Work on this in Nimble
						</p>
						<p className="mb-4 mt-1 max-w-[52ch] text-sm text-muted-foreground">
							Nimble edits Word files. Make a Word copy to read, change and
							design it here. The original stays as it is.
							{/\.(?:doc|rtf|odt)$/i.test(path)
								? " Pictures, headers and footnotes may not carry over, so compare the copy with the original."
								: ""}
						</p>
						<Button
							disabled={busy}
							onClick={() =>
								void attempt(async () => {
									const made = await desktopClient.invoke<{ path: string }>(
										"copy_as_word",
										{ id: projectId, path },
										{ timeoutMs: null },
									);
									onOpen(made.path);
								}, "Nimble could not make a Word copy.")
							}
							type="button"
						>
							Make a Word copy
						</Button>
					</div>
				)}
			</div>
		</PanelFrame>
	);
}
