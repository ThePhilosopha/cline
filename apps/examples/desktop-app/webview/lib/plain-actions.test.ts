import {
	buildToolSummary,
	type ToolSummaryPayload,
} from "@cline/ui/components/agent-chat/tool-summary";
import { describe, expect, it } from "vitest";
import {
	destroysFiles,
	plainAction,
	plainActionName,
	plainPermission,
	toolSummary,
} from "./plain-actions";

const BANNED =
	/\b(provider|session|workspace|agent|mcp|hub|token|json|repo|branch|checkpoint)s?\b|_/i;
const say = (
	toolName: string,
	input: unknown,
	extra: Partial<ToolSummaryPayload> = {},
) =>
	plainAction(
		buildToolSummary({ toolName, input, result: "ok", ...extra }),
		extra.inProgress ?? false,
	);
const patch = (...lines: string[]) => ({
	input: ["*** Begin Patch", ...lines, "*** End Patch"].join("\n"),
});
const files = (...paths: string[]) => ({
	files: paths.map((path) => ({ path })),
});
const page = (...urls: string[]) => ({
	requests: urls.map((url) => ({ url, prompt: "read" })),
});

const CASES: Array<[string, unknown, string, string, string]> = [
	[
		"read_files",
		files("/a/Survey.pdf"),
		"Read Survey.pdf",
		"Reading Survey.pdf",
		"Could not read Survey.pdf",
	],
	[
		"editor",
		{ path: "/a/Listing.docx", old_text: "a", new_text: "b" },
		"Changed Listing.docx",
		"Changing Listing.docx",
		"Could not change Listing.docx",
	],
	[
		"editor",
		{ path: "/a/New.txt", new_text: "b" },
		"Made New.txt",
		"Making New.txt",
		"Could not make New.txt",
	],
	[
		"apply_patch",
		patch("*** Delete File: Old.txt"),
		"Deleted Old.txt",
		"Deleting Old.txt",
		"Could not delete Old.txt",
	],
	[
		"run_commands",
		{ commands: ["ls -la"] },
		"Ran a task on this computer",
		"Running a task on this computer",
		"Could not run a task on this computer",
	],
	[
		"search_codebase",
		{ queries: ["x"] },
		"Searched your files",
		"Searching your files",
		"Could not search your files",
	],
	[
		"fetch_web_content",
		page("https://www.example.com/a?b=1"),
		"Looked at example.com",
		"Looking at example.com",
		"Could not look at example.com",
	],
	[
		"spawn_agent",
		{ task: "x" },
		"Got a helper to do part of this",
		"A helper is doing part of this",
		"Could not get a helper to do part of this",
	],
	[
		"team_status",
		{},
		"Got a helper to do part of this",
		"A helper is doing part of this",
		"Could not get a helper to do part of this",
	],
	[
		"skills",
		{ skill: "x" },
		"Used a skill",
		"Using a skill",
		"Could not use a skill",
	],
	[
		"ask_question",
		{ question: "x" },
		"Asked you a question",
		"Asking you a question",
		"Could not ask you a question",
	],
	[
		"mcp_x_y",
		{},
		"Used an added tool",
		"Using an added tool",
		"Could not use an added tool",
	],
	[
		"frobnicate",
		{},
		"Used an added tool",
		"Using an added tool",
		"Could not use an added tool",
	],
];

describe("plainAction", () => {
	it.each(CASES)("%s %j", (tool, input, done, doing, failed) => {
		expect(say(tool, input)).toBe(done);
		expect(say(tool, input, { inProgress: true, result: undefined })).toBe(
			doing,
		);
		const summary = buildToolSummary({ toolName: tool, input, isError: true });
		expect(plainAction(summary, false, true)).toBe(failed);
		for (const text of [done, doing, failed]) expect(text).not.toMatch(BANNED);
	});

	it("counts several files, pages and mixed changes", () => {
		expect(say("read_files", files("a.txt", "b.txt", "c.txt"))).toBe(
			"Read 3 files",
		);
		expect(
			say("fetch_web_content", page("https://a.com/1", "https://a.com/2")),
		).toBe("Looked at 2 pages on a.com");
		expect(
			say("fetch_web_content", page("https://a.com/1", "https://b.com/2")),
		).toBe("Looked at 2 web pages");
		expect(
			say(
				"apply_patch",
				patch("*** Add File: a.txt", "+x", "*** Delete File: b.txt"),
			),
		).toBe("Changed 2 files");
	});

	it("says something sensible when the details are missing", () => {
		expect(say("read_files", null)).toBe("Read a file");
		expect(say("editor", null)).toBe("Changed a file");
		expect(say("fetch_web_content", null)).toBe("Looked at a web page");
	});
});

