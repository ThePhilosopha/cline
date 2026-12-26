import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trustWorkspace } from "@cline/shared/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFolderSnapshot } from "../../../../sdk/packages/core/src/session/folder-checkpoints";
import { handleChatSessionCommand } from "./chat-session";
import { createSidecarContext, handleCoreSessionEvent } from "./context";
import { patchJobNote, readJobNote } from "./job-notes";
import { bringBackJob, getJobUndoState, undoJob } from "./job-undo";
import { addProjectFile, createProject, listProjectFiles } from "./projects";
import { localRuntimeContext } from "./session-test-helpers";
import type { LiveSession, SidecarContext } from "./types";

let root: string;
let folder: string;
const file = (name: string) => join(folder, name);

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-undo-")));
	folder = join(root, "Client files");
	mkdirSync(folder);
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	writeFileSync(file("letter.txt"), "before");
	writeFileSync(file("old.txt"), "old");
	trustWorkspace(folder);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const live = (extra: Partial<LiveSession> = {}): LiveSession => ({
	config: { cwd: folder, workspaceRoot: folder, provider: "p", model: "m" },
	messages: [{ role: "user", content: "hi" }] as LiveSession["messages"],
	promptsInQueue: [],
	busy: false,
	startedAt: 0,
	status: "idle",
	...extra,
});

/** A finished job that changed one file, made one and deleted one. */
async function afterJob(manager = {}) {
	const ref = await createFolderSnapshot(folder, "s1", 1);
	const history = ref ? [{ ref, createdAt: Date.now(), runCount: 1 }] : [];
	writeFileSync(file("letter.txt"), "after");
	writeFileSync(file("Listing.docx"), "made");
	rmSync(file("old.txt"));
	const context = () =>
		Object.assign(
			createSidecarContext(root),
			localRuntimeContext(
				{
					get: vi.fn(async () => ({
						cwd: folder,
						metadata: { checkpoint: { history } },
					})),
					updateSessionConnection: vi.fn(async () => {}),
					...manager,
				},
				{ sessionIds: ["s1"], workspaceRoot: folder },
			),
			{ liveSessions: new Map([["s1", live()]]) },
		) as unknown as SidecarContext;
	return { ctx: context(), context };
}

const look = () =>
	["letter.txt", "Listing.docx", "old.txt"].map((name) =>
		existsSync(file(name)) ? readFileSync(file(name), "utf8") : null,
	);

