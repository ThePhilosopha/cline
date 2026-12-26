import { execFile as execFileCallback } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import {
	appendFile,
	lstat,
	mkdir,
	opendir,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
	sep,
} from "node:path";
import { promisify } from "node:util";
import { resolveClineDataDir } from "@cline/shared/storage";

/**
 * Undo for folders that are not Git repositories.
 *
 * Each folder gets a private Git store in the data directory. Nothing is ever
 * written into the folder itself except the files an undo puts back. A
 * snapshot is a commit of every file; restoring one compares it with the
 * folder and touches only the files that differ, so everything else keeps its
 * dates and Finder tags.
 */

const execFile = promisify(execFileCallback);
const MAX_GIT_OUTPUT = 64 * 1024 * 1024;
const CHECKPOINT_REFS = "refs/cline/checkpoints/";
const STALE_LOCK_MS = 10 * 60 * 1000;
/** Never copied and never touched by an undo. */
const SKIPPED_NAMES = new Set([".DS_Store", "node_modules"]);
/** A snapshot copies the folder, so larger folders go without undo. */
const MAX_FILES = 10_000;
const MAX_BYTES = 500 * 1024 * 1024;

/** The user's own Git settings must not change what a snapshot stores. */
const STORE_CONFIG = `[core]
	bare = false
	autocrlf = false
	excludesFile = /dev/null
	attributesFile = /dev/null
	hooksPath = /dev/null
	fsmonitor = false
	ignorestat = false
	splitIndex = false
[user]
	name = Nimble
	email = nimble@localhost
`;

function realFolder(cwd: string): string {
	const path = resolve(cwd);
	try {
		return realpathSync(path);
	} catch {
		// Not created yet: resolve links in the part that exists.
		const parent = dirname(path);
		return parent === path ? path : join(realFolder(parent), basename(path));
	}
}

function storePath(folder: string): string {
	return join(
		resolveClineDataDir(),
		"folder-checkpoints",
		createHash("sha256").update(folder).digest("hex").slice(0, 32),
	);
}

async function git(folder: string, args: string[]): Promise<string> {
	const { stdout } = await execFile(
		"git",
		["-C", folder, `--git-dir=${storePath(folder)}`, ...args],
		{ windowsHide: true, maxBuffer: MAX_GIT_OUTPUT },
	);
	return stdout.trim();
}

/** False for real repositories, and when Git is missing or refuses to answer. */
async function isPlainFolder(folder: string): Promise<boolean> {
	try {
		await execFile("git", ["-C", folder, "rev-parse", "--git-dir"], {
			windowsHide: true,
			env: { ...process.env, LC_ALL: "C" },
		});
		return false;
	} catch (error) {
		return String((error as { stderr?: unknown }).stderr ?? "").includes(
			"not a git repository",
		);
	}
}

function contains(parent: string, child: string): boolean {
	const path = relative(parent, realFolder(child));
	return !path.startsWith("..") && !isAbsolute(path);
}

async function isSmallEnough(folder: string): Promise<boolean> {
	// The home folder, a whole disk, or anything holding the stores themselves.
	if (contains(folder, homedir()) || contains(folder, resolveClineDataDir())) {
		return false;
	}
	let files = 0;
	let bytes = 0;
	const pending = [folder];
	for (let dir = pending.pop(); dir; dir = pending.pop()) {
		for await (const entry of await opendir(dir)) {
			if (SKIPPED_NAMES.has(entry.name)) continue;
			const path = join(dir, entry.name);
			if (entry.isDirectory()) {
				pending.push(path);
				continue;
			}
			files += 1;
			bytes += (await lstat(path)).size;
			if (files > MAX_FILES || bytes > MAX_BYTES) return false;
		}
	}
	return true;
}

const queues = new Map<string, Promise<unknown>>();

/** Chats can share a folder, and its store has a single index. */
function inOrder<T>(folder: string, task: () => Promise<T>): Promise<T> {
	const result = (queues.get(folder) ?? Promise.resolve()).then(task, task);
	const settled = result.then(
		() => undefined,
		() => undefined,
	);
	queues.set(folder, settled);
	void settled.then(() => {
		if (queues.get(folder) === settled) queues.delete(folder);
	});
	return result;
}

async function ensureStore(folder: string): Promise<void> {
	const store = storePath(folder);
	if (existsSync(store)) {
		// Left behind when the app is killed mid-snapshot; blocks every later one.
		const lock = join(store, "index.lock");
		const age = await stat(lock).then(
			({ mtimeMs }) => Date.now() - mtimeMs,
			() => 0,
		);
		if (age > STALE_LOCK_MS) await rm(lock, { force: true });
		return;
	}
	const draft = `${store}.${randomUUID()}`;
	// 0700: the store holds copies of the user's documents.
	await mkdir(draft, { recursive: true, mode: 0o700 });
	try {
		await execFile("git", ["init", "--quiet", "--bare", "--template=", draft], {
			windowsHide: true,
		});
		await appendFile(join(draft, "config"), STORE_CONFIG);
		await execFile(
			"git",
			["config", "-f", join(draft, "config"), "core.worktree", folder],
			{ windowsHide: true },
		);
		await mkdir(join(draft, "info"), { recursive: true });
		await writeFile(
			join(draft, "info", "exclude"),
			`${[...SKIPPED_NAMES].join("\n")}\n`,
		);
		// Outranks any .gitattributes in the folder: store bytes exactly as is.
		await writeFile(
			join(draft, "info", "attributes"),
			"* -text -ident !filter !eol !working-tree-encoding\n",
		);
		await rename(draft, store);
	} catch (error) {
		await rm(draft, { recursive: true, force: true });
		throw error;
	}
}

