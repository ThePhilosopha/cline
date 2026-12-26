"use client";

import {
	Bold,
	ExternalLink,
	FileDown,
	Italic,
	Loader2,
	MessageSquareQuote,
	Redo2,
	Undo2,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useDocument } from "@/hooks/use-document";
import { useIsMobile } from "@/hooks/use-mobile";
import { plainError } from "@/hooks/use-projects";
import { desktopClient } from "@/lib/desktop-client";
import { joinNames, READ_ONLY } from "../../../sidecar/documents/shared";
import type { Role } from "../../../sidecar/documents/word-document";
import { DesignMenu } from "./design-menu";
import { CloseButton, Notice, PanelFrame } from "./panel-parts";
import type { Selected } from "./paper-editor";
import { type PaperControls, PaperPage } from "./paper-page";

const KINDS: [Role, string][] = [
	["title", "Title"],
	["heading", "Heading"],
	["subheading", "Subheading"],
	["text", "Text"],
	["bullets", "Bullets"],
	["numbers", "Numbers"],
	["quote", "Quote"],
];
const MAX_PASSAGE = 500;

/** One document beside the conversation, to read, change and send. */
export function DocumentPanel({
	projectId,
	path,
	working,
	onAsk,
	onClose,
}: {
	projectId: string;
	/** Folder-relative. */
	path: string;
	/** A job is running in the conversation beside this page. */
	working: boolean;
	/** Adds words to the request box; the person sends it. */
	onAsk: (text: string) => void;
	onClose: () => void;
}) {
	const narrow = useIsMobile();
	const file = useDocument(projectId, path, working);
	const { document, state, problem, settle, savePdf } = file;
	const page = useRef<PaperControls>(null);
	const closeButton = useRef<HTMLButtonElement>(null);
	const [selected, setSelected] = useState<Selected | null>(null);
	const [asking, setAsking] = useState(false);
	const [pdf, setPdf] = useState<{
		state: "saving" | "saved" | "problem";
		path?: string;
		problem?: string;
	}>();

	const name = path.split("/").at(-1) ?? path;
	const failed = state === "problem";
	const readOnly = !document || Boolean(document.readOnly) || failed;
	const canFormat = !readOnly && Boolean(selected?.role);
	const passage = selected?.text.trim().replace(/\s+/g, " ") ?? "";
	const marks = document
		? document.blocks.filter(({ runs }) =>
				file.marked.has(runs.map(({ text }) => text).join("")),
			).length
		: 0;

	const close = useCallback(async () => {
		page.current?.flush();
		if (await settle()) onClose();
	}, [onClose, settle]);
	const openElsewhere = useCallback(
		async (target: string) => {
			page.current?.flush();
			await settle();
			try {
				await desktopClient.invoke("open_project_file", {
					id: projectId,
					path: target,
				});
			} catch (cause) {
				setPdf({
					state: "problem",
					problem: plainError(cause, "Nimble could not open that file."),
				});
			}
		},
		[projectId, settle],
	);
	const makePdf = async (leaveOutHidden: boolean) => {
		page.current?.flush();
		setPdf({ state: "saving" });
		try {
			const made = await savePdf(leaveOutHidden);
			setPdf({ state: "saved", path: made.path });
		} catch (cause) {
			setPdf({
				state: "problem",
				problem: plainError(cause, "Nimble could not save the PDF."),
			});
		}
	};
	const ask = () => {
		const quoted =
			passage.length > MAX_PASSAGE
				? `${passage.slice(0, MAX_PASSAGE - 1)}…`
				: passage;
		onAsk(`About this passage in ${name}: "${quoted}"`);
		if (narrow) void close();
	};
	// Pressing a button must not take the selection off the page.
	const keepSelection = (event: { preventDefault(): void }) =>
		event.preventDefault();

	const content = (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			<header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--n-line)] px-3 py-2">
				<CloseButton onClose={() => void close()} ref={closeButton} />
				<h2
					className="mr-auto min-w-24 flex-1 truncate text-sm font-semibold text-foreground"
					title={path}
				>
					{name}
				</h2>
				<DesignMenu
					disabled={readOnly}
					look={document?.look}
					onChoose={(look) => {
						page.current?.flush();
						void file.setLook(look);
					}}
					path={path}
					projectId={projectId}
				/>
				<Button
					disabled={!document || pdf?.state === "saving"}
					onClick={() => {
						if (document?.hidden.length) setAsking(true);
						else void makePdf(false);
					}}
					size="sm"
					type="button"
					variant="ghost"
				>
					<FileDown aria-hidden="true" className="size-3.5" />
					Save as PDF
				</Button>
				<Button
					onClick={() => void openElsewhere(path)}
					size="sm"
					type="button"
					variant="ghost"
				>
					<ExternalLink aria-hidden="true" className="size-3.5" />
					Open in your app
				</Button>
			</header>
			<div
				aria-label="Editing"
				className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--n-line)] px-3 py-1.5"
				role="toolbar"
			>
				<Button
					aria-label="Bold"
					aria-pressed={selected?.bold ?? false}
					disabled={!canFormat}
					onClick={() => page.current?.format("bold")}
					onMouseDown={keepSelection}
					size="sm"
					title="Bold"
					type="button"
					variant={selected?.bold ? "secondary" : "ghost"}
				>
					<Bold aria-hidden="true" className="size-3.5" />
				</Button>
				<Button
					aria-label="Italic"
					aria-pressed={selected?.italic ?? false}
					disabled={!canFormat}
					onClick={() => page.current?.format("italic")}
					onMouseDown={keepSelection}
					size="sm"
					title="Italic"
					type="button"
					variant={selected?.italic ? "secondary" : "ghost"}
				>
					<Italic aria-hidden="true" className="size-3.5" />
				</Button>
				<select
					aria-label="Kind of paragraph"
					className="n-field h-8 max-w-36 py-0 disabled:opacity-50"
					disabled={!canFormat}
					onChange={(event) =>
						page.current?.setRole(event.target.value as Role)
					}
					value={selected?.role ?? "text"}
				>
					{KINDS.map(([role, label]) => (
						<option key={role} value={role}>
							{label}
						</option>
					))}
				</select>
				<Button
					aria-label="Undo"
					disabled={readOnly || !(document?.canUndo || state === "saving")}
					onClick={() => page.current?.undo()}
					onMouseDown={keepSelection}
					size="sm"
					title="Undo"
					type="button"
					variant="ghost"
				>
					<Undo2 aria-hidden="true" className="size-3.5" />
				</Button>
				<Button
					aria-label="Redo"
					disabled={readOnly || !document?.canRedo}
					onClick={() => page.current?.redo()}
					onMouseDown={keepSelection}
					size="sm"
					title="Redo"
					type="button"
					variant="ghost"
				>
					<Redo2 aria-hidden="true" className="size-3.5" />
				</Button>
				<Button
					disabled={!passage}
					onClick={ask}
					onMouseDown={keepSelection}
					size="sm"
					type="button"
					variant="ghost"
				>
					<MessageSquareQuote aria-hidden="true" className="size-3.5" />
					Ask about this
				</Button>
				<span
					aria-live="polite"
					className="ml-auto px-1 text-[12.5px] text-muted-foreground"
				>
					{state === "saving" ? "Saving" : state === "saved" ? "Saved" : ""}
				</span>
			</div>
			{failed && problem ? (
				<Notice
					action={
						<span className="flex gap-2">
							<Button
								onClick={() => void file.retry()}
								size="sm"
								type="button"
								variant="outline"
							>
								Try again
							</Button>
							{document ? (
								<Button
									onClick={onClose}
									size="sm"
									type="button"
									variant="ghost"
								>
									Close without saving
								</Button>
							) : null}
						</span>
					}
					urgent
				>
					{problem}
				</Notice>
			) : null}
			{document?.readOnly && !failed ? (
				<Notice>{READ_ONLY[document.readOnly]}</Notice>
			) : null}
			{file.notice ? (
				<Notice>
					{file.notice}
					{marks > 0
						? ` ${marks} changed ${marks === 1 ? "paragraph is" : "paragraphs are"} marked.`
						: ""}
				</Notice>
			) : null}
			{document && document.hidden.length > 0 ? (
				<Notice>
					This document also has {joinNames(document.hidden)}.{" "}
					{document.hidden.length === 1 && !/^\d/.test(document.hidden[0] ?? "")
						? "It is"
						: "They are"}{" "}
					kept, but not shown here.
				</Notice>
			) : null}
			{selected?.why && !readOnly ? <Notice>{selected.why}</Notice> : null}
			{pdf?.state === "saving" ? <Notice>Saving the PDF</Notice> : null}
			{pdf?.state === "saved" && pdf.path ? (
				<Notice
					action={
						<Button
							onClick={() => void openElsewhere(pdf.path as string)}
							size="sm"
							type="button"
							variant="outline"
						>
							Open the PDF
						</Button>
					}
				>
					Saved {pdf.path.split("/").at(-1)} beside this document.
				</Notice>
			) : null}
			{pdf?.state === "problem" ? <Notice urgent>{pdf.problem}</Notice> : null}
			{document ? (
				<PaperPage
					blocks={document.blocks}
					controls={page}
					html={document.html}
					key={file.version}
					marked={file.marked}
					name={name}
					onChange={file.change}
					onLeave={() => closeButton.current?.focus()}
					onRedo={file.redo}
					onSelect={setSelected}
					onUndo={file.undo}
					readOnly={readOnly}
				/>
			) : failed ? null : (
				<div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
					<Loader2 aria-hidden="true" className="size-4 animate-spin" />
					Opening {name}
				</div>
			)}
			<AlertDialog onOpenChange={setAsking} open={asking}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Some parts will be left out</AlertDialogTitle>
						<AlertDialogDescription>
							The PDF will not include {joinNames(document?.hidden ?? [], "or")}
							. Save anyway, or open the document in your usual app to make the
							PDF there?
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<Button
							onClick={() => {
								setAsking(false);
								void openElsewhere(path);
							}}
							type="button"
							variant="outline"
						>
							Open the document
						</Button>
						<AlertDialogAction onClick={() => void makePdf(true)}>
							Save anyway
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);

	return <PanelFrame name={name}>{content}</PanelFrame>;
}
