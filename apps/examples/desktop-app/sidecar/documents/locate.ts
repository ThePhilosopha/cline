/**
 * Holding the files a tool names to the conversation's own folder. Kept apart
 * from the tools so that a doomed request can be refused before anyone is asked.
 */

import { existsSync, realpathSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { sessionAttachmentsDir } from "../attachments";
import { readWorkspacePath } from "../session-config";
import { realTarget } from "../tool-permission";
import type { SidecarContext } from "../types";

export const EXISTS =
	"A file with that name already exists. Choose another name.";
const OUTSIDE = "That file is outside this folder.";
const NO_FOLDER =
	"This conversation has no folder, so Nimble cannot open or save files in it. Ask the person to start a new conversation.";

function isInside(folder: string, target: string): boolean {
	const local = relative(folder, target);
	return (
		local !== "" &&
		local !== ".." &&
		!local.startsWith(`..${sep}`) &&
		!isAbsolute(local)
	);
}

/**
 * A file the assistant named, held to the conversation's own folder. When only
 * reading, files the person attached count too.
 */
export async function locateFile(
	ctx: SidecarContext,
	sessionId: string,
	cwd: string,
	given: string,
	reading = false,
) {
	// A conversation without a folder of its own is only given one at its start.
	const known =
		readWorkspacePath(ctx.liveSessions.get(sessionId)?.config) || cwd.trim();
	// An empty path would mean wherever Nimble itself is running.
	if (!known) throw new Error(NO_FOLDER);
	const folder = realpathSync(known);
	const outside = () =>
		new Error(
			reading
				? `${OUTSIDE} Use a file in this folder or one the person attached, with its exact path.`
				: `${OUTSIDE} Call the tool again with only the file name, such as ${basename(given)}.`,
		);
	const target = await realTarget(resolve(folder, given)).catch(() => {
		throw outside();
	});
	const added = sessionAttachmentsDir(sessionId);
	if (
		!isInside(folder, target) &&
		!(reading && existsSync(added) && isInside(realpathSync(added), target))
	) {
		throw outside();
	}
	return { folder, target };
}

/** Where a tool may make a new file. */
export async function locateNew(
	ctx: SidecarContext,
	sessionId: string,
	cwd: string,
	given: string,
): Promise<string> {
	const { target } = await locateFile(ctx, sessionId, cwd, given);
	if (existsSync(target)) throw new Error(EXISTS);
	return target;
}

/** The file save_spreadsheet is to copy. */
export async function locateSource(
	ctx: SidecarContext,
	sessionId: string,
	cwd: string,
	given: string,
): Promise<string> {
	const wrong = (why: string) =>
		new Error(
			`The file to copy (from) ${why}. Give the exact path of a file in this folder or one the person attached.`,
		);
	const { target } = await locateFile(ctx, sessionId, cwd, given, true).catch(
		() => {
			throw wrong("is outside this folder");
		},
	);
	if (!existsSync(target)) throw wrong("does not exist");
	return target;
}

/**
 * Why a tool held to this folder is certain to fail, so the person is never
 * asked to allow it. Undefined when it may work.
 */
export async function refusedFileCall(
	ctx: SidecarContext,
	sessionId: string,
	toolName: string,
	input: unknown,
): Promise<string | undefined> {
	const makes =
		toolName === "save_spreadsheet" || toolName === "create_document";
	if (!makes && toolName !== "edit_document") return undefined;
	const { path, from } = (input ?? {}) as { path?: unknown; from?: unknown };
	const session = ctx.liveSessions.get(sessionId);
	if (!session || typeof path !== "string" || !path) return undefined;
	const cwd = readWorkspacePath(session.config);
	if (!cwd) return `Not asked, so nothing was rejected. ${NO_FOLDER}`;
	if (!existsSync(cwd)) return undefined;
	try {
		if (makes) await locateNew(ctx, sessionId, cwd, path);
		else await locateFile(ctx, sessionId, cwd, path);
		if (toolName === "save_spreadsheet" && typeof from === "string" && from)
			await locateSource(ctx, sessionId, cwd, from);
	} catch (error) {
		const why = (error as Error).message;
		return `Not asked, so nothing was rejected. ${why}${why.includes("Call the tool") ? "" : " Call the tool again with that put right."} There is nothing to check with the person.`;
	}
	return undefined;
}
