import { PLAN_PROMPT } from "./board";

export type SessionHistoryStatus =
	| "running"
	| "completed"
	| "expired"
	| "failed"
	| "cancelled"
	| "provisioning"
	| "idle";

export type SessionMetadata = {
	title?: string;
	/**
	 * Pinned sessions. Stored in session metadata rather than desktop-local
	 * state so every client reading the session sees the same flag.
	 */
	pinned?: boolean;
	git?: {
		url?: string;
		branch?: string;
	};
	sessionHistoryOrigin?: {
		mode?: string;
		version?: string;
		trigger?: string;
	};
	/**
	 * Provenance the cron runner stamps onto sessions it starts (see
	 * `buildRunSessionMetadata` in @cline/core). The sidebar groups a
	 * schedule's runs by `scheduleId` and labels each with `scheduleRunNumber`.
	 */
	scheduleId?: string;
	scheduleName?: string;
	scheduleExecutionId?: string;
	scheduleRunNumber?: number;
	[key: string]: unknown;
};

export interface SessionScheduleInfo {
	scheduleId?: string;
	scheduleName?: string;
	runNumber?: number;
}

export const PINNED_METADATA_KEY = "pinned";

export interface SessionHistoryItem {
	sessionId: string;
	origin?: "local" | "cloud";
	repoUrl?: string;
	source?: string;
	status: SessionHistoryStatus;
	provider: string;
	model: string;
	cwd: string;
	workspaceRoot: string;
	environmentId: string;
	remoteEnvironment?: {
		id: string;
		name?: string;
		host?: string;
	};
	parentSessionId?: string;
	isSubagent?: boolean;
	prompt?: string;
	startedAt: string;
	endedAt?: string;
	lastActivityAt?: string;
	metadata?: SessionMetadata;
}

export const SCHEDULED_SESSION_SOURCE = "hub-schedule";
export const ALL_SESSION_SOURCES = "__all_session_sources__";

export function getSessionSource(
	session: Pick<SessionHistoryItem, "source" | "metadata">,
): string {
	const source = session.source?.trim();
	if (source) {
		return source;
	}
	return typeof session.metadata?.source === "string"
		? session.metadata.source.trim()
		: "";
}

export function getSessionSourceLabel(source: string): string {
	const knownLabel = {
		cli: "CLI",
		desktop: "Desktop",
		vscode: "VS Code",
		"vscode-webview": "VS Code",
	}[source.trim().toLowerCase()];
	if (knownLabel) {
		return knownLabel;
	}
	return source
		.trim()
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

export function getSessionSources<T extends { source?: string }>(
	sessions: readonly T[],
): string[] {
	return [
		...new Set(
			sessions
				.map((session) => session.source?.trim())
				.filter((source): source is string => Boolean(source)),
		),
	].sort((a, b) => a.localeCompare(b));
}

export function filterSessionsBySource<T extends { source?: string }>(
	sessions: readonly T[],
	source: string,
): T[] {
	if (source === ALL_SESSION_SOURCES) {
		return [...sessions];
	}
	return sessions.filter((session) => session.source?.trim() === source);
}

export function getSessionMetadataTitle(metadata?: SessionMetadata): string {
	if (!metadata) {
		return "";
	}
	return typeof metadata.title === "string" ? metadata.title.trim() : "";
}

const MAX_PLAIN_TITLE = 48;

/** A request as a short title, made here so it costs no AI credit. */
export function plainTitle(request: string): string {
	if (request.trim() === PLAN_PROMPT) return "Plan the next steps";
	const line = request.trim().split("\n")[0]?.trim() ?? "";
	const asked = line.replace(/^\/\S+\s+/, "");
	// Not before the eighth character, so "e.g." or "Hi." is not the title.
	const end = asked.slice(8).search(/[.!?](\s|$)/);
	const first = end < 0 ? asked : asked.slice(0, end + 8);
	if (first.length <= MAX_PLAIN_TITLE) return first;
	const cut = first.slice(0, MAX_PLAIN_TITLE + 1);
	const space = cut.lastIndexOf(" ");
	return `${cut.slice(0, space > 0 ? space : MAX_PLAIN_TITLE)}…`;
}

/**
 * The stored title is normally just the request again; that one is tidied.
 * One that somebody, or the assistant, chose is kept as it is.
 */
export function sessionTitle(stored: string, request: string): string {
	const asked = request.trim();
	if (!asked) return stored;
	const cut = stored.replace(/(\.{3}|…)$/, "");
	// Whole, or cut off by length. A short rename that merely starts the same
	// way is somebody's own words.
	const repeats =
		!stored ||
		cut === asked.split("\n")[0]?.trim() ||
		((cut !== stored || cut.length >= 70) && asked.startsWith(cut));
	return repeats ? plainTitle(asked) : stored;
}

export function getSessionMetadataPinned(metadata?: SessionMetadata): boolean {
	return metadata?.[PINNED_METADATA_KEY] === true;
}

export function getSessionMetadataIsScheduled(
	metadata?: SessionMetadata,
): boolean {
	const origin = metadata?.sessionHistoryOrigin;
	if (!origin || typeof origin !== "object" || Array.isArray(origin)) {
		return false;
	}
	return (
		typeof origin.trigger === "string" &&
		origin.trigger.trim() === SCHEDULED_SESSION_SOURCE
	);
}

export function getSessionMetadataSchedule(
	metadata?: SessionMetadata,
): SessionScheduleInfo {
	const scheduleId =
		typeof metadata?.scheduleId === "string" ? metadata.scheduleId.trim() : "";
	const scheduleName =
		typeof metadata?.scheduleName === "string"
			? metadata.scheduleName.trim()
			: "";
	const runNumber = metadata?.scheduleRunNumber;
	return {
		...(scheduleId ? { scheduleId } : {}),
		...(scheduleName ? { scheduleName } : {}),
		...(typeof runNumber === "number" &&
		Number.isInteger(runNumber) &&
		runNumber > 0
			? { runNumber }
			: {}),
	};
}

export function getSessionMetadataGitBranch(
	metadata?: SessionMetadata,
): string {
	const git = metadata?.git;
	if (!git || typeof git !== "object" || Array.isArray(git)) {
		return "";
	}
	return typeof git.branch === "string" ? git.branch.trim() : "";
}
