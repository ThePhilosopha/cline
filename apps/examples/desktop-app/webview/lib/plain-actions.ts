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

const cellValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const sheetInput = z.strictObject({
	path: z.string(),
	from: z.string().optional(),
	sheet: z.string().optional(),
	rows: z.array(z.array(cellValue)).optional(),
	changes: z
		.array(
			z.discriminatedUnion("do", [
				z.strictObject({
					do: z.literal("cell"),
					cell: z.string(),
					value: cellValue,
				}),
				z.strictObject({
					do: z.literal("total_row"),
					columns: z.array(z.string()),
					label: z.string().optional(),
				}),
				z.strictObject({
					do: z.literal("column"),
					heading: z.string(),
					formula: z.string(),
				}),
			]),
		)
		.optional(),
});

/**
 * A new Excel file in words; undefined unless every part is recognised. Brief
 * leaves out the folders, for the activity box; a request to allow shows them.
 */
function sheetText(input: unknown, brief = false): string | undefined {
	const request = sheetInput.safeParse(input).data;
	if (!request) return undefined;
	const { path, from, sheet, rows = [], changes = [] } = request;
	return [
		...(brief ? [] : [path]),
		...(from ? [`A new copy of ${brief ? fileName(from) : from}`] : []),
		...(sheet ? [`Sheet: ${sheet}`] : []),
		...rows.map((row) => row.join(" | ")),
		...changes.map((change) => {
			switch (change.do) {
				case "cell":
					return change.value === null
						? `Cell ${change.cell} is left empty`
						: `Cell ${change.cell} becomes: ${change.value}`;
				case "total_row":
					return `Add a total row for: ${change.columns.join(", ")}${change.label ? ` (labelled ${change.label})` : ""}`;
				default:
					return `New column ${change.heading}, using the formula ${change.formula}`;
			}
		}),
	].join("\n");
}

/** The same for a request of a shape not known, still without folders. */
function briefSheetText(input: unknown): string {
	const known = sheetText(input, true);
	if (known !== undefined) return known;
	const { path: _, from, ...rest } = record.safeParse(input).data ?? {};
	return [
		...(typeof from === "string" ? [`A new copy of ${fileName(from)}`] : []),
		asText(rest),
	].join("\n");
}

