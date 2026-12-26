import type { NeedsYouItem } from "@/hooks/use-needs-you";
import type { ProjectSummary } from "@/hooks/use-projects";
import type { SessionThread } from "@/hooks/use-session-history";
import { sessionKey } from "@/lib/session-identity";
import { normalizeWorkspacePath } from "@/lib/workspace-paths";

export type HomeThread = Pick<
	SessionThread,
	"id" | "title" | "status" | "time" | "workspacePath"
>;

export function sameFolder(a: string, b: string): boolean {
	return Boolean(a) && normalizeWorkspacePath(a) === normalizeWorkspacePath(b);
}

export function projectForFolder(
	projects: readonly ProjectSummary[],
	folder: string | undefined,
): ProjectSummary | undefined {
	return folder
		? projects.find((project) => sameFolder(folder, project.folder))
		: undefined;
}

export function isRunning(thread: HomeThread): boolean {
	return thread.status === "running" || thread.status === "provisioning";
}

const UNITS: Record<string, string> = { m: "minute", h: "hour", d: "day" };

/** "3h", as history rows carry it, in words. */
export function timeAgo(time: string): string {
	const [, count, unit] = /^(\d+)([mhd])$/.exec(time) ?? [];
	if (!count || !unit) return "just now";
	return `${count} ${UNITS[unit]}${count === "1" ? "" : "s"} ago`;
}

/** The threads and waiting items that belong to one project. */
export function forProject<T extends HomeThread, I extends NeedsYouItem>(
	project: ProjectSummary,
	threads: readonly T[],
	items: readonly I[],
): { threads: T[]; items: I[] } {
	const own = threads.filter((thread) =>
		sameFolder(project.folder, thread.workspacePath),
	);
	const ids = new Set(own.map(({ id }) => id));
	return {
		threads: own,
		items: items.filter((item) => ids.has(sessionKey(item))),
	};
}
