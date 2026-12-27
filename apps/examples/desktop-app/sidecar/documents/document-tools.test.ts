import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTool } from "@cline/shared";
import { trustWorkspace } from "@cline/shared/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionAttachmentsDir } from "../attachments";
import { handleChatSessionCommand } from "../chat-session";
import { createSidecarContext, getEnvironmentContext } from "../context";
import { readJobNote } from "../job-notes";
import { createProject } from "../projects";
import { localRuntimeContext } from "../session-test-helpers";
import type { SidecarContext } from "../types";
import { appearanceOf } from "./designs";
import { documentTools } from "./document-tools";
import { FIXTURES, p, r, wordFile } from "./fixtures";
import { readWord } from "./word-document";

let root: string;
let folder: string;
let tools: Record<string, AgentTool>;
const file = (name: string) => join(folder, name);

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-tools-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("CLINE_SESSION_DATA_DIR", join(root, "data", "sessions"));
	vi.stubEnv("HOME", join(root, "home"));
	mkdirSync(join(root, "home"));
	({ folder } = createProject({ name: "Harbour", goal: "" }));
	writeFileSync(file("Listing.docx"), FIXTURES.listing?.() as Buffer);
	writeFileSync(join(root, "Outside.docx"), FIXTURES.plain?.() as Buffer);
	tools = Object.fromEntries(
		documentTools(createSidecarContext(root), () => "s1", folder).map(
			(tool) => [tool.name, tool],
		),
	);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const use = async (name: string, input: unknown) =>
	(await tools[name]?.execute(input, {
		agentId: "a",
		iteration: 1,
	})) as string;
const read = (path = "Listing.docx", extra = {}) =>
	use("read_document", { path, ...extra });
const versionIn = (text: string) => /Version: (\w+)/.exec(text)?.[1];

it("each tool tells the assistant what it takes", () => {
	expect(tools.edit_document?.inputSchema).toMatchObject({
		type: "object",
		required: ["path", "fingerprint", "changes"],
		properties: { changes: { type: "array" } },
	});
	for (const tool of Object.values(tools)) {
		expect(tool.inputSchema).toHaveProperty("properties.path.type", "string");
	}
});

describe("read_document", () => {
	it("lists every paragraph with its number and kind", async () => {
		const text = await read();
		expect(versionIn(text)).toBe(
			readWord(readFileSync(file("Listing.docx"))).fingerprint,
		);
		expect(text).toContain("1 title: 14 Harbour Lane");
		expect(text).toMatch(/\n\d+ text \(table \d+, row \d+, column \d+\): /);
	});

	it("reads part of a document and says what is left", async () => {
		const text = await read("Listing.docx", { from: 2, to: 3 });
		expect(text).not.toContain("1 title");
		expect(text).toMatch(/\n2 /);
		expect(text).toMatch(/\n3 /);
		expect(text).not.toMatch(/\n4 /);
		const total = readWord(readFileSync(file("Listing.docx"))).blocks.length;
		expect(text).toContain(`Paragraphs 4 to ${total} were not read.`);
	});

	it("a path leading outside the folder is refused, even for reading", async () => {
		symlinkSync(join(root, "Outside.docx"), file("Link.docx"));
		for (const path of [
			"../../../../Outside.docx",
			join(root, "Outside.docx"),
			"Link.docx",
		]) {
			await expect(read(path)).rejects.toThrow(
				"That file is outside this folder.",
			);
		}
	});

	it("reads a file added to the conversation", async () => {
		const added = sessionAttachmentsDir("s1");
		mkdirSync(added, { recursive: true });
		const path = join(added, "Added.docx");
		writeFileSync(path, FIXTURES.listing?.() as Buffer);
		expect(await read(path)).toContain("14 Harbour Lane");
		await expect(
			use("edit_document", {
				path,
				fingerprint: "x",
				changes: [{ do: "delete", id: 1 }],
			}),
		).rejects.toThrow("That file is outside this folder.");
	});
});

