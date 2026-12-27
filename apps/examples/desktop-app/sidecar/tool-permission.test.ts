import { execFileSync } from "node:child_process";
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFolderSnapshot } from "../../../../sdk/packages/core/src/session/folder-checkpoints";
import { handleCommand } from "./commands";
import {
	createSidecarContext,
	createSidecarRuntimeCapabilities,
} from "./context";
import { createProject, type Project, updateProject } from "./projects";
import { localRuntimeContext } from "./session-test-helpers";
import { mayRunWithoutAsking } from "./tool-permission";
import type { LiveSession } from "./types";

let root: string;
let cwd: string;
let project: Project;

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-permission-")));
	cwd = join(root, "project");
	mkdirSync(cwd);
	mkdirSync(join(root, "other"));
	writeFileSync(join(cwd, "Listing.docx"), "x");
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	project = createProject({ name: "A", goal: "", folder: cwd });
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const patch = (...lines: string[]) => ({
	input: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n"),
});

describe("mayRunWithoutAsking", () => {
	const may = (toolName: string, input: unknown, extra = {}) =>
		mayRunWithoutAsking({
			toolName,
			input,
			cwd,
			project,
			hasUndoCopy: async () => true,
			...extra,
		});
	const edit = (path: string) => ({ path, new_text: "y" });

	it("runs a file change inside the project", async () => {
		expect(await may("editor", edit("Listing.docx"))).toBe(true);
		expect(await may("editor", edit(join(cwd, "Listing.docx")))).toBe(true);
		expect(await may("editor", edit("Drafts/new/Note.txt"))).toBe(true);
		expect(await may("apply_patch", patch("*** Add File: a.txt", "+hi"))).toBe(
			true,
		);
	});

	it.each([
		["outside", "../other/a.txt"],
		["a hidden folder", ".cline/hooks/x"],
		["instructions", "AGENTS.md"],
		["instructions in another case", "sub/Claude.md"],
		["the project folder itself", "."],
	])("asks for %s", async (_name, path) => {
		expect(await may("editor", edit(path))).toBe(false);
		expect(await may("editor", edit(join(cwd, path)))).toBe(false);
	});

	it("treats a document change like any other file change", async () => {
		for (const tool of [
			"edit_document",
			"create_document",
			"save_spreadsheet",
		]) {
			expect(await may(tool, { path: "Listing.docx" })).toBe(true);
			expect(await may(tool, { path: "../other/Listing.docx" })).toBe(false);
			expect(await may(tool, {})).toBe(false);
			expect(
				await may(tool, { path: "Listing.docx" }, { project: undefined }),
			).toBe(false);
		}
	});

	it("asks when a link leads outside or to a hidden place", async () => {
		mkdirSync(join(cwd, ".cline"));
		symlinkSync(join(root, "other"), join(cwd, "folder-link"));
		symlinkSync(join(root, "other", "missing.txt"), join(cwd, "dangling"));
		symlinkSync(join(cwd, ".cline"), join(cwd, "hidden-link"));
		for (const path of ["folder-link/a.txt", "dangling", "hidden-link/a"])
			expect(await may("editor", edit(path))).toBe(false);
	});

	it("asks when any part of a patch leaves the project", async () => {
		for (const lines of [
			["*** Add File: a.txt", "+hi", "*** Delete File: ../other/b.txt"],
			["*** Update File: Listing.docx", "*** Move to: ../other/L.docx"],
			["*** Update File: Listing.docx", "  *** Move to: ../other/L.docx"],
			["*** Copy File: ../other/x"],
			[],
		])
			expect(await may("apply_patch", patch(...lines))).toBe(false);
	});

	it("asks with no project, with the switch on, or without an undo copy", async () => {
		const input = edit("Listing.docx");
		expect(await may("editor", input, { project: undefined })).toBe(false);
		expect(
			await may("editor", input, {
				project: { ...project, askBeforeChanges: true },
			}),
		).toBe(false);
		for (const hasUndoCopy of [
			async () => false,
			async () => {
				throw new Error("no");
			},
		])
			expect(await may("editor", input, { hasUndoCopy })).toBe(false);
	});

	it.each([
		["run_commands", { commands: ["ls"], path: "Listing.docx" }],
		["fetch_web_content", { path: "Listing.docx" }],
		["mcp_x", { path: "Listing.docx" }],
		["editor", null],
		["editor", { path: 3 }],
		["editor", { path: "a\0b" }],
		["apply_patch", {}],
	])("asks for %s %j", async (toolName, input) => {
		expect(await may(toolName, input)).toBe(false);
	});
});

