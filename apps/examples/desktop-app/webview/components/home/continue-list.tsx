"use client";

import type { NeedsYouItem } from "@/hooks/use-needs-you";
import type { ProjectSummary } from "@/hooks/use-projects";
import {
	type HomeThread,
	isRunning,
	projectForFolder,
	timeAgo,
} from "./project-folders";

/** Conversations as rows, the ones still working first. */
export function ContinueList({
	threads,
	projects,
	waiting,
	onOpen,
	limit = 5,
	label = "Continue",
}: {
	threads: readonly HomeThread[];
	/** Omit where every row belongs to the same project. */
	projects?: readonly ProjectSummary[];
	/** What is waiting for an answer; its conversations are not "working". */
	waiting?: readonly NeedsYouItem[];
	onOpen: (threadId: string) => void;
	limit?: number;
	label?: string;
}) {
	const waitingIds = new Set(
		waiting?.map((item) =>
			JSON.stringify([item.environmentId, item.sessionId]),
		),
	);
	const rows = [
		...threads.filter(isRunning),
		...threads.filter((thread) => !isRunning(thread)),
	].slice(0, limit);
	return (
		<ul aria-label={label} className="n-card n-list">
			{rows.map((thread) => {
				const project = projectForFolder(projects ?? [], thread.workspacePath);
				const paused = waitingIds.has(thread.id);
				const running = isRunning(thread) && !paused;
				const when = paused ? "waiting for you" : timeAgo(thread.time);
				return (
					<li key={thread.id}>
						<button
							className="n-list-row"
							onClick={() => onOpen(thread.id)}
							type="button"
						>
							<span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
								{running ? (
									<span aria-hidden="true" className="n-pulse" />
								) : null}
								<span className="truncate">{thread.title}</span>
							</span>
							<span className="block truncate text-[12.5px] text-muted-foreground">
								{running
									? project
										? `Working in ${project.name}`
										: "Working now"
									: project
										? `${project.name}, ${when}`
										: when.charAt(0).toUpperCase() + when.slice(1)}
							</span>
						</button>
					</li>
				);
			})}
		</ul>
	);
}
