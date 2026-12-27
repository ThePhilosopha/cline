import { randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import {
	dirname,
	extname,
	isAbsolute,
	join,
	parse,
	relative,
	resolve,
	sep,
} from "node:path";
import { resolveClineDataDir, trustWorkspace } from "@cline/shared/storage";
import { z } from "zod";
import { type BoardCard, PLAN_PROMPT } from "../webview/lib/board";

const MAX_NAME = 60;
const MAX_GOAL = 180;
const MAX_REMEMBERED_TEXT = 140;
const MAX_REMEMBERED_LINES = 30;
const MAX_TASK_TITLE = 200;
const MAX_TASKS = 200;
export const MAX_FILE_BYTES = 24 * 1024 * 1024;
const MAX_LIST_DEPTH = 4;
const MAX_LIST_ENTRIES = 2_000;
const MAX_LISTED_FILES = 50;
const UNREADABLE = "Nimble could not read your projects.";

// Anything else is shown in Finder, so a click can never run a program.
const OPENABLE = new Set(
	"pdf doc docx xls xlsx csv ppt pptx pages numbers key txt md rtf html png jpg jpeg gif webp heic svg tif tiff mid midi wav mp3 m4a aif aiff mp4 mov psd ai".split(
		" ",
	),
);

const projectSchema = z.object({
	id: z.string().min(1),
	name: z.string(),
	goal: z.string(),
	folder: z.string().min(1),
	remembers: z.array(z.object({ id: z.string(), text: z.string() })),
	askBeforeChanges: z.boolean(),
	/** Folder-relative, forward slashes. */
	made: z.array(z.string()),
	tasks: z
		.array(
			z.object({
				id: z.string().min(1),
				title: z.string(),
				done: z.boolean(),
				sessionId: z.string().optional(),
				declined: z.boolean().optional(),
			}),
		)
		.default([]),
	createdAt: z.string(),
});

export type Project = z.infer<typeof projectSchema>;
export type Task = Project["tasks"][number];
export type ProjectSummary = Omit<Project, "tasks"> & {
	tasks: BoardCard[];
	folderFound: boolean;
};
export type ProjectFile = {
	path: string;
	name: string;
	modifiedAt: string;
	madeByNimble: boolean;
};

function storePath(): string {
	return join(resolveClineDataDir(), "projects.json");
}

function readProjects(): Project[] {
	const path = storePath();
	const damaged = `${path}.damaged`;
	if (!existsSync(path)) {
		// Keep reporting the damage until a new list replaces the old one.
		if (existsSync(damaged)) throw new Error(UNREADABLE);
		return [];
	}
	const text = readFileSync(path, "utf8");
	try {
		return z.array(projectSchema).parse(JSON.parse(text));
	} catch {
		renameSync(path, damaged);
		throw new Error(UNREADABLE);
	}
}

function writeProjects(projects: Project[]): void {
	const path = storePath();
	const temporary = `${path}.${process.pid}.tmp`;
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(temporary, `${JSON.stringify(projects, null, 2)}\n`, {
		mode: 0o600,
	});
	renameSync(temporary, path);
}

function realFolder(folder: string): string {
	try {
		return realpathSync(folder);
	} catch {
		return resolve(folder);
	}
}

function folderExists(folder: string): boolean {
	try {
		return statSync(folder).isDirectory();
	} catch {
		return false;
	}
}

function requireProject(projects: Project[], id: string): Project {
	const project = projects.find((entry) => entry.id === id);
	if (!project) throw new Error("That project is no longer in Nimble.");
	return project;
}

export function getProject(id: string): Project {
	return requireProject(readProjects(), id);
}

function cleanName(name: string): string {
	return (
		name
			// biome-ignore lint/suspicious/noControlCharactersInRegex: file names must not carry them
			.replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, " ")
			.replace(/\s+/g, " ")
			.replace(/^[\s.]+|[\s.]+$/g, "")
			.slice(0, 120)
			.trim()
	);
}

function requireName(name: string): string {
	const trimmed = name.trim().slice(0, MAX_NAME);
	if (!trimmed) throw new Error("The project needs a name.");
	return trimmed;
}