describe("edit_document", () => {
	const edit = (fingerprint: string | undefined, changes: unknown[]) =>
		use("edit_document", { path: "Listing.docx", fingerprint, changes });

	it("two edits in one job both apply, and only changed paragraphs return", async () => {
		const first = await edit(versionIn(await read()), [
			{ do: "text", id: 1, text: "16 Harbour Lane" },
		]);
		expect(first).toContain("1 title: 16 Harbour Lane");
		expect(first).not.toMatch(/\n2 /);
		await edit(versionIn(first), [
			{ do: "text", id: 2, text: "Now **sold**." },
		]);
		const { blocks } = readWord(readFileSync(file("Listing.docx")));
		expect(blocks[0]?.runs[0]?.text).toBe("16 Harbour Lane");
		expect(blocks[1]?.runs.map(({ text, bold }) => [text, bold])).toEqual([
			["Now ", false],
			["sold", true],
			[".", false],
		]);
	});

	it("a stale version is refused with a request to read again", async () => {
		const version = versionIn(await read());
		await edit(version, [{ do: "text", id: 1, text: "One" }]);
		await expect(
			edit(version, [{ do: "text", id: 1, text: "Two" }]),
		).rejects.toThrow(/has changed.*Read it again/);
	});

	it("asks to read again once paragraph numbers have moved", async () => {
		const text = await edit(versionIn(await read()), [
			{ do: "insert", after: 1, role: "text", text: "New line" },
		]);
		expect(text).toContain("2 text: New line");
		expect(versionIn(text)).toBeUndefined();
		expect(text).toContain("Read the document again");
	});

	it("words that stay keep the look they had", async () => {
		writeFileSync(
			file("Listing.docx"),
			wordFile(
				p(
					r("Price: ") +
						r("R2 million", '<w:color w:val="C00000"/>') +
						r(" only"),
				),
			),
		);
		await edit(versionIn(await read()), [
			{ do: "text", id: 1, text: "Asking price: R2 million only" },
		]);
		const { blocks } = readWord(readFileSync(file("Listing.docx")));
		expect(blocks[0]?.runs.map(({ text }) => text)).toEqual([
			"Asking price: ",
			"R2 million",
			" only",
		]);
	});

	it("does not write to a file that is open in another app", async () => {
		const version = versionIn(await read());
		writeFileSync(file("~$sting.docx"), "");
		await expect(
			edit(version, [{ do: "text", id: 1, text: "One" }]),
		).rejects.toThrow("This file is open in another app.");
	});

	it("a change without its words or its place is refused", async () => {
		const version = versionIn(await read());
		for (const change of [
			{ do: "text", id: 1 },
			{ do: "text", text: "a" },
			{ do: "insert", role: "text", text: "a" },
			{ do: "role", id: 1 },
		]) {
			await expect(edit(version, [change])).rejects.toThrow();
		}
	});
});

describe("create_document", () => {
	const create = (path: string, extra = {}) =>
		use("create_document", {
			path,
			blocks: [
				{ role: "title", text: "Offer" },
				{ role: "text", text: "Dear *Sam*" },
				{
					rows: [
						["Item", "Cost"],
						["Rates", "R1"],
					],
				},
			],
			design: "studio",
			...extra,
		});

	it("makes a designed file, in a new folder if asked", async () => {
		await create("Letters/Offer.docx");
		const data = readFileSync(file("Letters/Offer.docx"));
		expect(
			readWord(data)
				.blocks.map(({ role }) => role)
				.slice(0, 2),
		).toEqual(["title", "text"]);
		expect(appearanceOf(data).roles.title.size).toBe(38);
	});

	it("refuses an existing file, another kind and a place outside", async () => {
		const before = readFileSync(file("Listing.docx"));
		await expect(create("Listing.docx")).rejects.toThrow(/already exists/);
		expect(readFileSync(file("Listing.docx"))).toEqual(before);
		await expect(create("Offer.pdf")).rejects.toThrow(/\.docx/);
		await expect(create("../Offer.docx")).rejects.toThrow(
			"That file is outside this folder.",
		);
		expect(existsSync(join(folder, "..", "Offer.docx"))).toBe(false);
	});
});