describe("undoing a job", () => {
	it("undo restores a changed file, removes a made file and restores a deleted one", async () => {
		const { ctx } = await afterJob();
		expect(await getJobUndoState(ctx, "s1")).toEqual({
			state: "can-undo",
			runCount: 1,
		});
		expect(await undoJob(ctx, "s1")).toEqual({ state: "undone", runCount: 1 });
		expect(look()).toEqual(["before", null, "old"]);
		expect(ctx.liveSessions.get("s1")?.messages).toHaveLength(1);
	});

	it("still offers bring back after a restart, and it returns all three", async () => {
		const { ctx, context } = await afterJob();
		await undoJob(ctx, "s1");
		const restarted = context();
		expect(await getJobUndoState(restarted, "s1")).toMatchObject({
			state: "undone",
		});
		expect(await bringBackJob(restarted, "s1")).toMatchObject({
			state: "can-undo",
		});
		expect(look()).toEqual(["after", "made", null]);
	});

	it("refuses while another job is working in the folder", async () => {
		const { ctx } = await afterJob();
		ctx.liveSessions.set("s2", live({ busy: true, status: "running" }));
		await expect(undoJob(ctx, "s1")).rejects.toThrow(
			"Another job is still working in this folder.",
		);
		expect(look()).toEqual(["after", "made", null]);
	});

	it("refuses while a job works in a folder inside or around it", async () => {
		mkdirSync(file("Smith"));
		const { ctx } = await afterJob();
		for (const cwd of [file("Smith"), root]) {
			ctx.liveSessions.set(
				"s2",
				live({ busy: true, status: "running", config: { cwd } as never }),
			);
			await expect(undoJob(ctx, "s1")).rejects.toThrow(
				"Another job is still working in this folder.",
			);
		}
	});

	it("starts no job inside a folder being put back", async () => {
		const { ctx } = await afterJob();
		ctx.restoringWorkspacePaths.add(root);
		await expect(
			handleChatSessionCommand(ctx, {
				action: "send",
				sessionId: "s1",
				prompt: "Go",
			}),
		).rejects.toThrow("still putting files back");
	});

	it("keeps bring back and the earlier question when a message fails to go", async () => {
		const send = vi.fn().mockRejectedValue(new Error("offline"));
		const { ctx } = await afterJob({ send });
		await undoJob(ctx, "s1");
		const openQuestion = {
			requestId: "q",
			question: "Which?",
			options: [],
			createdAt: "2026-12-24T00:00:00.000Z",
		};
		patchJobNote("s1", { openQuestion });
		await handleChatSessionCommand(ctx, {
			action: "send",
			sessionId: "s1",
			prompt: "Go",
		});
		expect(send).toHaveBeenCalled();
		expect(readJobNote("s1").openQuestion).toEqual(openQuestion);
		expect(await getJobUndoState(ctx, "s1")).toMatchObject({ state: "undone" });
	});

	it("reports tracked-elsewhere for a Git folder", async () => {
		execFileSync("git", ["init", "-q", folder]);
		const { ctx } = await afterJob();
		expect(await getJobUndoState(ctx, "s1")).toEqual({
			state: "unavailable",
			reason: "tracked-elsewhere",
		});
	});

	it("reports too-large when the folder was never copied", async () => {
		const { ctx } = await afterJob();
		rmSync(join(root, "data", "folder-checkpoints"), { recursive: true });
		expect(await getJobUndoState(ctx, "s1")).toEqual({
			state: "unavailable",
			reason: "too-large",
		});
		await expect(undoJob(ctx, "s1")).rejects.toThrow("cannot be undone");
	});

	it("does not undo an earlier job when the last one was not copied", async () => {
		const { ctx } = await afterJob();
		const session = ctx.liveSessions.get("s1") as LiveSession;
		session.turnStartedAt = Date.now() + 60_000;
		expect(await getJobUndoState(ctx, "s1")).toEqual({
			state: "unavailable",
			reason: "no-copy",
		});
	});

	it("the next message says which design was chosen, once", async () => {
		const send = vi.fn(async (_input: { prompt: string }) => ({
			text: "ok",
			finishReason: "completed",
		}));
		const { ctx } = await afterJob({ send });
		patchJobNote("s1", {
			picked: { file: "Notes (polished).docx", from: "Notes.docx" },
		});
		for (const prompt of ["Add a date", "And more"])
			await handleChatSessionCommand(ctx, {
				action: "send",
				sessionId: "s1",
				prompt,
			});
		expect(send.mock.calls.map(([input]) => input.prompt)).toEqual([
			'Add a date\n\n(I chose a design. It is saved as "Notes (polished).docx": make further changes there and leave "Notes.docx" as it is.)',
			"And more",
		]);
	});

	it("the next message says the changes were undone, once", async () => {
		const send = vi.fn(async (_input: { prompt: string }) => ({
			text: "ok",
			finishReason: "completed",
		}));
		const { ctx } = await afterJob({ send });
		await undoJob(ctx, "s1");
		for (const prompt of ["Try again", "And more"])
			await handleChatSessionCommand(ctx, {
				action: "send",
				sessionId: "s1",
				prompt,
			});
		expect(send.mock.calls.map(([input]) => input.prompt)).toEqual([
			"Try again\n\n(I undid the file changes from your last job.)",
			"And more",
		]);
		expect(await getJobUndoState(ctx, "s1")).not.toMatchObject({
			state: "undone",
		});
	});
});

it("records files a job made, but not ones the user added", async () => {
	const project = createProject({ name: "A", goal: "", folder });
	const { ctx } = await afterJob();
	addProjectFile(project.id, "Survey.pdf", Buffer.from("x"));
	handleCoreSessionEvent(ctx, {
		type: "agent_event",
		payload: {
			sessionId: "s1",
			event: {
				type: "done",
				reason: "completed",
				text: "",
				iterations: 1,
				usage: { inputTokens: 0, outputTokens: 0 },
			},
		},
	});
	await vi.waitFor(() =>
		expect(
			Object.fromEntries(
				listProjectFiles(project.id).files.map((f) => [f.path, f.madeByNimble]),
			),
		).toEqual({
			"letter.txt": false,
			"Listing.docx": true,
			"Survey.pdf": false,
		}),
	);
});
