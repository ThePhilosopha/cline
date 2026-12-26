"use client";

import { Button } from "@/components/ui/button";
import type { NeedsYouItem } from "@/hooks/use-needs-you";
import type { ProjectSummary } from "@/hooks/use-projects";
import { doneLabel } from "@/lib/board";
import {
	forProject,
	type HomeThread,
	isRunning,
	timeAgo,
} from "./project-folders";

export function ProjectsView({
	projects,
	threads,
	items,
	isLoading,
	error,
	historyComplete,
	onCreate,
	onOpen,
}: {
	projects: readonly ProjectSummary[];
	/** Newest first. */
	threads: readonly HomeThread[];
	items: readonly NeedsYouItem[];
	isLoading: boolean;
	error: string | null;
	/** False while older conversations could still show a project was used. */
	historyComplete: boolean;
	onCreate: () => void;
	onOpen: (projectId: string) => void;
}) {
	return (
		<main className="n-page">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<h1 className="n-page-title">Projects</h1>
				<Button onClick={onCreate} size="sm" type="button">
					Create a project
				</Button>
			</div>
			{error ? (
				<p className="mt-6 text-sm text-destructive" role="alert">
					{error}
				</p>
			) : null}
			{projects.length > 0 ? (
				<ul className="n-projects">
					{projects.map((project) => {
						const own = forProject(project, threads, items);
						const last = own.threads[0];
						const used = own.threads.some(isRunning)
							? "Working now"
							: last
								? `Used ${timeAgo(last.time)}`
								: historyComplete
									? "Not used yet"
									: "";
						return (
							<li key={project.id}>
								<button
									className="n-card flex h-full w-full cursor-pointer flex-col p-5 text-left hover:border-[var(--n-accent)]"
									onClick={() => onOpen(project.id)}
									type="button"
								>
									<span className="line-clamp-2 break-words text-[17px] font-semibold leading-snug text-foreground">
										{project.name}
									</span>
									<span className="mt-1 line-clamp-3 break-words text-sm text-muted-foreground">
										{project.goal}
									</span>
									<span className="mt-auto flex flex-wrap gap-x-3 pt-5 text-[12.5px] text-muted-foreground">
										{own.items.length > 0 ? (
											<strong className="font-semibold text-[var(--n-accent)]">
												Needs you
											</strong>
										) : null}
										<span>
											{project.folderFound ? used : "Folder not found"}
										</span>
										<span>{doneLabel(project.tasks)}</span>
									</span>
								</button>
							</li>
						);
					})}
				</ul>
			) : isLoading || error ? null : (
				<p className="n-card mt-7 px-5 py-6 text-sm text-muted-foreground">
					No projects yet. Create one when a job has its own files, or will take
					more than a day.
				</p>
			)}
		</main>
	);
}
