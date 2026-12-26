"use client";

import { Switch } from "@cline/ui";
import { ChevronLeft, X } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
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
import type { NeedsYouItem } from "@/hooks/use-needs-you";
import {
	type ProjectFile,
	type ProjectPatch,
	type ProjectSummary,
	plainError,
} from "@/hooks/use-projects";
import { formatRelativeTime } from "@/hooks/use-session-history";
import { desktopClient } from "@/lib/desktop-client";
import { opensInPanel } from "../../../sidecar/documents/shared";
import { FilePicture } from "../documents/file-picture";
import { ContinueList } from "./continue-list";
import { ProjectDialog } from "./project-dialog";
import { type HomeThread, timeAgo } from "./project-folders";

const MAX_REMEMBERED = 30;
const PAGE = 5;

export function ProjectHeading({
	project,
	onBack,
	onUpdate,
	onPickFolder,
	tab = "overview",
	onTab,
}: {
	tab?: "overview" | "board";
	/** Absent where the project has no board to switch to. */
	onTab?: (tab: "overview" | "board") => void;
	project: ProjectSummary;
	onBack: () => void;
	onUpdate: (patch: ProjectPatch) => Promise<unknown>;
	onPickFolder: () => Promise<string | null>;
}) {
	const [editing, setEditing] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const findFolder = async () => {
		setError(null);
		try {
			const folder = await onPickFolder();
			if (folder) await onUpdate({ folder });
		} catch (cause) {
			setError(plainError(cause, "Nimble could not use that folder."));
		}
	};
	return (
		<div>
			<Button
				className="-ml-2 mb-2 gap-1 px-2 text-muted-foreground"
				onClick={onBack}
				size="sm"
				type="button"
				variant="ghost"
			>
				<ChevronLeft aria-hidden="true" className="size-4" />
				Projects
			</Button>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<h1 className="n-page-title min-w-0 break-words">{project.name}</h1>
				<Button
					onClick={() => setEditing(true)}
					size="sm"
					type="button"
					variant="outline"
				>
					Edit
				</Button>
			</div>
			{project.goal ? (
				<p className="mt-1.5 max-w-[60ch] break-words text-[15px] text-muted-foreground">
					{project.goal}
				</p>
			) : null}
			{onTab ? (
				<nav aria-label="Project views" className="mt-4 flex gap-0.5">
					{(["overview", "board"] as const).map((name) => (
						<Button
							aria-current={tab === name ? "page" : undefined}
							className="px-2.5 text-muted-foreground aria-[current=page]:bg-white/15 aria-[current=page]:text-foreground"
							key={name}
							onClick={() => onTab(name)}
							size="sm"
							type="button"
							variant="ghost"
						>
							{name === "overview" ? "Overview" : "Board"}
						</Button>
					))}
				</nav>
			) : null}
			{project.folderFound ? null : (
				<div className="n-card mt-5 p-4">
					<p className="text-sm font-semibold text-foreground">
						This project's folder has moved or been renamed
					</p>
					<p className="mb-3 mt-1 break-all text-sm text-muted-foreground">
						It was at {project.folder}
					</p>
					<Button onClick={() => void findFolder()} size="sm" type="button">
						Find the folder
					</Button>
					{error ? (
						<p className="mt-3 text-sm text-destructive" role="alert">
							{error}
						</p>
					) : null}
				</div>
			)}
			{editing ? (
				<ProjectDialog
					onClose={() => setEditing(false)}
					onSave={({ name, goal }) => onUpdate({ name, goal })}
					project={project}
				/>
			) : null}
		</div>
	);
}

function FileList({
	projectId,
	label,
	files,
	onOpen,
}: {
	projectId: string;
	label: string;
	files: ProjectFile[];
	onOpen: (file: ProjectFile) => void;
}) {
	return (
		<ul aria-label={label} className="n-card n-list">
			{files.map((file) => (
				<li key={file.path}>
					<button
						className="n-list-row"
						onClick={() => onOpen(file)}
						title={file.path}
						type="button"
					>
						<span className="flex min-w-0 items-center gap-3">
							<FilePicture
								modifiedAt={file.modifiedAt}
								path={file.path}
								projectId={projectId}
							/>
							<span className="min-w-0">
								<span className="block truncate text-sm font-semibold text-foreground">
									{file.name}
								</span>
								<span className="block truncate text-[12.5px] text-muted-foreground">
									Changed {timeAgo(formatRelativeTime(file.modifiedAt))}
								</span>
							</span>
						</span>
					</button>
				</li>
			))}
		</ul>
	);
}

