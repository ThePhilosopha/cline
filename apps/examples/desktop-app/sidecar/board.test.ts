import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLAN_PROMPT } from "../webview/lib/board";
import { boardTools } from "./board-tools";
import { handleChatSessionCommand } from "./chat-session";
import { handleCommand } from "./commands";
import { createSidecarContext, handleCoreSessionEvent } from "./context";
import {
	addTasks,
	createProject,
	forgetTaskSession,
	getProject,
	removeTask,
	setTaskDone,
	settleTask,
	startTask,
} from "./projects";
import { localRuntimeContext } from "./session-test-helpers";
import type { LiveSession, SidecarContext } from "./types";

let root: string;
let folder: string;
let id: string;

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-board-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	mkdirSync(join(root, "home"));
	({ folder, id } = createProject({ name: "Harbour", goal: "Listed" }));
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const cards = () =>
	getProject(id).tasks.map(({ title, done, sessionId }) => [
		title,
		done,
		sessionId,
	]);

describe("board cards", () => {
	it("adds trimmed cards once each", () => {
		expect(addTasks(id, ["  Book   viewings ", "", "Book viewings"])).toBe(1);
		expect(addTasks(id, ["Book viewings", "Write listing"])).toBe(1);
		expect(cards()).toEqual([
			["Book viewings", false, undefined],
			["Write listing", false, undefined],
		]);
	});

	it("makes a card when a job starts, one per conversation", () => {
		startTask(folder, "s1", "Write the listing");
		startTask(folder, "s1", "Make it shorter");
		expect(cards()).toEqual([["Write the listing", false, "s1"]]);
	});

	it("joins a job to the waiting card of the same name", () => {
		addTasks(id, ["Book viewings"]);
		startTask(folder, "s1", "Book  viewings");
		expect(cards()).toEqual([["Book viewings", false, "s1"]]);
	});

	it("starts a stopped card again without making a second one", () => {
		startTask(folder, "s1", "Write the listing");
		settleTask("s1", false);
		startTask(folder, "s2", "Write the listing");
		expect(cards()).toEqual([["Write the listing", false, "s2"]]);
	});

	it("finishes a card when its job finishes, and not when it stops", () => {
		startTask(folder, "s1", "Write the listing");
		expect(settleTask("s1", false)).toBe(true);
		expect(cards()[0][1]).toBe(false);
		settleTask("s1", true);
		expect(cards()[0][1]).toBe(true);
		startTask(folder, "s1", "One more change");
		expect(cards()[0][1]).toBe(false);
		expect(settleTask("nobody", true)).toBe(false);
	});

	it("makes no card for planning the board, or outside a project", () => {
		startTask(folder, "s1", PLAN_PROMPT);
		startTask(root, "s2", "Something else");
		expect(cards()).toEqual([]);
	});

	it("moves and removes a card by hand", () => {
		addTasks(id, ["Book viewings"]);
		const [{ id: task }] = getProject(id).tasks;
		setTaskDone(id, task, true);
		expect(cards()[0][1]).toBe(true);
		removeTask(id, task);
		expect(cards()).toEqual([]);
	});

	it("keeps the card when its conversation is deleted", () => {
		startTask(folder, "s1", "Write the listing");
		forgetTaskSession("s1");
		expect(cards()).toEqual([["Write the listing", false, undefined]]);
	});
});

describe("add_board_cards", () => {
	const run = (cwd: string, titles: string[]) =>
		boardTools(createSidecarContext(root), cwd)[0].execute(
			{ titles },
			{} as never,
		);

	it("adds the assistant's steps to the project of its folder", async () => {
		await expect(run(folder, ["Take photos", "Write listing"])).resolves.toBe(
			"Added 2 cards to the board.",
		);
		expect(cards()).toHaveLength(2);
	});

	it("says cards need a project", async () => {
		await expect(run(root, ["Take photos"])).rejects.toThrow(/project/);
	});
});

/** A conversation in the project, with a stand-in for the engine. */
function conversation(send = async () => ({ finishReason: "completed" })) {
	const session: LiveSession = {
		config: { cwd: folder, workspaceRoot: folder, provider: "p", model: "m" },
		messages: [],
		promptsInQueue: [],
		busy: false,
		startedAt: 0,
		status: "idle",
	};
	const ctx: SidecarContext = Object.assign(
		createSidecarContext(root),
		localRuntimeContext(
			{
				get: vi.fn(async () => ({ cwd: folder })),
				updateSessionConnection: vi.fn(async () => {}),
				send: vi.fn(send),
			},
			{ sessionIds: ["s1"], workspaceRoot: folder },
		),
		{ liveSessions: new Map([["s1", session]]) },
	);
	const events: string[] = [];
	ctx.wsClients.add({
		data: { canApproveTools: true },
		send: (message: string) => events.push(JSON.parse(message).event?.name),
	} as never);
	return { ctx, session, events };
}

