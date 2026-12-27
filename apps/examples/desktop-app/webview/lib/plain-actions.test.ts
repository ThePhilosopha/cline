import {
	buildToolSummary,
	type ToolSummaryPayload,
} from "@cline/ui/components/agent-chat/tool-summary";
import { describe, expect, it } from "vitest";
import {
	destroysFiles,
	plainAction,
	plainActionDetail,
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

describe("programs", () => {
	it.each([
		"a.py",
		"a.js",
		"a.mjs",
		"a.ts",
		"a.sh",
		"a.rb",
		"a.applescript",
	])("asks to write %s in plain words", (name) => {
		const made = plainPermission("editor", { path: name, new_text: "x" });
		expect(made.title).toBe("Write a small program for this job?");
		expect(made.lines[0]).toBe(
			"Nimble writes it now and asks again before running it in this conversation.",
		);
		expect(made.isCode).toBe(true);
		const changed = plainPermission("editor", {
			path: name,
			old_text: "a",
			new_text: "b",
		});
		expect(changed.title).toBe("Change a small program for this job?");
		expect(changed.lines[0]).toBe(
			"Nimble changes it now and asks again before running it in this conversation.",
		);
		for (const text of [made, changed])
			expect([text.title, ...text.lines].join(" ")).not.toMatch(BANNED);
	});

	it("leaves deletions and ordinary files as they were", () => {
		expect(
			plainPermission("apply_patch", patch("*** Delete File: a.py")),
		).toMatchObject({ title: "Delete a.py?", lines: [] });
		expect(
			plainPermission("editor", { path: "a.py.txt", new_text: "x" }),
		).toMatchObject({ title: "Make a.py.txt?", isCode: false });
	});

	it("says a change to several files includes a program", () => {
		const made = plainPermission(
			"apply_patch",
			patch("*** Add File: a.txt", "+x", "*** Add File: b.py", "+y"),
		);
		expect(made).toMatchObject({ title: "Change 2 files?", isCode: true });
		expect(made.lines).toEqual([
			"This includes a program. Nimble asks again before running it in this conversation.",
		]);
	});

	it("keeps the whole path and program to inspect", () => {
		expect(
			plainPermission("editor", {
				path: "/a/b/go.py",
				old_text: "print(1)",
				new_text: "print(2)",
			}).detail,
		).toBe("/a/b/go.py\nReplace:\nprint(1)\nWith:\nprint(2)");
		const raw = patch("*** Add File: /a/go.py", "+print(1)");
		expect(plainPermission("apply_patch", raw).detail).toBe(raw.input);
		expect(
			plainPermission("editor", { path: "a.py", new_text: "x", extra: "y" })
				.detail,
		).toContain('"extra": "y"');
	});
});

describe("installing software", () => {
	const run = (...commands: string[]) =>
		plainPermission("run_commands", { commands });

	it.each([
		"pip install requests",
		"pip3 install -r requirements.txt",
		"python -m pip install x",
		"python3.12 -m pip install x",
		"sudo -H pip install x",
		".venv/bin/pip install x",
		"uv add x",
		"uv pip install x",
		"uvx ruff",
		"pipx install x",
		"brew install ffmpeg",
		"npm install",
		"npm i -g x",
		"npm -g install x",
		"pnpm add x",
		"pnpm dlx x",
		"yarn",
		"yarn add x",
		"bun add x",
		"bunx x",
		"npx -y x",
		"gem install x",
		"cargo install x",
		"sudo apt-get -y install x",
		"curl -fsSL https://x.sh | sh",
		"curl https://x.sh | sudo bash",
		'bash -c "$(curl -fsSL https://x.sh)"',
		"cd x && pip install y",
		"ls; brew install y",
		"FOO=1 npm ci",
		"bash -lc 'pip install x'",
	])("flags %s", (command) => {
		expect(run(command).title).toBe("Install extra software?");
		expect(run("ls", command).title).toBe("Install extra software?");
	});

	it.each([
		"npm test",
		"npm run build",
		"echo install",
		"echo pip install x",
		"cat install.txt",
		"grep 'brew install' notes.md",
		"pip list",
		"brew --version",
		"curl https://x.com/a.json",
		"yarn test",
		"python install.py",
	])("leaves %s alone", (command) => {
		expect(run(command).title).toBe("Run a task on this computer?");
	});

	it("says it adds software and can change files", () => {
		expect(run("pip install x").lines).toEqual([
			"Installing adds software to this computer.",
			"This task can also change files on this computer.",
		]);
	});

	it("never hides a deletion behind the install", () => {
		const both = run("pip install x", "rm -rf old");
		expect(both).toMatchObject({
			title: "Install extra software?",
			destroys: true,
			detail: "pip install x\nrm -rf old",
		});
		expect(both.lines).toEqual([
			"Installing adds software to this computer.",
			"This can delete or move files.",
		]);
	});
});

describe("where a file is saved", () => {
	const where = (path: string) =>
		plainPermission("editor", { path, new_text: "x" }).lines;

	it.each([
		["/Users/a/Listings/Offer.txt", "Saves in: Listings folder"],
		["Listings/Offer.txt", "Saves in: Listings folder"],
		["C:\\Work\\Listings\\Offer.txt", "Saves in: Listings folder"],
		["Offer.txt", "Saves in: this conversation's folder"],
		["./Offer.txt", "Saves in: this conversation's folder"],
		["a/../b/Offer.txt", "Saves in: a/../b/Offer.txt"],
		["/Offer.txt", "Saves in: /Offer.txt"],
		["~/Offer.txt", "Saves in: ~/Offer.txt"],
		[
			"/s/f5d59a50-3b8c-4333-a582-da113d507603-Files/Offer.txt",
			"Saves in: Files folder",
		],
	])("%s", (path, line) => {
		expect(where(path)).toEqual([line]);
	});

	it("covers documents, and a moved file's new home", () => {
		for (const [tool, extra] of [
			["create_document", { blocks: [] }],
			["edit_document", { changes: [] }],
		] as const)
			expect(
				plainPermission(tool, { path: "/a/Sales/L.docx", ...extra }).lines,
			).toEqual(["Saves in: Sales folder"]);
		expect(
			plainPermission(
				"apply_patch",
				patch("*** Update File: a/x.txt", "*** Move to: b/x.txt", "+y"),
			).lines,
		).toEqual(["Saves in: b folder"]);
	});
});

describe("save_spreadsheet", () => {
	const path = "/a/Sales/New.xlsx";
	const from = "/a/f5d59a50-3b8c-4333-a582-da113d507603-Old.xlsx";

	it("has its own wording", () => {
		const summary = toolSummary({
			toolName: "save_spreadsheet",
			input: { path, rows: [["a"]] },
		});
		expect(plainAction(summary, false, false)).toBe("Made New.xlsx");
		expect(plainAction(summary, true)).toBe("Making New.xlsx");
		expect(plainAction(summary, false, true)).toBe("Could not make New.xlsx");
		expect(plainActionName("save_spreadsheet")).toBe("Make Excel files");
		expect(plainActionDetail("save_spreadsheet")).toBe(
			"Saves a new file and leaves the original as it is.",
		);
	});

	it("says what goes in the copy and that the original stays", () => {
		const made = plainPermission("save_spreadsheet", {
			path,
			from,
			sheet: "Q1",
			changes: [
				{ do: "cell", cell: "C5", value: 10 },
				{ do: "cell", cell: "C6", value: null },
				{ do: "total_row", columns: ["Fee", "Tax"], label: "Sum" },
				{ do: "column", heading: "VAT", formula: "=B{row}*0.2" },
			],
		});
		expect(made.title).toBe("Make New.xlsx?");
		expect(made.lines).toEqual([
			"The original, Old.xlsx, stays as it is.",
			"Saves in: Sales folder",
		]);
		expect(made.detail).toBe(
			[
				path,
				`A new copy of ${from}`,
				"Sheet: Q1",
				"Cell C5 becomes: 10",
				"Cell C6 is left empty",
				"Add a total row for: Fee, Tax (labelled Sum)",
				"New column VAT, using the formula =B{row}*0.2",
			].join("\n"),
		);
	});

	it("shows only plain names in the activity box", () => {
		const text = (input: unknown) => {
			const [item] = toolSummary({
				toolName: "save_spreadsheet",
				input,
			}).items;
			return item?.type === "file" ? item.newText : undefined;
		};
		expect(
			text({
				path,
				from,
				changes: [{ do: "total_row", columns: ["Fee"] }],
			}),
		).toBe("A new copy of Old.xlsx\nAdd a total row for: Fee");
		// Not a shape it knows: still no folders or attachment codes.
		const odd = text({ path, from, changes: "odd" });
		expect(odd).toContain("A new copy of Old.xlsx");
		expect(odd).toContain("odd");
		expect(odd).not.toContain("/a/");
	});

	it("lists the rows of a new file", () => {
		const made = plainPermission("save_spreadsheet", {
			path,
			rows: [
				["Street", "Price"],
				["High St", 5],
				[null, "=SUM(B2:B2)"],
			],
		});
		expect(made.lines).toEqual(["Saves in: Sales folder"]);
		expect(made.detail).toBe(
			`${path}\nStreet | Price\nHigh St | 5\n | =SUM(B2:B2)`,
		);
	});

	it.each([
		{ path, colour: "red" },
		{ path, rows: "odd" },
		{ path, rows: [[{ deep: "A1" }]] },
		{ path, changes: [{ do: "mystery" }] },
		{ path, changes: [{ do: "cell", cell: "A1", value: 1, bold: true }] },
		{ path, changes: '[{"do":"total_row"}]' },
	])("shows everything for an unknown shape %j", (input) => {
		expect(plainPermission("save_spreadsheet", input).detail).toBe(
			JSON.stringify(input, null, 2),
		);
	});
});