describe("offer_designs", () => {
	const offer = async (extra = {}) =>
		await use("offer_designs", {
			path: "Listing.docx",
			fingerprint: versionIn(await read()),
			roles: [{ id: 2, role: "subheading" }],
			designs: ["report", "studio", "letter"],
			suggested: "studio",
			reason: "It suits a listing.",
			...extra,
		});

	it("keeps the offer with the conversation and leaves the file alone", async () => {
		const before = readFileSync(file("Listing.docx"));
		await offer({ reason: "x".repeat(200) });
		expect(readJobNote("s1").polish).toMatchObject({
			path: "Listing.docx",
			roles: { 2: "subheading" },
			designs: ["report", "studio", "letter"],
			suggested: "studio",
		});
		expect(readJobNote("s1").polish?.reason).toHaveLength(140);
		expect(readFileSync(file("Listing.docx"))).toEqual(before);
	});

	it("asks for a project when the folder is not one", async () => {
		const elsewhere = join(root, "elsewhere");
		mkdirSync(elsewhere);
		writeFileSync(
			join(elsewhere, "Listing.docx"),
			readFileSync(file("Listing.docx")),
		);
		tools = Object.fromEntries(
			documentTools(createSidecarContext(root), () => "s1", elsewhere).map(
				(tool) => [tool.name, tool],
			),
		);
		await expect(offer()).rejects.toThrow("project");
		expect(readJobNote("s1").polish).toBeUndefined();
	});

	it("refuses a correction that leaves a paragraph the kind it is", async () => {
		await expect(offer({ roles: [{ id: 1, role: "title" }] })).rejects.toThrow(
			"already",
		);
		expect(readJobNote("s1").polish).toBeUndefined();
	});

	it("points an attached file in a plain folder to Polish", async () => {
		const added = sessionAttachmentsDir("s1");
		mkdirSync(added, { recursive: true });
		const attached = join(added, "Listing.docx");
		writeFileSync(attached, readFileSync(file("Listing.docx")));
		const elsewhere = join(root, "elsewhere");
		mkdirSync(elsewhere);
		tools = Object.fromEntries(
			documentTools(createSidecarContext(root), () => "s1", elsewhere).map(
				(tool) => [tool.name, tool],
			),
		);
		await expect(
			use("offer_designs", {
				path: attached,
				fingerprint: "any",
				roles: [],
				designs: ["report", "studio", "letter"],
				suggested: "studio",
				reason: "It suits a listing.",
			}),
		).rejects.toThrow("press Polish");
	});

	it("refuses an unknown design, two designs, a repeat or a missing paragraph", async () => {
		for (const extra of [
			{ designs: ["report", "studio", "fancy"] },
			{ designs: ["report", "studio"] },
			{ designs: ["report", "studio", "studio"] },
			{ suggested: "contract" },
			{ roles: [{ id: 9999, role: "text" }] },
		]) {
			await expect(offer(extra)).rejects.toThrow();
		}
		expect(readJobNote("s1").polish).toBeUndefined();
	});
});

describe("conversations", () => {
	const names = (call: unknown) =>
		(
			(call as { localRuntime?: { extraTools?: AgentTool[] } }).localRuntime
				?.extraTools ?? []
		).map(({ name }) => name);
	const ALL = [
		"read_document",
		"edit_document",
		"create_document",
		"offer_designs",
		"analyse_spreadsheet",
		"check_spreadsheet",
		"save_spreadsheet",
		"add_board_cards",
	];
	const manifest = () => ({
		sessionId: "s1",
		manifest: { cwd: folder, workspace_root: folder },
	});

	it("a new one includes the tools; planning cannot write", async () => {
		trustWorkspace(folder);
		const start = vi.fn(async (_: unknown) => manifest());
		for (const [mode, expected] of [
			["act", ALL],
			[
				"plan",
				[
					"read_document",
					"offer_designs",
					"analyse_spreadsheet",
					"check_spreadsheet",
					"add_board_cards",
				],
			],
		] as const) {
			const ctx = Object.assign(
				createSidecarContext(root),
				localRuntimeContext({ start }, { workspaceRoot: folder }),
			);
			await handleChatSessionCommand(ctx, {
				action: "start",
				config: { cwd: folder, provider: "p", model: "m", mode },
			});
			expect(names(start.mock.lastCall?.[0])).toEqual(expected);
		}
	});

	it("one taken back to an earlier point includes them", async () => {
		trustWorkspace(folder);
		const restore = vi.fn(async (_: { start: unknown }) => ({
			sessionId: "s2",
			messages: [],
		}));
		const ctx = Object.assign(
			createSidecarContext(root),
			localRuntimeContext(
				{ restore },
				{ sessionIds: ["s1"], workspaceRoot: folder },
			),
		);
		await handleChatSessionCommand(ctx, {
			action: "restore_checkpoint",
			sessionId: "s1",
			checkpointRunCount: 1,
			config: { cwd: folder, provider: "p", model: "m" },
		});
		expect(names(restore.mock.lastCall?.[0].start)).toEqual(ALL);
	});

	it("a remote one does not", async () => {
		const start = vi.fn(async (_: unknown) => manifest());
		const ctx = {
			liveSessions: new Map(),
			sessionEnvironmentIds: new Map(),
			runtimeBindings: new Map([
				[
					"ssh-test",
					{
						environmentId: "ssh-test",
						kind: "ssh",
						sessionManager: { start, readMessages: async () => [] },
					},
				],
			]),
		} as unknown as SidecarContext;
		await handleChatSessionCommand(getEnvironmentContext(ctx, "ssh-test"), {
			action: "start",
			config: { environmentId: "ssh-test" },
		});
		expect(start).toHaveBeenCalledOnce();
		expect(names(start.mock.lastCall?.[0])).toEqual([]);
	});
});
