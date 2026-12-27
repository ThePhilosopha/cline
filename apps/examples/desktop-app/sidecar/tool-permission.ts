import { lstat, realpath } from "node:fs/promises";
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
	sep,
} from "node:path";
import type { Project } from "./projects";

/** Files that tell the assistant how to behave. */
const INSTRUCTION_FILES = new Set(["agents.md", "claude.md", "skill.md"]);
/** Tools that change the one file they name. */
const PATH_TOOLS = new Set([
	"editor",
	"edit_document",
	"create_document",
	"save_spreadsheet",
]);
export const FILE_CHANGE_TOOLS = new Set([...PATH_TOOLS, "apply_patch"]);
const PATCH_FRAME = /^\*\*\* (Begin Patch|End Patch|End of File)/;
const PATCH_TARGET =
	/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/;

/**
 * Every path a file change would touch, or undefined if that is not certain.
 * Stricter than the engine's own reader: a line that merely looks like a patch
 * instruction counts as one, so no target can be missed.
 */
function targetPaths(toolName: string, input: unknown): string[] | undefined {
	if (!input || typeof input !== "object") return undefined;
	const { path, input: patch } = input as { path?: unknown; input?: unknown };
	if (PATH_TOOLS.has(toolName))
		return typeof path === "string" && path ? [path] : undefined;
	if (toolName !== "apply_patch" || typeof patch !== "string") return undefined;
	const paths: string[] = [];
	for (const raw of patch.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line.startsWith("***") || PATCH_FRAME.test(line)) continue;
		const target = PATCH_TARGET.exec(line)?.[1]?.trim();
		if (!target) return undefined;
		paths.push(target);
	}
	return paths.length > 0 ? paths : undefined;
}

/** Where a write would land once every link on the way is followed. */
export async function realTarget(path: string): Promise<string> {
	try {
		return await realpath(path);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	const exists = await lstat(path).then(
		() => true,
		() => false,
	);
	// A link to something missing: writing would create it wherever it points.
	if (exists) throw new Error("dangling link");
	const parent = dirname(path);
	if (parent === path) throw new Error("no existing parent");
	return join(await realTarget(parent), basename(path));
}

function isOrdinaryFileInside(folder: string, path: string): boolean {
	const local = relative(folder, path);
	if (!local || isAbsolute(local)) return false;
	const parts = local.split(sep);
	// Covers ".." as well as hidden files and folders.
	return (
		!parts.some((part) => part.startsWith(".")) &&
		!INSTRUCTION_FILES.has((parts.at(-1) ?? "").toLowerCase())
	);
}

/** Whether a file change is safe enough to make without asking first. */
export async function mayRunWithoutAsking(input: {
	toolName: string;
	input: unknown;
	cwd: string;
	project: Project | undefined;
	/** Whether an undo would put every one of these real paths back. */
	hasUndoCopy: (targets: string[]) => Promise<boolean>;
}): Promise<boolean> {
	const { cwd, project } = input;
	if (!project || project.askBeforeChanges || !cwd) return false;
	try {
		const paths = targetPaths(input.toolName, input.input);
		if (!paths) return false;
		const folder = await realpath(cwd);
		const landings: string[] = [];
		for (const path of paths) {
			const target = resolve(cwd, path);
			const landing = await realTarget(target);
			if (!isOrdinaryFileInside(folder, landing)) return false;
			landings.push(landing);
			// The name as asked for, too: "x -> notes.txt" must not hide "AGENTS.md".
			if (INSTRUCTION_FILES.has(basename(target).toLowerCase())) return false;
		}
		return await input.hasUndoCopy(landings);
	} catch {
		return false;
	}
}
