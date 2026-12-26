import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import {
	type CheckpointEntry,
	findFolderCheckpointStore,
	folderSnapshotCoverage,
	readSessionCheckpointHistory,
	SqliteSessionStore,
} from "@cline/core";
import { findProjectByFolder, recordMadeFiles } from "./projects";
import { getSessionChanges, localGit } from "./session-changes";
import { readWorkspacePath } from "./session-config";
import { LOCAL_ENVIRONMENT_ID, type SidecarContext } from "./types";

type JobRecord = {
	folder: string | undefined;
	checkpoints: CheckpointEntry[];
};

/** The folder a conversation works in and the copies made before its jobs. */
export async function readJobRecord(
	ctx: SidecarContext,
	sessionId: string,
): Promise<JobRecord> {
	const manager = ctx.runtimeBindings.get(LOCAL_ENVIRONMENT_ID)?.sessionManager;
	const live = await manager?.get(sessionId).catch(() => undefined);
	let checkpoints = readSessionCheckpointHistory(live ?? undefined);
	let folder =
		readWorkspacePath(ctx.liveSessions.get(sessionId)?.config) ??
		readWorkspacePath(live ?? undefined);
	if (checkpoints.length === 0 || !folder) {
		try {
			// Finished conversations may only be in the local store.
			const stored = new SqliteSessionStore().get(sessionId);
			if (checkpoints.length === 0)
				checkpoints = readSessionCheckpointHistory(stored ?? undefined);
			folder ??= readWorkspacePath(stored ?? undefined);
		} catch {
			// Nothing stored for this conversation.
		}
	}
	return { folder, checkpoints };
}

/** The copy made before the last job; undefined when that job has none. */
export function lastJobCheckpoint(
	ctx: SidecarContext,
	sessionId: string,
	checkpoints: readonly CheckpointEntry[],
): CheckpointEntry | undefined {
	const last = checkpoints.reduce<CheckpointEntry | undefined>(
		(best, entry) => (!best || entry.runCount > best.runCount ? entry : best),
		undefined,
	);
	const startedAt = ctx.liveSessions.get(sessionId)?.turnStartedAt ?? 0;
	return last && last.createdAt >= startedAt ? last : undefined;
}

/** Whether undoing the job now running would put all these files back. */
export async function hasUndoCopy(
	ctx: SidecarContext,
	sessionId: string,
	targets: readonly string[],
): Promise<boolean> {
	const { folder, checkpoints } = await readJobRecord(ctx, sessionId);
	const checkpoint = lastJobCheckpoint(ctx, sessionId, checkpoints);
	if (!folder || !checkpoint || !(await findFolderCheckpointStore(folder)))
		return false;
	const session = ctx.liveSessions.get(sessionId);
	const startedAt = session?.turnStartedAt;
	const made =
		session?.madeByTurn?.startedAt === startedAt
			? session?.madeByTurn?.paths
			: undefined;
	const making: string[] = [];
	for (const path of targets) {
		const undo = await folderSnapshotCoverage(folder, checkpoint.ref, path);
		if (!undo) return false;
		if (undo === "restore" || made?.has(path)) continue;
		// Someone else put it there since the copy: undo would lose their version.
		if (existsSync(path)) return false;
		making.push(path);
	}
	if (session && startedAt !== undefined && making.length > 0)
		session.madeByTurn = {
			startedAt,
			paths: new Set([...(made ?? []), ...making]),
		};
	return true;
}

/** Notes the files a job made in its project. True when it had a project. */
export async function recordJobFiles(
	ctx: SidecarContext,
	sessionId: string,
): Promise<boolean> {
	const { folder, checkpoints } = await readJobRecord(ctx, sessionId);
	const checkpoint = lastJobCheckpoint(ctx, sessionId, checkpoints);
	if (!folder || !checkpoint || !findProjectByFolder(folder)) return false;
	const store = await findFolderCheckpointStore(folder);
	const root =
		store?.folder ??
		(await localGit(folder)(["rev-parse", "--show-toplevel"])).trim();
	const { lastTurn } = await getSessionChanges(
		localGit(root, store?.gitDir),
		root,
		[checkpoint],
	);
	recordMadeFiles(
		folder,
		lastTurn.files
			.filter((file) => file.status === "A")
			.map((file) =>
				relative(store ? root : folder, join(root, file.path))
					.split(sep)
					.join("/"),
			)
			.filter((path) => !path.startsWith("../")),
	);
	return true;
}