function chooseFolder(folder: string, others: Project[]): string {
	if (!isAbsolute(folder) || !folderExists(folder)) {
		throw new Error("Nimble could not find that folder.");
	}
	const real = realFolder(folder);
	const owner = others.find((entry) => realFolder(entry.folder) === real);
	if (owner) throw new Error(`That folder already belongs to ${owner.name}.`);
	return real;
}

function makeFolder(name: string): string {
	const parent = join(homedir(), "Documents", "Nimble");
	mkdirSync(parent, { recursive: true });
	const base = cleanName(name) || "Project";
	for (let copy = 1; ; copy++) {
		const folder = join(parent, copy === 1 ? base : `${base} ${copy}`);
		try {
			mkdirSync(folder);
			return realFolder(folder);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
}

export function listProjects(): ProjectSummary[] {
	return readProjects().map((project) => ({
		...project,
		folderFound: folderExists(project.folder),
	}));
}

export function findProjectByFolder(cwd: string): Project | undefined {
	if (!cwd) return undefined;
	const real = realFolder(cwd);
	return readProjects().find((entry) => realFolder(entry.folder) === real);
}

export function createProject(input: {
	name: string;
	goal: string;
	folder?: string;
}): Project {
	const name = requireName(input.name);
	let projects: Project[] = [];
	try {
		projects = readProjects();
	} catch (error) {
		// The damaged list is already kept aside; a new project starts a new list.
		if (existsSync(storePath())) throw error;
	}
	const folder = input.folder
		? chooseFolder(input.folder, projects)
		: makeFolder(name);
	const project: Project = {
		id: randomUUID(),
		name,
		goal: input.goal.trim().slice(0, MAX_GOAL),
		folder,
		remembers: [],
		askBeforeChanges: false,
		made: [],
		tasks: [],
		createdAt: new Date().toISOString(),
	};
	writeProjects([...projects, project]);
	// Only a folder Nimble just made is known to hold nothing unexpected.
	if (!input.folder) trustWorkspace(folder);
	return project;
}

export function updateProject(
	id: string,
	patch: Partial<
		Pick<Project, "name" | "goal" | "folder" | "remembers" | "askBeforeChanges">
	>,
): Project {
	const projects = readProjects();
	const project = requireProject(projects, id);
	if (patch.name !== undefined) project.name = requireName(patch.name);
	if (patch.goal !== undefined)
		project.goal = patch.goal.trim().slice(0, MAX_GOAL);
	if (patch.folder !== undefined) {
		project.folder = chooseFolder(
			patch.folder,
			projects.filter((entry) => entry.id !== id),
		);
	}
	if (patch.remembers !== undefined) {
		project.remembers = patch.remembers
			.map((line) => ({
				id: line.id,
				text: line.text
					.replace(/\s+/g, " ")
					.trim()
					.slice(0, MAX_REMEMBERED_TEXT),
			}))
			.filter((line) => line.text)
			.slice(0, MAX_REMEMBERED_LINES);
	}
	if (patch.askBeforeChanges !== undefined)
		project.askBeforeChanges = patch.askBeforeChanges;
	writeProjects(projects);
	return project;
}

export function removeProject(id: string): void {
	writeProjects(readProjects().filter((project) => project.id !== id));
}

function cleanTitle(title: string): string {
	return title.replace(/\s+/g, " ").trim().slice(0, MAX_TASK_TITLE).trim();
}

const newTask = (title: string): Task => ({
	id: randomUUID(),
	title,
	done: false,
});

/** Over the limit, the oldest finished cards go first. */
function trimTasks(tasks: Task[]): Task[] {
	let extra = tasks.length - MAX_TASKS;
	return tasks.filter((task) => !(task.done && extra-- > 0)).slice(-MAX_TASKS);
}

function changeTasks(
	projectId: string,
	change: (tasks: Task[]) => Task[],
): void {
	const projects = readProjects();
	const project = requireProject(projects, projectId);
	project.tasks = trimTasks(change(project.tasks));
	writeProjects(projects);
}

/** Returns how many were new. */
export function addTasks(projectId: string, titles: string[]): number {
	let added = 0;
	changeTasks(projectId, (tasks) => {
		const open = new Set(
			tasks.filter((task) => !task.done).map((task) => task.title),
		);
		for (const title of titles.map(cleanTitle)) {
			if (!title || open.has(title)) continue;
			open.add(title);
			tasks.push(newTask(title));
			added++;
		}
		return tasks;
	});
	return added;
}

export function setTaskDone(
	projectId: string,
	taskId: string,
	done: boolean,
): void {
	changeTasks(projectId, (tasks) =>
		tasks.map((task) => (task.id === taskId ? { ...task, done } : task)),
	);
}

export function removeTask(projectId: string, taskId: string): void {
	changeTasks(projectId, (tasks) => tasks.filter((task) => task.id !== taskId));
}

/**
 * Puts a job on its project's board: its own card, else a waiting card of the
 * same name, else a new one. True when the folder belongs to a project.
 */
export function startTask(
	folder: string,
	sessionId: string,
	prompt: string,
): boolean {
	const project = findProjectByFolder(folder);
	const title = cleanTitle(prompt) || "Look at a file";
	if (!project || prompt === PLAN_PROMPT) return false;
	changeTasks(project.id, (tasks) => {
		// A waiting card first, then one whose job stopped before finishing.
		const same = tasks.filter((task) => !task.done && task.title === title);
		const card =
			tasks.find((task) => task.sessionId === sessionId) ??
			same.find((task) => !task.sessionId) ??
			same[0];
		if (card)
			Object.assign(card, { sessionId, done: false, declined: undefined });
		else tasks.push({ ...newTask(title), sessionId });
		return tasks;
	});
	return true;
}

function changeSessionTask(
	sessionId: string,
	change: (task: Task) => void,
): boolean {
	const projects = readProjects();
	const task = projects
		.flatMap((project) => project.tasks)
		.find((entry) => entry.sessionId === sessionId);
	if (!task) return false;
	change(task);
	writeProjects(projects);
	return true;
}

/** A finished job's card is done; a stopped, failed or declined one is not. */
export function settleTask(
	sessionId: string,
	completed: boolean,
	declined = false,
): boolean {
	return changeSessionTask(sessionId, (task) => {
		task.done = completed && !declined;
		task.declined = declined || undefined;
	});
}

export function forgetTaskSession(sessionId: string): boolean {
	return changeSessionTask(sessionId, (task) => {
		delete task.sessionId;
	});
}

/** Files added by the person since Nimble opened, so a job never claims them. */
const addedByPerson = new Set<string>();

export function recordMadeFiles(folder: string, paths: string[]): void {
	const project = findProjectByFolder(folder);
	if (!project) return;
	const own = paths.filter(
		(path) => !addedByPerson.has(join(project.folder, path)),
	);
	const made = [...new Set([...project.made, ...own])];
	if (made.length === project.made.length) return;
	writeProjects(
		readProjects().map((entry) =>
			entry.id === project.id ? { ...entry, made } : entry,
		),
	);
}

export function listProjectFiles(id: string): {
	files: ProjectFile[];
	truncated: boolean;
} {
	const project = requireProject(readProjects(), id);
	const made = new Set(project.made);
	const files: ProjectFile[] = [];
	let seen = 0;
	let truncated = false;
	const visit = (directory: string, depth: number) => {
		let entries: import("node:fs").Dirent[];
		try {
			entries = readdirSync(directory, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
			if (++seen > MAX_LIST_ENTRIES) {
				truncated = true;
				return;
			}
			const path = join(directory, entry.name);
			if (entry.isDirectory()) {
				if (depth < MAX_LIST_DEPTH) visit(path, depth + 1);
				else truncated = true;
			} else if (entry.isFile()) {
				const local = relative(project.folder, path).split(sep).join("/");
				try {
					files.push({
						path: local,
						name: entry.name,
						modifiedAt: statSync(path).mtime.toISOString(),
						madeByNimble: made.has(local),
					});
				} catch {
					// Removed while the folder was being read.
				}
			}
		}
	};
	visit(project.folder, 1);
	files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
	return {
		files: files.slice(0, MAX_LISTED_FILES),
		truncated: truncated || files.length > MAX_LISTED_FILES,
	};
}

export function addProjectFile(
	id: string,
	name: string,
	bytes: Uint8Array,
): ProjectFile {
	const project = requireProject(readProjects(), id);
	if (!folderExists(project.folder))
		throw new Error("Nimble could not find this project's folder.");
	if (bytes.byteLength > MAX_FILE_BYTES)
		throw new Error("That file is larger than 24 MB.");
	const clean = cleanName(name.split(/[\\/]/).pop() ?? "") || "File";
	const { name: stem, ext } = parse(clean);
	for (let copy = 1; ; copy++) {
		const fileName = copy === 1 ? clean : `${stem} ${copy}${ext}`;
		const path = join(project.folder, fileName);
		try {
			writeFileSync(path, bytes, { flag: "wx" });
			addedByPerson.add(path);
			return {
				path: fileName,
				name: fileName,
				modifiedAt: statSync(path).mtime.toISOString(),
				madeByNimble: false,
			};
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			// The same file again, for instance dragged out of this very folder.
			const existing = statSync(path);
			if (
				existing.isFile() &&
				existing.size === bytes.byteLength &&
				readFileSync(path).equals(bytes)
			) {
				return {
					path: fileName,
					name: fileName,
					modifiedAt: existing.mtime.toISOString(),
					madeByNimble: project.made.includes(fileName),
				};
			}
		}
	}
}

/** Never replaces a file: "Name.pdf", then "Name 2.pdf". Returns the name used. */
export function writeNewFile(
	directory: string,
	name: string,
	data: Uint8Array,
): string {
	const clean = cleanName(name) || "File";
	const { name: stem, ext } = parse(clean);
	for (let copy = 1; ; copy++) {
		const fileName = copy === 1 ? clean : `${stem} ${copy}${ext}`;
		try {
			writeFileSync(join(directory, fileName), data, { flag: "wx" });
			return fileName;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
}

export function resolveOpenTarget(
	id: string,
	path: string,
): { path: string; mode: "open" | "reveal" } {
	const { folder } = requireProject(readProjects(), id);
	let target: string;
	try {
		target = realpathSync(resolve(folder, path));
	} catch {
		throw new Error("Nimble could not find that file.");
	}
	const local = relative(realFolder(folder), target);
	if (local === ".." || local.startsWith(`..${sep}`) || isAbsolute(local))
		throw new Error("That file is outside this project.");
	return {
		path: target,
		mode: OPENABLE.has(extname(target).slice(1).toLowerCase())
			? "open"
			: "reveal",
	};
}

const GENERAL_INSTRUCTIONS = `The person you are helping is not a developer. Use plain, professional language and never show code, commands or file paths unless asked.
Decide small things yourself. Use ask_question only for a decision that is genuinely theirs. State the facts in the question and name the file and page or row each came from.
Use the document tools for Word files. Change only the paragraphs asked about. For Polish, call offer_designs and do not rewrite the words; if wording changes were asked for too, say they come after a design is chosen. For a PDF, first rebuild it word for word with create_document, then call offer_designs with rebuilt_from.
For any figure from a spreadsheet or CSV file use analyse_spreadsheet, and check_spreadsheet to find mistakes. Never work figures out yourself. Never change the original spreadsheet: name the cell and what should be in it. Only when the person asks for a change or a new Excel file, save a new copy with save_spreadsheet, never with a script. Its reply confirms the save: do not run commands to look for or check files.
Give new files clear, human names. Keep originals: save a new version beside them unless told to change them.
When you finish, say in one or two sentences what is ready and anything they should check.`;

/** Sent with every request in the conversation, so it stays short. */
export function nimbleInstructions(project?: Project): string {
	if (!project) return GENERAL_INSTRUCTIONS;
	return [
		`${GENERAL_INSTRUCTIONS}\n`,
		`Project: ${project.name}`,
		project.goal && `Goal: ${project.goal}`,
		project.remembers.length > 0 && "Remember:",
		...project.remembers.map((line) => `- ${line.text}`),
	]
		.filter(Boolean)
		.join("\n");
}
