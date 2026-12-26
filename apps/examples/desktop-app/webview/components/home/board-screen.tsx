"use client";

import type { NeedsYouItem } from "@/hooks/use-needs-you";
import type { Projects } from "@/hooks/use-projects";
import { LOCAL_WORKSPACE_ENVIRONMENT_ID } from "@/lib/workspace-paths";
import { Board, type BoardActions, PlanButton } from "./board";
import { ProjectHeading } from "./project-page";

/** The conversations here that wait for an answer. Projects are local only. */
export function waitingSessions(
	items: readonly NeedsYouItem[],
): ReadonlySet<string> {
	return new Set(
		items
			.filter((item) => item.environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID)
			.map((item) => item.sessionId),
	);
}

/** Every project's board, or the Board tab of one project. */
export function BoardScreen({
	projects,
	projectId,
	items,
	onStart,
	onOpen,
	onOverview,
	onShowProjects,
	onPickFolder,
}: {
	projects: Projects;
	projectId?: string;
	items: readonly NeedsYouItem[];
	onStart: BoardActions["onStart"];
	onOpen: BoardActions["onOpen"];
	onOverview: (projectId: string) => void;
	onShowProjects: () => void;
	onPickFolder: () => Promise<string | null>;
}) {
	// A removed project leaves the board of them all.
	const project = projects.projects.find(({ id }) => id === projectId);
	return (
		<main className="n-page">
			{project ? (
				<>
					<ProjectHeading
						onBack={onShowProjects}
						onPickFolder={onPickFolder}
						onTab={(tab) => {
							if (tab === "overview") onOverview(project.id);
						}}
						onUpdate={(patch) => projects.update(project.id, patch)}
						project={project}
						tab="board"
					/>
					<PlanButton onStart={onStart} project={project} />
				</>
			) : (
				<h1 className="n-page-title">Board</h1>
			)}
			{projects.error ? (
				<p className="mt-6 text-sm text-destructive" role="alert">
					{projects.error}
				</p>
			) : null}
			{projects.isLoading ? null : (
				<Board
					onAdd={projects.addCard}
					onMove={projects.moveCard}
					onOpen={onOpen}
					onRemove={projects.removeCard}
					onStart={onStart}
					projects={project ? [project] : projects.projects}
					waiting={waitingSessions(items)}
				/>
			)}
		</main>
	);
}