async function snapshot(folder: string, ref: string): Promise<string> {
	await git(folder, ["add", "--all", "--", "."]);
	const tree = await git(folder, ["write-tree"]);
	const commit = await git(folder, ["commit-tree", tree, "-m", ref]);
	await git(folder, ["update-ref", ref, commit]);
	return commit;
}

/** Undefined when the folder is a Git repository or too large to copy. */
export async function createFolderSnapshot(
	cwd: string,
	sessionId: string,
	runCount: number,
): Promise<string | undefined> {
	const folder = realFolder(cwd);
	return await inOrder(folder, async () => {
		if (!(await isPlainFolder(folder)) || !(await isSmallEnough(folder))) {
			return undefined;
		}
		await ensureStore(folder);
		return await snapshot(folder, `${CHECKPOINT_REFS}${sessionId}/${runCount}`);
	});
}

/**
 * The store with a folder's snapshots, for reading them with Git. Undefined
 * for Git repositories, folders without snapshots, and folders that have
 * since grown past the limits.
 */
export async function findFolderCheckpointStore(
	cwd: string,
): Promise<{ folder: string; gitDir: string } | undefined> {
	const folder = realFolder(cwd);
	const gitDir = storePath(folder);
	return existsSync(gitDir) &&
		(await isPlainFolder(folder)) &&
		(await isSmallEnough(folder))
		? { folder, gitDir }
		: undefined;
}

/** `git` arguments that reach a folder's snapshots, wherever they are kept. */
export async function checkpointGitArgs(cwd: string): Promise<string[]> {
	const folder = realFolder(cwd);
	const gitDir = storePath(folder);
	return existsSync(gitDir) && (await isPlainFolder(folder))
		? ["-C", folder, `--git-dir=${gitDir}`]
		: ["-C", cwd];
}

/**
 * Stores the folder as it is now, before an undo replaces it. The copy stays
 * in the store, so nothing an undo removes is truly lost. Undefined when the
 * folder has no store.
 */
export async function captureFolderState(
	cwd: string,
): Promise<string | undefined> {
	const store = await findFolderCheckpointStore(cwd);
	if (!store) return undefined;
	return await inOrder(store.folder, async () => {
		await ensureStore(store.folder);
		return await snapshot(
			store.folder,
			`refs/cline/before-restore/${Date.now()}-${randomUUID()}`,
		);
	});
}

/**
 * What an undo to `ref` would do with the file at `path`, a real path inside
 * the folder: "restore" puts its old contents back, "remove" deletes it.
 * Undefined when snapshots leave the file out, so an undo cannot help.
 */
export async function folderSnapshotCoverage(
	cwd: string,
	ref: string,
	path: string,
): Promise<"restore" | "remove" | undefined> {
	const folder = realFolder(cwd);
	const local = relative(folder, path);
	if (!local || local.startsWith("..") || isAbsolute(local)) return undefined;
	// A repository inside the folder is stored as a mere reference.
	for (let dir = dirname(path); dir !== folder; dir = dirname(dir)) {
		if (existsSync(join(dir, ".git"))) return undefined;
	}
	const name = local.split(sep).join("/");
	const kind = await git(folder, ["cat-file", "-t", `${ref}:${name}`]).catch(
		() => "",
	);
	if (kind === "blob") return "restore";
	try {
		await git(folder, ["check-ignore", "--quiet", "--", `./${name}`]);
		return undefined;
	} catch (error) {
		// Git answers 1 for "not ignored"; anything else is a real failure.
		return (error as { code?: unknown }).code === 1 ? "remove" : undefined;
	}
}

/** Puts the folder back to a snapshot. False when the folder has no store. */
export async function restoreFolderSnapshot(
	cwd: string,
	ref: string,
): Promise<boolean> {
	const store = await findFolderCheckpointStore(cwd);
	if (!store) return false;
	return await inOrder(store.folder, async () => {
		const tree = await git(store.folder, [
			"rev-parse",
			"--verify",
			`${ref}^{tree}`,
		]);
		// Git only replaces or removes files its index knows about.
		await git(store.folder, ["add", "--all", "--", "."]);
		await git(store.folder, ["read-tree", "--reset", "-u", tree]);
		return true;
	});
}

/** Frees the space of deleted snapshots, or the whole store once unused. */
export async function cleanUpFolderStore(cwd: string): Promise<void> {
	const folder = realFolder(cwd);
	const store = storePath(folder);
	if (!existsSync(store)) return;
	await inOrder(folder, async () => {
		const remaining = await git(folder, [
			"for-each-ref",
			"--count=1",
			"--format=%(refname)",
			CHECKPOINT_REFS,
		]);
		if (!remaining) {
			await rm(store, { recursive: true, force: true });
			return;
		}
		await git(folder, ["gc", "--quiet", "--prune=1.hour.ago"]);
	});
}
