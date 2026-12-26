import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	truncateSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createCheckpointHooks,
	deleteCheckpointRefs,
} from "../hooks/checkpoint-hooks";
import { buildCheckpointWorkspaceDiff } from "./checkpoint-diff";
import {
	applyCheckpointToWorktree,
	beginWorktreeRestoreTransaction,
	readSessionCheckpointHistory,
} from "./checkpoint-restore";
import {
	createFolderSnapshot,
	findFolderCheckpointStore,
} from "./folder-checkpoints";

/** Snapshots through the real hook, exactly as a chat turn does. */
async function takeSnapshot(cwd: string, sessionId = "chat") {
	let metadata: Record<string, unknown> | undefined;
	const hooks = createCheckpointHooks({
		cwd,
		sessionId,
		readSessionMetadata: async () => metadata,
		writeSessionMetadata: async (next) => {
			metadata = next;
		},
	});
	await hooks.beforeModel?.({
		snapshot: {
			agentId: "agent",
			conversationId: "conversation",
			iteration: 1,
			messages: [
				{
					id: "message",
					role: "user",
					content: [{ type: "text", text: "change it" }],
					createdAt: 1,
				},
			],
		},
	} as never);
	return readSessionCheckpointHistory({ metadata })[0];
}

describe("undo in a folder that is not a Git repository", () => {
	let root = "";
	let folder = "";
	const file = (name: string) => join(folder, name);
	const photo = Buffer.from([0xff, 0xd8, 0x00, 0x0d, 0x0a, 0x80]);

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "folder-checkpoints-"));
		folder = join(root, "Client files");
		vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
		mkdirSync(file("photos"), { recursive: true });
		writeFileSync(file("offer.txt"), "£250,000\r\n");
		writeFileSync(file("photos/front.jpg"), photo);
		writeFileSync(file("untouched.txt"), "same");
		// A stray attributes file must not make Git rewrite line endings.
		writeFileSync(file(".gitattributes"), "* text eol=lf\n");
	});
	afterEach(() => {
		vi.unstubAllEnvs();
		rmSync(root, { recursive: true, force: true });
	});

	it("puts back edited and deleted files and removes new ones", async () => {
		const longAgo = new Date("2020-01-01T00:00:00Z");
		utimesSync(file("untouched.txt"), longAgo, longAgo);
		const checkpoint = await takeSnapshot(folder);
		if (!checkpoint) throw new Error("No snapshot was taken");
		expect(existsSync(file(".git"))).toBe(false);

		writeFileSync(file("offer.txt"), "£1");
		rmSync(file("photos"), { recursive: true });
		mkdirSync(file("new"));
		writeFileSync(file("new/résumé draft.txt"), "extra");
		const diff = await buildCheckpointWorkspaceDiff(folder, checkpoint);
		expect(diff).toContainEqual(
			expect.objectContaining({
				leftContent: "£250,000\r\n",
				rightContent: "£1",
			}),
		);
		expect(diff).toHaveLength(3);

		const transaction = await beginWorktreeRestoreTransaction(folder);
		await applyCheckpointToWorktree(folder, checkpoint);
		expect(readFileSync(file("offer.txt"), "utf8")).toBe("£250,000\r\n");
		expect(readFileSync(file("photos/front.jpg")).equals(photo)).toBe(true);
		expect(existsSync(file("new"))).toBe(false);
		expect(statSync(file("untouched.txt")).mtime).toEqual(longAgo);

		await transaction.rollback();
		expect(readFileSync(file("offer.txt"), "utf8")).toBe("£1");
		expect(existsSync(file("photos"))).toBe(false);
		expect(readFileSync(file("new/résumé draft.txt"), "utf8")).toBe("extra");
	});

	it("keeps each chat's snapshots until that chat is deleted", async () => {
		const [first, second] = await Promise.all([
			takeSnapshot(folder, "one"),
			takeSnapshot(folder, "two"),
		]);
		expect(first && second).toBeTruthy();
		await deleteCheckpointRefs(folder, "one");
		expect(await findFolderCheckpointStore(folder)).toBeDefined();
		await deleteCheckpointRefs(folder, "two");
		await vi.waitFor(() =>
			expect(readdirSync(join(root, "data", "folder-checkpoints"))).toEqual([]),
		);
	});

	it("leaves large folders, the home folder and repositories alone", async () => {
		expect(await createFolderSnapshot(homedir(), "chat", 1)).toBeUndefined();
		expect(await createFolderSnapshot(root, "chat", 1)).toBeUndefined();

		const checkpoint = await takeSnapshot(folder);
		if (!checkpoint) throw new Error("No snapshot was taken");
		writeFileSync(file("film.mov"), "");
		truncateSync(file("film.mov"), 501 * 1024 * 1024);
		expect(await takeSnapshot(folder)).toBeUndefined();
		// Refuses rather than deleting a film it could not keep a copy of.
		await expect(
			applyCheckpointToWorktree(folder, checkpoint),
		).rejects.toThrow();
		expect(existsSync(file("film.mov"))).toBe(true);

		rmSync(file("film.mov"));
		execFileSync("git", ["init", "--quiet", folder]);
		expect(await createFolderSnapshot(folder, "chat", 2)).toBeUndefined();
	});
});
