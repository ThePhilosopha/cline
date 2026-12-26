"use client";

import { FileCheck2, Undo2 } from "lucide-react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { JobUndo } from "@/hooks/use-job-undo";
import { formatJobCost, type JobReceipt, receiptLine } from "@/lib/job-receipt";
import type {
	SessionChangeFile,
	SessionChangeSet,
} from "@/lib/session-changes";
import { opensInNimble } from "../../../../../sidecar/documents/shared";
import { FileIcon } from "../file-icons";

const LISTED_FILES = 3;

const WHY_NO_UNDO = {
	"too-large": "This folder is too large to copy, so changes cannot be undone.",
	"no-copy":
		"Nimble has no copy from before this job, so changes cannot be undone.",
	"tracked-elsewhere":
		"This folder keeps its own history. To undo, choose “Go back to here” under your request.",
};

function fileChange(file: SessionChangeFile): string {
	if (file.status === "A") return "Made";
	if (file.status === "D") return "Deleted";
	return file.additions === null && file.deletions === null
		? "Changed"
		: `+${file.additions ?? 0} -${file.deletions ?? 0}`;
}

/** What the last job did, shown once it finishes, with one way to undo it. */
export function TurnReceipt({
	receipt,
	changes,
	undo,
	onReview,
	onOpenDocument,
}: {
	receipt: JobReceipt;
	changes?: SessionChangeSet;
	undo?: JobUndo;
	onReview: (path?: string) => void;
	/** Shows a Word file as a page. */
	onOpenDocument?: (path: string) => void;
}) {
	const state = undo?.state;
	const undone = state?.state === "undone";
	const files = undone ? [] : (changes?.files ?? []);
	const listed = files.slice(0, LISTED_FILES);
	const hidden =
		files.length === 0
			? 0
			: files.length + (changes?.omitted ?? 0) - listed.length;
	const changed = receipt.made + receipt.changed + receipt.deleted > 0;
	const canToggle = undone || (state?.state === "can-undo" && changed);
	const action = undone ? "Bring the changes back" : "Undo changes";
	return (
		<section
			aria-label="What this job did"
			className="n-card overflow-hidden rounded-[13px] text-xs"
			data-testid="turn-receipt"
		>
			<div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5">
				<FileCheck2
					aria-hidden="true"
					className="size-4 shrink-0 text-[var(--n-accent)]"
				/>
				<p className="font-medium text-foreground">
					{undone
						? "The changes from this job are undone"
						: receiptLine(receipt)}
				</p>
				{receipt.costUsd ? (
					<p className="text-muted-foreground">
						Estimated cost {formatJobCost(receipt.costUsd)}
					</p>
				) : null}
				<div className="ml-auto flex gap-2">
					{files.length > 0 ? (
						<Button
							onClick={() => onReview()}
							size="sm"
							type="button"
							variant="ghost"
						>
							See changes
						</Button>
					) : null}
					{undo && canToggle ? (
						<AlertDialog>
							<AlertDialogTrigger asChild>
								<Button
									disabled={undo.pending}
									size="sm"
									type="button"
									variant="outline"
								>
									<Undo2 aria-hidden="true" className="size-3.5" />
									{action}
								</Button>
							</AlertDialogTrigger>
							<AlertDialogContent>
								<AlertDialogHeader>
									<AlertDialogTitle>
										{undone
											? "Bring the changes back?"
											: "Undo the changes from this job?"}
									</AlertDialogTitle>{" "}
									<AlertDialogDescription>
										{undone
											? "Everything in this folder goes back to how it was just before you undid the job. Changes you made since then are removed."
											: "Everything in this folder goes back to how it was before the job, including changes you made since. You can bring them back."}
									</AlertDialogDescription>
								</AlertDialogHeader>
								<AlertDialogFooter>
									<AlertDialogCancel>Cancel</AlertDialogCancel>
									<AlertDialogAction onClick={() => void undo.toggle()}>
										{action}
									</AlertDialogAction>
								</AlertDialogFooter>
							</AlertDialogContent>
						</AlertDialog>
					) : null}
				</div>
			</div>
			{undo?.error ? (
				<p className="px-3.5 pb-2.5 text-destructive" role="alert">
					{undo.error}
				</p>
			) : null}
			{state?.state === "unavailable" && changed ? (
				<p className="px-3.5 pb-2.5 text-muted-foreground">
					{WHY_NO_UNDO[state.reason]}
				</p>
			) : null}
			{listed.map((file) => (
				<button
					className="flex h-8 w-full cursor-pointer items-center gap-1.5 border-t border-[var(--n-line)] px-3.5 text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--n-accent)]"
					key={file.path}
					onClick={() =>
						onOpenDocument && file.status !== "D" && opensInNimble(file.path)
							? onOpenDocument(file.path)
							: onReview(file.path)
					}
					title={file.path}
					type="button"
				>
					<FileIcon path={file.path} />
					<span className="truncate">{file.path.split("/").pop()}</span>
					<span className="min-w-0 truncate text-muted-foreground">
						{file.path.split("/").slice(0, -1).join("/")}
					</span>
					<span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
						{fileChange(file)}
					</span>
				</button>
			))}
			{hidden > 0 ? (
				<button
					className="flex h-8 w-full cursor-pointer items-center border-t border-[var(--n-line)] px-3.5 text-left text-muted-foreground hover:bg-surface-hover hover:text-foreground"
					onClick={() => onReview()}
					type="button"
				>
					{hidden} more file{hidden === 1 ? "" : "s"}
				</button>
			) : null}
		</section>
	);
}