const trusted = { connection: { data: { canApproveTools: true } } } as never;

describe("a job on the board", () => {
	it("appears when it starts and is done when it finishes", async () => {
		const { ctx } = conversation();
		await handleChatSessionCommand(ctx, {
			action: "send",
			sessionId: "s1",
			prompt: "Write the listing",
		});
		expect(cards()).toEqual([["Write the listing", false, "s1"]]);
		handleCoreSessionEvent(ctx, {
			type: "agent_event",
			payload: {
				sessionId: "s1",
				event: { type: "done", reason: "completed" },
			},
		} as never);
		expect(cards()[0][1]).toBe(true);
	});

	it("stays to do, and says why, when a permission was declined", async () => {
		const { ctx } = conversation();
		const send = (prompt: string) =>
			handleChatSessionCommand(ctx, {
				action: "send",
				sessionId: "s1",
				prompt,
			});
		const finish = () =>
			handleCoreSessionEvent(ctx, {
				type: "agent_event",
				payload: {
					sessionId: "s1",
					event: { type: "done", reason: "completed" },
				},
			} as never);
		await send("Write the listing");
		ctx.pendingApprovals.set("r1", {
			item: { requestId: "r1", sessionId: "s1", toolName: "run_commands" },
			resolve: async () => {},
		} as never);
		await handleCommand(
			ctx,
			"respond_tool_approval",
			{ sessionId: "s1", requestId: "r1", approved: false },
			trusted,
		);
		finish();
		expect(getProject(id).tasks[0]).toMatchObject({
			done: false,
			declined: true,
		});

		// A later request on the same conversation starts clean.
		await send("Try again");
		expect(getProject(id).tasks[0].declined).toBeUndefined();
		finish();
		expect(cards()[0][1]).toBe(true);
	});

	it("is done when a refusal is followed by an Allow in the same run", async () => {
		const { ctx } = conversation();
		await handleChatSessionCommand(ctx, {
			action: "send",
			sessionId: "s1",
			prompt: "Write the listing",
		});
		for (const [requestId, approved] of [
			["r1", false],
			["r2", true],
		] as const) {
			ctx.pendingApprovals.set(requestId, {
				item: { requestId, sessionId: "s1", toolName: "run_commands" },
				resolve: async () => {},
			} as never);
			await handleCommand(
				ctx,
				"respond_tool_approval",
				{ sessionId: "s1", requestId, approved },
				trusted,
			);
		}
		handleCoreSessionEvent(ctx, {
			type: "agent_event",
			payload: {
				sessionId: "s1",
				event: { type: "done", reason: "completed" },
			},
		} as never);
		expect(getProject(id).tasks[0]).toMatchObject({ done: true });
		expect(getProject(id).tasks[0].declined).toBeUndefined();
	});

	it("can be deleted while it waits for an answer", async () => {
		const { ctx } = conversation();
		const reject = vi.fn();
		ctx.pendingQuestions.set("q1", {
			item: { requestId: "q1", sessionId: "s1", question: "Which file?" },
			resolve: () => {},
			reject,
		} as never);
		const remove = vi.fn(async () => {
			// The engine cannot stop a run that is still waiting for its answer.
			expect(reject).toHaveBeenCalled();
			return true;
		});
		Object.assign(ctx.runtimeBindings.get("local")?.sessionManager ?? {}, {
			delete: remove,
		});

		await handleCommand(ctx, "delete_chat_session", { sessionId: "s1" });

		expect(remove).toHaveBeenCalled();
		expect(ctx.pendingQuestions.size).toBe(0);
	});

	it("is reported as working while the job runs", async () => {
		const { ctx, session } = conversation();
		startTask(folder, "s1", "Write the listing");
		session.busy = true;
		await expect(
			handleCommand(ctx, "list_projects", {}, trusted),
		).resolves.toMatchObject([{ tasks: [{ running: true }] }]);
	});

	it("is added, moved and removed from the screen", async () => {
		const { ctx } = conversation();
		await handleCommand(ctx, "add_task", { id, title: "Book" }, trusted);
		const taskId = getProject(id).tasks[0].id;
		await handleCommand(ctx, "set_task", { id, taskId, done: true }, trusted);
		expect(cards()[0][1]).toBe(true);
		await handleCommand(ctx, "remove_task", { id, taskId }, trusted);
		expect(cards()).toEqual([]);
	});
});