function useProjectFiles(projectId: string, refreshKey: string) {
	const [listing, setListing] = useState<{
		files: ProjectFile[];
		truncated: boolean;
	}>();
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		// A finished job may have made files.
		void refreshKey;
		let latest = 0;
		const load = async () => {
			const request = ++latest;
			try {
				const next = await desktopClient.invoke<{
					files: ProjectFile[];
					truncated: boolean;
				}>("list_project_files", { id: projectId });
				if (request !== latest) return;
				setListing(next);
				setError(null);
			} catch (cause) {
				if (request === latest)
					setError(plainError(cause, "Nimble could not read this folder."));
			}
		};
		const reload = () => void load();
		reload();
		// Files also change outside Nimble, in Finder or another app.
		window.addEventListener("focus", reload);
		const stop = desktopClient.subscribe("projects_changed", reload);
		return () => {
			latest = -1;
			window.removeEventListener("focus", reload);
			stop();
		};
	}, [projectId, refreshKey]);
	return { listing, error, setError };
}

function Remembered({
	project,
	onUpdate,
}: {
	project: ProjectSummary;
	/** Resolves to whether it was saved. */
	onUpdate: (patch: ProjectPatch) => Promise<boolean>;
}) {
	const [line, setLine] = useState("");
	const [saving, setSaving] = useState(false);
	const save = async (remembers: ProjectSummary["remembers"]) => {
		setSaving(true);
		const saved = await onUpdate({ remembers });
		setSaving(false);
		return saved;
	};
	const full = project.remembers.length >= MAX_REMEMBERED;
	return (
		<section>
			<h2 className="n-section-title">What Nimble remembers</h2>
			<div className="n-card p-4">
				<p className="text-[12.5px] text-muted-foreground">
					Short facts and preferences for this project. They apply to new
					conversations.
				</p>
				<ul className="my-2">
					{project.remembers.map(({ id, text }) => (
						<li
							className="flex items-start justify-between gap-2 py-1 text-sm"
							key={id}
						>
							<span className="min-w-0 break-words pt-0.5">{text}</span>
							<Button
								aria-label={`Remove: ${text}`}
								className="size-6 shrink-0"
								disabled={saving}
								onClick={() =>
									void save(project.remembers.filter((item) => item.id !== id))
								}
								size="icon"
								type="button"
								variant="ghost"
							>
								<X aria-hidden="true" className="size-3.5" />
							</Button>
						</li>
					))}
				</ul>
				{full ? (
					<p className="text-[12.5px] text-muted-foreground">
						This list is full. Remove a line to add another.
					</p>
				) : (
					<form
						className="flex gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							const text = line.trim();
							if (!text || saving) return;
							void save([
								...project.remembers,
								{ id: crypto.randomUUID(), text },
							]).then((saved) => {
								if (saved) setLine("");
							});
						}}
					>
						<input
							aria-label="Something to remember"
							className="n-field min-w-0 flex-1"
							maxLength={140}
							onChange={(event) => setLine(event.target.value)}
							placeholder="Add something to remember"
							value={line}
						/>
						<Button
							disabled={saving || !line.trim()}
							size="sm"
							type="submit"
							variant="outline"
						>
							Add
						</Button>
					</form>
				)}
			</div>
		</section>
	);
}