/** The shared summary, which knows files but not the Word or Excel tools. */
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
		case "save_spreadsheet":
			return buildToolSummary({
				...payload,
				toolName: "editor",
				input: { path, new_text: briefSheetText(input) },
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

const ATTACHMENT_CODE = /(^|[\\/])[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}-/gi;

/** Attached files are stored under a code the person never sees. */
function fileName(path: string): string {
	return displayFileName(path.replace(ATTACHMENT_CODE, "$1"));
}

function fileObject(files: FileItem[]): string {
	if (files.length === 0) return "a file";
	return files.length === 1 ? fileName(files[0].path) : `${files.length} files`;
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

const PROGRAM =
	/\.(?:py|js|mjs|cjs|ts|sh|bash|zsh|rb|pl|php|ps1|bat|cmd|command|applescript|scpt)$/i;

// ponytail: patterns at the start of each part of a command, not a shell
// parser. It can miss an install hidden in a script or a variable.
const INSTALL = new RegExp(
	`^\\s*(?:(?:sudo|env|time|nohup|then|do|else|xargs|exec|command)(?:\\s+-\\S+)*\\s+|\\w+=\\S*\\s+)*(?:\\S*[\\\\/])?(?:${[
		"(?:pip[\\d.]*|pipx|brew|gem|cargo|apt|apt-get|dnf|yum|port|conda|winget|choco)(?:\\s+-\\S+)*\\s+(?:install|reinstall|add)\\b",
		"python[\\d.]*\\s+-m\\s+pip(?:\\s+-\\S+)*\\s+install\\b",
		"uv\\s+(?:pip\\s+install|add|sync|tool\\s+(?:install|run))\\b",
		"(?:npm|pnpm|yarn|bun)(?:\\s+-\\S+)*\\s+(?:install|i|ci|add|create|exec|dlx|x)(?![\\w.-])",
		"(?:npx|pnpx|bunx|uvx)(?![\\w.-])",
		"yarn(?:\\s+-\\S+)*\\s*$",
		"installer\\s+-pkg\\b",
	].join("|")})`,
	"i",
);
/** A download handed straight to a shell. */
const RUN_DOWNLOAD =
	/\b(?:curl|wget)\b[^\n;]*\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|z|da)?sh\b|\b(?:ba|z)?sh\b[^\n]*(?:\$\(|<\()\s*(?:curl|wget)\b/i;

function installsSoftware(command: string): boolean {
	return (
		RUN_DOWNLOAD.test(command) ||
		command
			.replace(/\b(?:ba|z)?sh\s+-[a-z]*c\s+["']/g, ";")
			.split(/[\n;&|()`]/)
			.some((part) => INSTALL.test(part))
	);
}

/** The folder a file is saved in, never a guessed one. */
function savedIn(path: string): string {
	const shown = path.replace(ATTACHMENT_CODE, "$1");
	const parts = shown.split(/[\\/]/);
	const folders = parts.slice(0, -1).filter((part) => part !== ".");
	const folder = folders.at(-1);
	if (!parts.includes("..")) {
		if (folder === undefined) return "Saves in: this conversation's folder";
		if (folder && folder !== "~" && !folder.endsWith(":"))
			return `Saves in: ${folder} folder`;
	}
	return `Saves in: ${shown}`;
}

const editorInput = z.strictObject({
	path: z.string(),
	old_text: z.string().nullish(),
	new_text: z.string(),
	insert_line: z.number().nullish(),
});
const patchInput = z.union([
	z.string(),
	z.strictObject({ input: z.string() }).transform((value) => value.input),
]);

/** A file change as text, only when nothing in the request would be lost. */
function changeText(toolName: string, input: unknown): string | undefined {
	if (toolName === "apply_patch") return patchInput.safeParse(input).data;
	if (toolName !== "editor") return undefined;
	const edit = editorInput.safeParse(input).data;
	if (!edit) return undefined;
	const { path, old_text, new_text, insert_line } = edit;
	return [
		path,
		...(insert_line != null ? [`At line ${insert_line}:`] : []),
		...(old_text != null
			? ["Replace:", old_text, "With:", new_text]
			: [new_text]),
	].join("\n");
}

/** What a request asks to do, and everything there is to check about it. */
export function plainPermission(
	toolName: string,
	input: unknown,
): {
	title: string;
	/** Plain facts to read before deciding. */
	lines: string[];
	detail: string;
	isCode: boolean;
	destroys: boolean;
} {
	const summary = toolSummary({ toolName, input });
	const verb = phrases(summary, true)[2];
	let title = `${verb}?`;

	if (summary.kind === "command" && summary.details.length > 0) {
		const detail = summary.details.join("\n");
		const destroys = destroysFiles(detail);
		const installs = installsSoftware(detail);
		if (installs) title = "Install extra software?";
		const lines = [
			...(installs ? ["Installing adds software to this computer."] : []),
			destroys
				? "This can delete or move files."
				: `This ${installs ? "task can also" : "can"} change files on this computer.`,
		];
		return { title, lines, detail, isCode: true, destroys };
	}

	const files =
		summary.kind === "edit"
			? summary.items.filter((item): item is FileItem => item.type === "file")
			: [];
	const lines: string[] = [];
	const programs = files.filter(
		(file, index) =>
			PROGRAM.test(file.path) &&
			!summary.details[index]?.startsWith("Deleted "),
	);
	if (programs.length > 0) {
		const only = files.length === 1;
		const isNew = only && verb.startsWith("Make ");
		if (only)
			title = `${isNew ? "Write" : "Change"} a small program for this job?`;
		lines.push(
			only
				? `Nimble ${isNew ? "writes" : "changes"} it now and asks again before running it in this conversation.`
				: "This includes a program. Nimble asks again before running it in this conversation.",
		);
	}
	const from = record.safeParse(input).data?.from;
	if (toolName === "save_spreadsheet" && typeof from === "string" && from)
		lines.push(`The original, ${fileName(from)}, stays as it is.`);
	if (files.length === 1 && !verb.startsWith("Delete "))
		lines.push(savedIn(files[0].path));

	const words = documentLines(toolName, input);
	const readable =
		words && /^(?:edit|create)_document$/.test(toolName)
			? [asText(record.parse(input).path), ...words].join("\n")
			: toolName === "save_spreadsheet"
				? sheetText(input)
				: changeText(summary.toolName, input);
	return {
		title,
		lines,
		isCode: programs.length > 0,
		destroys: false,
		detail:
			readable ??
			[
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
	save_spreadsheet: [
		"Make Excel files",
		"Saves a new file and leaves the original as it is.",
	],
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
