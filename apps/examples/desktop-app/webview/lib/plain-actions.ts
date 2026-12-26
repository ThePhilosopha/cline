import {
	buildToolSummary,
	displayFileName,
	type ToolKind,
	type ToolSummary,
	type ToolSummaryItem,
	type ToolSummaryPayload,
} from "@cline/ui/components/agent-chat/tool-summary";
import { z } from "zod";

/** [done, in progress, plain verb], each completed by the thing acted on. */
type Verb = readonly [done: string, doing: string, verb: string];

const CHANGE: Verb = ["Changed", "Changing", "Change"];
const FIXED: Partial<Record<ToolKind, Verb>> = {
	command: [
		"Ran a task on this computer",
		"Running a task on this computer",
		"Run a task on this computer",
	],
	search: ["Searched your files", "Searching your files", "Search your files"],
	spawn: [
		"Got a helper to do part of this",
		"A helper is doing part of this",
		"Get a helper to do part of this",
	],
	skill: ["Used a skill", "Using a skill", "Use a skill"],
	question: [
		"Asked you a question",
		"Asking you a question",
		"Ask you a question",
	],
};
const ADDED_TOOL: Verb = [
	"Used an added tool",
	"Using an added tool",
	"Use an added tool",
];

const OFFER: Verb = [
	"Suggested three designs",
	"Choosing three designs",
	"Suggest three designs",
];
const SHEET_FIGURES: Verb = [
	"Worked out the figures",
	"Working out the figures",
	"Work out the figures",
];
const SHEET_CHECK: Verb = [
	"Checked the spreadsheet",
	"Checking the spreadsheet",
	"Check the spreadsheet",
];
const CARDS: Verb = [
	"Added cards to the board",
	"Adding cards to the board",
	"Add cards to the board",
];
const KINDS: Readonly<Record<string, string>> = {
	title: "the title",
	heading: "a heading",
	subheading: "a smaller heading",
	text: "plain text",
	bullets: "a bullet point",
	numbers: "a numbered point",
	quote: "a quote",
};
const record = z.record(z.string(), z.unknown());

/** What a request about a Word file says, in words; undefined if malformed. */
function documentLines(toolName: string, input: unknown): string[] | undefined {
	const list =
		record.safeParse(input).data?.[
			toolName === "edit_document" ? "changes" : "blocks"
		];
	const parts = z.array(record).safeParse(list).data;
	return parts?.map((part) => {
		if (toolName === "create_document") {
			return Array.isArray(part.rows)
				? part.rows
						.map((row) => (Array.isArray(row) ? row.join(" | ") : String(row)))
						.join("\n")
				: String(part.text ?? "");
		}
		switch (part.do) {
			case "text":
				return `Paragraph ${part.id}: ${part.text}`;
			case "role":
				return `Paragraph ${part.id} becomes ${KINDS[String(part.role)] ?? part.role}`;
			case "insert":
				return part.after === 0
					? `New at the start: ${part.text}`
					: `New after paragraph ${part.after}: ${part.text}`;
			case "delete":
				return `Paragraph ${part.id} is removed`;
			default:
				return asText(part);
		}
	});
}

/** The shared summary, which knows files but not the Word tools. */
export function toolSummary(payload: ToolSummaryPayload): ToolSummary {
	const { toolName, input } = payload;
	const path = record.safeParse(input).data?.path;
	const text = documentLines(toolName, input)?.join("\n") ?? "";
	switch (toolName) {
		case "read_document":
			return buildToolSummary({
				...payload,
				toolName: "read_files",
				input: { files: [{ path }] },
			});
		case "edit_document":
			return buildToolSummary({
				...payload,
				toolName: "editor",
				input: { path, old_text: " ", new_text: text },
			});
		case "create_document":
			return buildToolSummary({
				...payload,
				toolName: "editor",
				input: { path, new_text: text },
			});
		default:
			return buildToolSummary(payload);
	}
}

type FileItem = Extract<ToolSummaryItem, { type: "file" }>;

function fileObject(files: FileItem[]): string {
	if (files.length === 0) return "a file";
	return files.length === 1
		? // Attached files are stored under a code the person never sees.
			displayFileName(files[0].path).replace(
				/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}-/i,
				"",
			)
		: `${files.length} files`;
}

/** The site a page is really on; never text placed in front of an "@". */
function site(url: string): string {
	try {
		return new URL(url).host.replace(/^www\./, "");
	} catch {
		return "";
	}
}

function changeVerb(summary: ToolSummary, files: FileItem[]): Verb {
	if (files.length !== 1) return CHANGE;
	if (summary.details[0]?.startsWith("Deleted "))
		return ["Deleted", "Deleting", "Delete"];
	return files[0].fragment === false && files[0].newText !== undefined
		? ["Made", "Making", "Make"]
		: CHANGE;
}

function webObject(summary: ToolSummary, single: string): string {
	const urls = summary.items.flatMap((item) =>
		item.type === "url" ? [item.url] : [],
	);
	const sites = new Set(urls.map(site));
	const [only] = sites;
	if (urls.length === 0 || (sites.size === 1 && !only)) return "a web page";
	if (sites.size > 1) return `${urls.length} web pages`;
	return urls.length === 1
		? `${single}${only}`
		: `${urls.length} pages on ${only}`;
}

