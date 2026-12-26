import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCommand } from "./commands";
import {
	createSidecarContext,
	createSidecarRuntimeCapabilities,
	disposeSidecarContext,
	handleCoreSessionEvent,
	requestSidecarAskQuestion,
	settleEarlierQuestion,
} from "./context";
import { readJobNote } from "./job-notes";

let root: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "nimble-needs-you-"));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

function connect() {
	const connection = { data: { canApproveTools: true }, send: vi.fn() };
	const ctx = createSidecarContext(root);
	ctx.wsClients.add(connection);
	const run = (command: string, args = {}, as = connection) =>
		handleCommand(ctx, command, args, { connection: as } as never);
	const needs = (as = connection) =>
		run("list_needs_you", {}, as) as Promise<Record<string, unknown>[]>;
	return { ctx, connection, run, needs };
}

function ask(ctx: ReturnType<typeof connect>["ctx"], sessionId = "s1") {
	const answer = requestSidecarAskQuestion(ctx, "Which price?", ["A", "B"], {
		sessionId,
		agentId: "main",
		iteration: 1,
	});
	answer.catch(() => {});
	return answer;
}

describe("what needs you", () => {
	it("a question is still waiting after an hour", async () => {
		vi.useFakeTimers();
		const { ctx, needs } = connect();
		void ask(ctx);
		await vi.advanceTimersByTimeAsync(3_600_000);
		expect(await needs()).toMatchObject([
			{ kind: "question", sessionId: "s1", question: "Which price?" },
		]);
	});

	it("lists questions from every conversation", async () => {
		const { ctx, needs } = connect();
		void ask(ctx, "s1");
		void ask(ctx, "s2");
		expect((await needs()).map((item) => item.sessionId)).toEqual(["s1", "s2"]);
	});

	it("keeps a question after a restart", async () => {
		const before = connect();
		void ask(before.ctx);
		await disposeSidecarContext(before.ctx);
		const after = connect();
		expect(await after.needs()).toMatchObject([
			{
				kind: "earlier-question",
				sessionId: "s1",
				question: "Which price?",
				options: ["A", "B"],
			},
		]);
		await after.run("dismiss_earlier_question", { sessionId: "s1" });
		expect(await after.needs()).toEqual([]);
	});

	it("carrying on the conversation settles an earlier question at once", async () => {
		const before = connect();
		void ask(before.ctx);
		await disposeSidecarContext(before.ctx);
		const { ctx, connection, needs } = connect();
		settleEarlierQuestion(ctx, "s1");
		expect(await needs()).toEqual([]);
		expect(connection.send.mock.calls.join()).toContain(
			"ask_question_answered",
		);
		void ask(ctx, "s2");
		settleEarlierQuestion(ctx, "s2");
		expect(await needs()).toHaveLength(1);
		expect(readJobNote("s2").openQuestion).toBeDefined();
	});

	it("answering clears the saved question", async () => {
		const { ctx, needs, run } = connect();
		const answer = ask(ctx);
		const [item] = await needs();
		await run("respond_ask_question", {
			requestId: item?.requestId,
			answer: "B",
		});
		await expect(answer).resolves.toBe("B");
		expect(await needs()).toEqual([]);
		expect(readJobNote("s1").openQuestion).toBeUndefined();
	});

	it("a job that ends takes its questions and permissions with it", async () => {
		const { ctx, needs } = connect();
		const answer = ask(ctx);
		const permission = createSidecarRuntimeCapabilities(
			ctx,
		).requestToolApproval?.({
			sessionId: "s1",
			agentId: "main",
			conversationId: "c",
			iteration: 1,
			toolCallId: "t",
			toolName: "run_commands",
			input: { commands: ["ls"] },
			policy: {},
		});
		await vi.waitFor(async () => expect(await needs()).toHaveLength(2));
		handleCoreSessionEvent(ctx, {
			type: "ended",
			payload: { sessionId: "s1", reason: "stopped", ts: Date.now() },
		});
		await expect(answer).rejects.toThrow();
		await expect(permission).resolves.toMatchObject({ approved: false });
		expect(await needs()).toEqual([]);
	});

	it.each([
		["a helper", { parentAgentId: "main" }, {}],
		["a teammate", {}, { teamRole: "teammate" as const }],
	])("%s finishing leaves the job waiting", async (_name, by, payload) => {
		const { ctx, needs } = connect();
		const session = { busy: true, status: "running", promptsInQueue: [] };
		ctx.liveSessions.set("s1", session as never);
		void ask(ctx);
		handleCoreSessionEvent(ctx, {
			type: "agent_event",
			payload: {
				sessionId: "s1",
				...payload,
				event: {
					type: "done",
					reason: "completed",
					text: "",
					iterations: 1,
					usage: { inputTokens: 0, outputTokens: 0 },
					...by,
				},
			},
		});
		expect(await needs()).toHaveLength(1);
		expect(session).toMatchObject({ busy: true, status: "running" });
	});

	it("adding to a running job keeps its start, a new job resets it", () => {
		const { ctx } = connect();
		const session = { busy: true, turnStartedAt: 5, promptsInQueue: [] };
		ctx.liveSessions.set("s1", session as never);
		const submit = (id: string) =>
			handleCoreSessionEvent(ctx, {
				type: "pending_prompt_submitted",
				payload: {
					sessionId: "s1",
					id,
					prompt: "also",
					delivery: "steer",
					attachmentCount: 0,
				},
			});
		submit("q1");
		expect(session.turnStartedAt).toBe(5);
		session.busy = false;
		submit("q2");
		expect(session.turnStartedAt).toBeGreaterThan(5);
	});

	it("does not list another connection's permission", async () => {
		const { ctx, connection, needs } = connect();
		void createSidecarRuntimeCapabilities(ctx).requestToolApproval?.({
			sessionId: "s1",
			agentId: "main",
			conversationId: "c",
			iteration: 1,
			toolCallId: "t",
			toolName: "run_commands",
			input: { commands: ["ls"] },
			policy: {},
		});
		const other = { data: { canApproveTools: true }, send: vi.fn() };
		await vi.waitFor(async () =>
			expect(await needs(connection)).toMatchObject([
				{ kind: "permission", toolName: "run_commands" },
			]),
		);
		expect(await needs(other)).toEqual([]);
		await expect(handleCommand(ctx, "list_needs_you", {})).rejects.toThrow(
			"trusted desktop connection",
		);
	});
});
