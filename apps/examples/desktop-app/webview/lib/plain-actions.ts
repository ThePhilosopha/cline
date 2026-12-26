import {
	buildToolSummary,
	displayFileName,
	type ToolKind,
	type ToolSummary,
	type ToolSummaryItem,
} from "@cline/ui/components/agent-chat/tool-summary";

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

type FileItem = Extract<ToolSummaryItem, { type: "file" }>;

function fileObject(files: FileItem[]): string {
	if (files.length === 0) return "a file";
	return files.length === 1
		? displayFileName(files[0].path)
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

/** What a request asks to do, and everything there is to check about it. */
export function plainPermission(
	toolName: string,
	input: unknown,
): { title: string; detail: string; isCommand: boolean } {
	const summary = buildToolSummary({ toolName, input });
	const title = `${phrases(summary, true)[2]}?`;
	const isCommand = summary.kind === "command";
	if (isCommand && summary.details.length > 0)
		return { title, detail: summary.details.join("\n"), isCommand };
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