describe("plainPermission", () => {
	it.each([
		[
			"editor",
			{ path: "/a/Listing.docx", old_text: "a", new_text: "b" },
			"Change Listing.docx?",
		],
		["editor", { path: "/a/New.txt", new_text: "b" }, "Make New.txt?"],
		["apply_patch", patch("*** Delete File: Old.txt"), "Delete Old.txt?"],
		["run_commands", { commands: ["ls"] }, "Run a task on this computer?"],
		["search_codebase", { queries: ["x"] }, "Search your files?"],
		[
			"fetch_web_content",
			page("https://example.com/a"),
			"Open a page on example.com?",
		],
		["read_files", files("/a/Survey.pdf"), "Read Survey.pdf?"],
		["spawn_agent", { task: "x" }, "Get a helper to do part of this?"],
		["skills", { skill: "x" }, "Use a skill?"],
		["mcp_x", {}, "Use an added tool?"],
	])("%s", (tool, input, title) => {
		expect(plainPermission(tool, input).title).toBe(title);
		expect(title).not.toMatch(BANNED);
	});

	it("leaves the storage code off an attached file's name", () => {
		expect(
			plainPermission("editor", {
				path: "/s/f5d59a50-3b8c-4333-a582-da113d507603-Viewing notes.docx",
				old_text: "a",
				new_text: "b",
			}).title,
		).toBe("Change Viewing notes.docx?");
	});

	it("keeps the full address, command and data for the details", () => {
		expect(
			plainPermission("run_commands", { commands: ["ls -la", "rm x"] }).detail,
		).toBe("ls -la\nrm x");
		expect(
			plainPermission("fetch_web_content", page("https://example.com/a?b=1"))
				.detail,
		).toContain("https://example.com/a?b=1");
		expect(plainPermission("mcp_x", { to: "Ann" }).detail).toMatch(
			/mcp_x[\s\S]*Ann/,
		);
		expect(
			plainPermission("editor", { path: "/a/L.docx", new_text: "hello" })
				.detail,
		).toMatch(/\/a\/L\.docx[\s\S]*hello/);
	});

	it("names the real site, not one hidden in the address", () => {
		expect(
			plainPermission(
				"fetch_web_content",
				page("https://bank.com@evil.example/x"),
			).title,
		).toBe("Open a page on evil.example?");
	});
});

it("names every built-in action in plain words", () => {
	expect(plainActionName("fetch_web_content")).toBe("Open web pages");
	expect(plainActionName("run_commands")).toBe("Run tasks on this computer");
	// Added tools keep their own name, made readable.
	expect(plainActionName("search_listings")).toBe("Search listings");
});

describe("Word files", () => {
	const act = (
		toolName: string,
		input: unknown,
		extra: Partial<ToolSummaryPayload> = {},
	) =>
		plainAction(
			toolSummary({ toolName, input, result: "ok", ...extra }),
			extra.inProgress ?? false,
		);
	const changes = [
		{ do: "text", id: 3, text: "The new wording" },
		{ do: "role", id: 4, role: "subheading" },
		{ do: "insert", after: 5, role: "text", text: "A new line" },
		{ do: "delete", id: 6 },
	];

	it("says what was done to which file", () => {
		const path = "/a/Listing.docx";
		expect(act("read_document", { path })).toBe("Read Listing.docx");
		expect(act("edit_document", { path, changes })).toBe(
			"Changed Listing.docx",
		);
		expect(
			act("create_document", { path, blocks: [{ role: "text", text: "a" }] }),
		).toBe("Made Listing.docx");
		expect(act("offer_designs", { path })).toBe("Suggested three designs");
		expect(
			act("edit_document", { path }, { isError: true, result: "no" }),
		).toBe("Could not change Listing.docx");
	});

	it("shows the new wording behind the details button", () => {
		const { title, detail } = plainPermission("edit_document", {
			path: "/a/Listing.docx",
			fingerprint: "abc123",
			changes,
		});
		expect(title).toBe("Change Listing.docx?");
		expect(detail).toBe(
			[
				"/a/Listing.docx",
				"Paragraph 3: The new wording",
				"Paragraph 4 becomes a smaller heading",
				"New after paragraph 5: A new line",
				"Paragraph 6 is removed",
			].join("\n"),
		);
		expect(
			plainPermission("create_document", {
				path: "Offer.docx",
				blocks: [{ role: "title", text: "Offer" }, { rows: [["a", "b"]] }],
			}),
		).toMatchObject({
			title: "Make Offer.docx?",
			detail: "Offer.docx\nOffer\na | b",
		});
	});

	it("falls back to showing everything when a request is malformed", () => {
		const { detail } = plainPermission("edit_document", {
			path: "a.docx",
			changes: "odd",
		});
		expect(detail).toContain("odd");
	});
});

describe("destroysFiles", () => {
	it.each([
		"rm -rf old",
		"find . -delete",
		"mv a b",
		"Remove-Item old -Recurse",
		"cd x && del report.docx",
	])("flags %s", (command) => {
		expect(destroysFiles(command)).toBe(true);
	});

	it.each([
		"cat model.txt",
		"echo confirm",
		"ls -la",
	])("leaves %s alone", (command) => {
		expect(destroysFiles(command)).toBe(false);
	});
});