describe("permission requests", () => {
	async function setUp() {
		const turnStartedAt = Date.now();
		const ref = await createFolderSnapshot(cwd, "s1", 1);
		const connection = { data: { canApproveTools: true }, send: vi.fn() };
		const session = {
			config: { cwd },
			messages: [],
			promptsInQueue: [],
			busy: true,
			startedAt: 0,
			turnStartedAt,
			status: "running",
		} as LiveSession;
		const ctx = Object.assign(
			createSidecarContext(root),
			localRuntimeContext(
				{
					get: vi.fn(async () => ({
						cwd,
						metadata: {
							checkpoint: {
								history: [{ ref, createdAt: Date.now(), runCount: 1 }],
							},
						},
					})),
				},
				{ sessionIds: ["s1", "s2"], workspaceRoot: cwd },
			),
			{ liveSessions: new Map([["s1", session]]) },
		) as unknown as ReturnType<typeof createSidecarContext>;
		ctx.wsClients.add(connection);
		const request = (toolName: string, input: unknown, sessionId = "s1") =>
			createSidecarRuntimeCapabilities(ctx).requestToolApproval?.({
				sessionId,
				agentId: "main",
				conversationId: "c",
				iteration: 1,
				toolCallId: "t",
				toolName,
				input,
				policy: {},
			});
		const allow = (sessionId = "s1") =>
			handleCommand(
				ctx,
				"respond_tool_approval",
				{
					sessionId,
					requestId: [...ctx.pendingApprovals.keys()][0],
					approved: true,
					forConversation: true,
				},
				{ connection } as never,
			);
		return { ctx, session, request, allow };
	}

	it("a safe change creates no pending permission", async () => {
		const { ctx, request } = await setUp();
		await expect(
			request("editor", { path: "Listing.docx", new_text: "y" }),
		).resolves.toEqual({ approved: true });
		expect(ctx.pendingApprovals.size).toBe(0);
	});

	it("a document change with an undo copy does not ask", async () => {
		const { ctx, request } = await setUp();
		await expect(
			request("edit_document", { path: "Listing.docx", changes: [] }),
		).resolves.toEqual({ approved: true });
		expect(ctx.pendingApprovals.size).toBe(0);
	});

	it.each([
		["save_spreadsheet", { path: "/Users/dev/made-up/Totals.xlsx" }],
		["create_document", { path: "../Letter.docx" }],
		["edit_document", { path: "/etc/Letter.docx", changes: [] }],
		["create_document", { path: "Listing.docx" }],
		["save_spreadsheet", { path: "Listing.docx", rows: [["a"]] }],
		["save_spreadsheet", { path: "New.xlsx", from: "../Sales.csv" }],
		["save_spreadsheet", { path: "New.xlsx", from: "Missing.csv" }],
	])("never asks about a %s that cannot work: %j", async (tool, input) => {
		writeFileSync(join(cwd, "Listing.docx"), "x");
		const { ctx, request } = await setUp();
		const answer = await request(tool, input);
		expect(answer?.approved).toBe(false);
		expect(answer?.reason).toMatch(/^Not asked, so nothing was rejected\./);
		expect(answer?.reason).toContain("Call the tool again");
		expect(ctx.pendingApprovals.size).toBe(0);
		expect(ctx.liveSessions.get("s1")?.declined).toBeUndefined();
	});

	it("says which of the two names is wrong, and how to put it right", async () => {
		writeFileSync(join(cwd, "Sales.csv"), "a");
		const { request } = await setUp();
		const target = await request("save_spreadsheet", {
			path: "/Users/dev/made-up/March totals.xlsx",
			from: "Sales.csv",
		});
		expect(target?.reason).toContain(
			"only the file name, such as March totals.xlsx.",
		);
		const source = await request("save_spreadsheet", {
			path: "Totals.xlsx",
			from: "/Users/dev/made-up/Sales.csv",
		});
		expect(source?.reason).toContain("file to copy (from)");
	});

	it("still allows a sound new file", async () => {
		writeFileSync(join(cwd, "Sales.csv"), "a");
		const { request } = await setUp();
		await expect(
			request("save_spreadsheet", { path: "New.xlsx", from: "Sales.csv" }),
		).resolves.toEqual({ approved: true });
	});

	it("asks for files the undo copy leaves out", async () => {
		writeFileSync(join(cwd, ".gitignore"), "*.csv\n");
		writeFileSync(join(cwd, "figures.csv"), "x");
		for (const folder of ["node_modules", "site"]) {
			mkdirSync(join(cwd, folder));
			writeFileSync(join(cwd, folder, "a.txt"), "x");
		}
		const git = (...args: string[]) =>
			execFileSync("git", [
				"-C",
				join(cwd, "site"),
				"-c",
				"user.name=a",
				"-c",
				"user.email=a@example.com",
				...args,
			]);
		git("init", "-q");
		git("add", ".");
		git("commit", "-qm", "x");
		const { ctx, request } = await setUp();
		writeFileSync(join(cwd, "Added later.txt"), "x");
		const left = [
			"figures.csv",
			"new.csv",
			"node_modules/a.txt",
			"site/a.txt",
			"site/new.txt",
			// Put there while the job runs, so the copy does not have it.
			"Added later.txt",
		];
		for (const path of left) void request("editor", { path, new_text: "y" });
		await vi.waitFor(() =>
			expect(
				[...ctx.pendingApprovals.values()]
					.map(({ item }) => (item.input as { path: string }).path)
					.sort(),
			).toEqual([...left].sort()),
		);
	});

	it("keeps changing a file this job made without asking", async () => {
		const { request } = await setUp();
		const change = () => request("editor", { path: "New.txt", new_text: "y" });
		await expect(change()).resolves.toEqual({ approved: true });
		writeFileSync(join(cwd, "New.txt"), "y");
		await expect(change()).resolves.toEqual({ approved: true });
	});

	it("leaves no permission behind when the job stops during the check", async () => {
		const { ctx, session, request } = await setUp();
		updateProject(project.id, { askBeforeChanges: true });
		const result = request("editor", { path: "Listing.docx", new_text: "y" });
		session.busy = false;
		await expect(result).resolves.toMatchObject({ approved: false });
		expect(ctx.pendingApprovals.size).toBe(0);
	});

	it("asks when this job has no undo copy of its own", async () => {
		const { ctx, session, request } = await setUp();
		session.turnStartedAt = Date.now() + 60_000;
		void request("editor", { path: "Listing.docx", new_text: "y" });
		await vi.waitFor(() => expect(ctx.pendingApprovals.size).toBe(1));
	});

	it("asks for every change once the switch is on", async () => {
		const { ctx, request } = await setUp();
		updateProject(project.id, { askBeforeChanges: true });
		void request("editor", { path: "Listing.docx", new_text: "y" });
		await vi.waitFor(() => expect(ctx.pendingApprovals.size).toBe(1));
	});

	it("allowing web pages for one conversation does not allow another", async () => {
		const { ctx, request, allow } = await setUp();
		const page = { requests: [{ url: "https://example.com", prompt: "x" }] };
		const both = [
			request("fetch_web_content", page),
			request("fetch_web_content", page),
		];
		await allow();
		for (const result of both)
			await expect(result).resolves.toMatchObject({ approved: true });
		await expect(request("fetch_web_content", page)).resolves.toMatchObject({
			approved: true,
		});
		void request("fetch_web_content", page, "s2");
		expect(ctx.pendingApprovals.size).toBe(1);
	});

	it("forConversation is ignored for commands", async () => {
		const { ctx, request, allow } = await setUp();
		void request("run_commands", { commands: ["ls"] });
		await allow();
		void request("run_commands", { commands: ["ls"] });
		void request("fetch_web_content", {});
		expect(ctx.pendingApprovals.size).toBe(2);
	});
});