/** The three forms of one action, each a whole phrase. */
function phrases(summary: ToolSummary, permission: boolean): Verb {
	const files = summary.items.filter(
		(item): item is FileItem => item.type === "file",
	);
	const complete = (verb: Verb, object: string): Verb => [
		`${verb[0]} ${object}`,
		`${verb[1]} ${object}`,
		`${verb[2]} ${object}`,
	];
	if (summary.toolName === "offer_designs") return OFFER;
	if (summary.toolName === "add_board_cards") return CARDS;
	if (summary.toolName === "analyse_spreadsheet") return SHEET_FIGURES;
	if (summary.toolName === "check_spreadsheet") return SHEET_CHECK;
	switch (summary.kind) {
		case "read":
			return complete(["Read", "Reading", "Read"], fileObject(files));
		case "edit":
			return complete(changeVerb(summary, files), fileObject(files));
		case "web":
			return permission
				? complete(
						["Opened", "Opening", "Open"],
						webObject(summary, "a page on "),
					)
				: complete(
						["Looked at", "Looking at", "Look at"],
						webObject(summary, ""),
					);
		case "team":
			return FIXED.spawn ?? ADDED_TOOL;
		default:
			return FIXED[summary.kind] ?? ADDED_TOOL;
	}
}

/** One plain sentence for something the assistant did or is doing. */
export function plainAction(
	summary: ToolSummary,
	inProgress: boolean,
	failed = summary.errorText !== undefined,
): string {
	const [done, doing, verb] = phrases(summary, false);
	if (inProgress) return doing;
	return failed
		? `Could not ${verb.charAt(0).toLowerCase()}${verb.slice(1)}`
		: done;
}

function asText(input: unknown): string {
	if (typeof input === "string") return input;
	try {
		return JSON.stringify(input, null, 2) ?? "";
	} catch {
		return String(input);
	}
}

// ponytail: a word match, not a command parser, so it can miss (`> file`, a
// script). The card says every command can change files.
export function destroysFiles(command: string): boolean {
	return /\b(rm|rmdir|del|erase|shred|mv|remove-item)\b|\s-delete\b/i.test(
		command,
	);
}

/** What a request asks to do, and everything there is to check about it. */
export function plainPermission(
	toolName: string,
	input: unknown,
): { title: string; detail: string; isCommand: boolean } {
	const summary = toolSummary({ toolName, input });
	const title = `${phrases(summary, true)[2]}?`;
	const isCommand = summary.kind === "command";
	if (isCommand && summary.details.length > 0)
		return { title, detail: summary.details.join("\n"), isCommand };
	const words = documentLines(toolName, input);
	if (words && /^(?:edit|create)_document$/.test(toolName)) {
		const path = asText(record.parse(input).path);
		return { title, detail: [path, ...words].join("\n"), isCommand };
	}
	return {
		title,
		isCommand,
		detail: [
			...(title === `${ADDED_TOOL[2]}?` ? [toolName] : []),
			asText(input),
		].join("\n"),
	};
}

/** Built-in actions as Settings names them: [name, what it means]. */
const BUILT_IN: Readonly<Record<string, readonly [string, string]>> = {
	web_search: [
		"Search the web",
		"Finds up-to-date information online, where your assistant supports it.",
	],
	read_files: ["Read your files", "Opens files in the folder it works in."],
	read_document: ["Read Word files", "Reads the words and headings in one."],
	edit_document: [
		"Change Word files",
		"Changes only the paragraphs you ask about.",
	],
	create_document: ["Make Word files", "Makes a new, designed document."],
	offer_designs: ["Suggest designs", "Shows three designs to choose from."],
	add_board_cards: ["Add board cards", "Adds steps to a project's board."],
	analyse_spreadsheet: [
		"Work out spreadsheet figures",
		"Adds up, filters and groups the rows of a spreadsheet.",
	],
	check_spreadsheet: [
		"Check spreadsheets",
		"Looks for formula errors and numbers that look wrong.",
	],
	search_codebase: [
		"Search your files",
		"Finds words and phrases across the files in a folder.",
	],
	run_commands: [
		"Run tasks on this computer",
		"Does things such as converting or sorting files. Asks first.",
	],
	editor: ["Make and change files", "Creates files and edits existing ones."],
	fetch_web_content: ["Open web pages", "Reads a page you or it chooses."],
	skills: ["Use skills", "Follows the step-by-step skills you have added."],
	ask_question: [
		"Ask you questions",
		"Checks with you when a decision is yours to make.",
	],
	tasks: ["Schedule work", "Sets up work for later when you ask for it."],
	spawn_agent: [
		"Use helpers",
		"Hands part of a large job to a second assistant.",
	],
	ux_verifier: ["Check screens", "Checks how a web page or app looks."],
	teams: [
		"Use a team of helpers",
		"Splits a large job between several assistants.",
	],
};

export function plainActionName(name: string): string {
	const known = BUILT_IN[name]?.[0];
	if (known) return known;
	const words = name.replace(/[_-]+/g, " ").trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
}

export function plainActionDetail(name: string): string | undefined {
	return BUILT_IN[name]?.[1];
}
