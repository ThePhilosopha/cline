import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
	captureFolderState,
	findFolderCheckpointStore,
	restoreFolderSnapshot,
} from "@cline/core";
import { withWorkspaceRestoreLock } from "./chat-session";
import { lastJobCheckpoint, readJobRecord } from "./job-files";
import { patchJobNote, readJobNote } from "./job-notes";
import type { SidecarContext } from "./types";

const execFileAsync = promisify(execFile);
const CANNOT_UNDO = "The changes from this job cannot be undone.";

export type JobUndoState =
	| { state: "can-undo"; runCount: number }
	| { state: "undone"; runCount: number }
	| {
			state: "unavailable";
			reason: "too-large" | "tracked-elsewhere" | "no-copy";
	  };

type UndoSource = {
	folder: string;
	state: JobUndoState;
	ref: string;
};

async function whyNoCopy(
	folder: string,
): Promise<"too-large" | "tracked-elsewhere" | "no-copy"> {
	try {
		await execFileAsync("git", ["-C", folder, "rev-parse", "--git-dir"], {
			windowsHide: true,
			env: { ...process.env, LC_ALL: "C" },
		});
		return "tracked-elsewhere";
	} catch (error) {
		// A plain folder is always copied unless it is over the size limits.
		return String((error as { stderr?: unknown }).stderr ?? "").includes(
			"not a git repository",
		)
			? "too-large"
			: "no-copy";
	}
}

async function readUndoSource(
	ctx: SidecarContext,
	sessionId: string,
): Promise<UndoSource> {
	const unavailable = (
		reason: "too-large" | "tracked-elsewhere" | "no-copy",
		folder = "",
	): UndoSource => ({
		folder,
		state: { state: "unavailable", reason },
		ref: "",
	});
	const { folder, checkpoints } = await readJobRecord(ctx, sessionId);
	if (!folder) return unavailable("no-copy");
	if (!(await findFolderCheckpointStore(folder)))
		return unavailable(await whyNoCopy(folder), folder);
	const checkpoint = lastJobCheckpoint(ctx, sessionId, checkpoints);
	if (!checkpoint) return unavailable("no-copy", folder);
	const { runCount, ref } = checkpoint;
	const { undone } = readJobNote(sessionId);
	return undone?.runCount === runCount
		? { folder, state: { state: "undone", runCount }, ref: undone.ref }
		: { folder, state: { state: "can-undo", runCount }, ref };
}

export async function getJobUndoState(
	ctx: SidecarContext,
	sessionId: string,
): Promise<JobUndoState> {
	return (await readUndoSource(ctx, sessionId)).state;
}

/** Swaps the folder with a stored copy, keeping a copy of what it replaces. */
async function swapFolder(
	ctx: SidecarContext,
	sessionId: string,
	from: "can-undo" | "undone",
): Promise<JobUndoState> {
	const { folder } = await readUndoSource(ctx, sessionId);
	if (!folder) throw new Error(CANNOT_UNDO);
	return await withWorkspaceRestoreLock(ctx, folder, async () => {
		const { state, ref } = await readUndoSource(ctx, sessionId);
		if (state.state === "unavailable") throw new Error(CANNOT_UNDO);
		// Pressed twice, or in two windows: the first press already did it.
		if (state.state !== from) return state;
		const current = await captureFolderState(folder);
		if (!current) throw new Error(CANNOT_UNDO);
		try {
			if (!(await restoreFolderSnapshot(folder, ref)))
				throw new Error(CANNOT_UNDO);
			patchJobNote(sessionId, {
				undone:
					from === "can-undo"
						? { runCount: state.runCount, ref: current }
						: undefined,
			});
		} catch (error) {
			await restoreFolderSnapshot(folder, current);
			throw error;
		}
		return {
			state: from === "can-undo" ? "undone" : "can-undo",
			runCount: state.runCount,
		};
	});
}

export async function undoJob(
	ctx: SidecarContext,
	sessionId: string,
): Promise<JobUndoState> {
	return await swapFolder(ctx, sessionId, "can-undo");
}

export async function bringBackJob(
	ctx: SidecarContext,
	sessionId: string,
): Promise<JobUndoState> {
	return await swapFolder(ctx, sessionId, "undone");
}