/** Everything on a project's page below the request box. */
export function ProjectPanels({
	project,
	threads,
	waiting,
	mayHaveOlder,
	onLoadOlder,
	onOpenThread,
	onUpdate,
	onRemove,
	onOpenDocument,
}: {
	project: ProjectSummary;
	/** This project's conversations only. */
	threads: readonly HomeThread[];
	/** What is waiting for an answer in this project. */
	waiting?: readonly NeedsYouItem[];
	mayHaveOlder: boolean;
	onLoadOlder: () => void;
	onOpenThread: (threadId: string) => void;
	onUpdate: (patch: ProjectPatch) => Promise<unknown>;
	onRemove: () => Promise<unknown>;
	/** Shows a document beside the project. */
	onOpenDocument?: (path: string) => void;
}) {
	const { listing, error, setError } = useProjectFiles(
		project.id,
		`${project.folder}:${threads.map(({ status }) => status).join()}`,
	);
	const [limit, setLimit] = useState(PAGE);
	const switchId = useId();
	const attempt = useCallback(
		async (action: () => Promise<unknown>, fallback: string) => {
			setError(null);
			try {
				await action();
				return true;
			} catch (cause) {
				setError(plainError(cause, fallback));
				return false;
			}
		},
		[setError],
	);
	const update = (patch: ProjectPatch) =>
		attempt(() => onUpdate(patch), "Nimble could not save that.");
	const open = (file: ProjectFile) => {
		if (onOpenDocument && opensInPanel(file.path)) {
			onOpenDocument(file.path);
			return;
		}
		void attempt(
			() =>
				desktopClient.invoke("open_project_file", {
					id: project.id,
					path: file.path,
				}),
			"Nimble could not open that file.",
		);
	};
	const made = listing?.files.filter((file) => file.madeByNimble) ?? [];
	const yours = listing?.files.filter((file) => !file.madeByNimble) ?? [];
	const hidden = threads.length > limit;

	return (
		<>
			{error ? (
				<p className="mt-6 text-sm text-destructive" role="alert">
					{error}
				</p>
			) : null}
			<div className="n-columns">
				<div className="grid grid-cols-[minmax(0,1fr)] content-start gap-8">
					<section>
						<h2 className="n-section-title">Documents</h2>
						{made.length > 0 ? (
							<FileList
								projectId={project.id}
								files={made}
								label="Documents"
								onOpen={open}
							/>
						) : (
							<p className="n-card px-4 py-5 text-sm text-muted-foreground">
								Documents Nimble makes for this project appear here.
							</p>
						)}
					</section>
					<section>
						<h2 className="n-section-title">Your files</h2>
						{yours.length > 0 ? (
							<FileList
								projectId={project.id}
								files={yours}
								label="Your files"
								onOpen={open}
							/>
						) : (
							<p className="text-sm text-muted-foreground">
								Drop files anywhere in this window to add them.
							</p>
						)}
						{listing?.truncated ? (
							<p className="mt-2 text-[12.5px] text-muted-foreground">
								Only the newest files are listed. Nimble can still use the
								others.
							</p>
						) : null}
					</section>
				</div>
				<div className="grid grid-cols-[minmax(0,1fr)] content-start gap-8">
					<section>
						<h2 className="n-section-title">Conversations</h2>
						{threads.length > 0 ? (
							<ContinueList
								label="Conversations"
								limit={limit}
								onOpen={onOpenThread}
								threads={threads}
								waiting={waiting}
							/>
						) : (
							<p className="text-sm text-muted-foreground">
								What you ask for here is kept in this list.
							</p>
						)}
						{hidden || mayHaveOlder ? (
							<Button
								className="mt-2"
								onClick={() => {
									if (hidden) setLimit(limit + 20);
									else onLoadOlder();
								}}
								size="sm"
								type="button"
								variant="ghost"
							>
								{hidden ? "Show more" : "Look for older conversations"}
							</Button>
						) : null}
					</section>
					<Remembered onUpdate={update} project={project} />
					<section>
						<h2 className="n-section-title">Project settings</h2>
						<div className="n-card p-4">
							<div className="flex items-center justify-between gap-4">
								<label
									className="text-sm font-semibold text-foreground"
									htmlFor={switchId}
								>
									Ask before every change
								</label>
								<Switch
									checked={project.askBeforeChanges}
									id={switchId}
									onCheckedChange={(askBeforeChanges) =>
										void update({ askBeforeChanges })
									}
								/>
							</div>
							<p className="mt-1 text-[12.5px] text-muted-foreground">
								When off, Nimble makes and changes files here without stopping,
								as long as it can undo them.
							</p>
							<AlertDialog>
								<AlertDialogTrigger asChild>
									<Button
										className="mt-4"
										size="sm"
										type="button"
										variant="outline"
									>
										Remove from Nimble
									</Button>
								</AlertDialogTrigger>
								<AlertDialogContent>
									<AlertDialogHeader>
										<AlertDialogTitle>
											Remove {project.name} from Nimble?
										</AlertDialogTitle>
										<AlertDialogDescription>
											Nimble forgets its goal and everything listed under “What
											Nimble remembers”. The folder and every file in it stay
											where they are.
										</AlertDialogDescription>
									</AlertDialogHeader>
									<AlertDialogFooter>
										<AlertDialogCancel>Cancel</AlertDialogCancel>
										<AlertDialogAction
											onClick={() =>
												void attempt(
													onRemove,
													"Nimble could not remove the project.",
												)
											}
										>
											Remove project
										</AlertDialogAction>
									</AlertDialogFooter>
								</AlertDialogContent>
							</AlertDialog>
						</div>
					</section>
				</div>
			</div>
		</>
	);
}
