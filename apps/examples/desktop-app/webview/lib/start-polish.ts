import { fileToBase64 } from "@/hooks/chat-session/attachments";
import type { ProjectFile, ProjectSummary } from "@/hooks/use-projects";
import { desktopClient } from "@/lib/desktop-client";
import {
	OLDER_DOCUMENT,
	opensInNimble,
	SPREADSHEET,
} from "../../sidecar/documents/shared";

/** What a new project is called: its folder's name, or the file's. */
const projectName = (file: File, folder: string) =>
	folder.split(/[\\/]/).filter(Boolean).at(-1) ??
	file.name.replace(/\.[^.]+$/, "");

export function fileToPolish(files: readonly File[]): File | undefined {
	return files.find(({ name }) => opensInNimble(name));
}

/** What the person should know before pressing Start. */
export function polishNote(
	files: readonly File[],
	project: ProjectSummary | undefined,
	folder: string,
): string | undefined {
	if (files.length === 0) return undefined;
	const file = fileToPolish(files);
	if (!file) return "Polish works with Word, PDF and text files.";
	const notes = [
		project
			? ""
			: `Nimble will keep this in a new project called ${projectName(file, folder)}.`,
		/\.(?:doc|rtf|odt)$/i.test(file.name)
			? "Nimble will work from a Word copy. Pictures, headers and footnotes may not carry over."
			: "",
	].filter(Boolean);
	return notes.join(" ") || undefined;
}

type Create = (input: {
	name: string;
	goal: string;
	folder?: string;
}) => Promise<ProjectSummary>;

interface Start {
	files: readonly File[];
	project?: ProjectSummary;
	folder: string;
	words: string;
	create: Create;
}

/** The job's file first, then whatever came with it. */
async function addToProject(
	main: File,
	{ files, project, folder, create }: Start,
) {
	const home =
		project ??
		(await create({
			name: projectName(main, folder),
			goal: "",
			...(folder ? { folder } : {}),
		}));
	const add = async (item: File) =>
		(
			await desktopClient.invoke<ProjectFile>("add_project_file", {
				id: home.id,
				name: item.name,
				dataBase64: await fileToBase64(item),
			})
		).path;
	const path = await add(main);
	const others: string[] = [];
	for (const other of files) {
		if (other !== main) others.push(`"${await add(other)}"`);
	}
	return {
		home,
		path,
		also: others.length ? ` Also added: ${others.join(", ")}.` : "",
	};
}

/** Puts the files in a project and words the request that starts the job. */
export async function preparePolish(
	start: Start,
): Promise<{ folder: string; prompt: string }> {
	const file = fileToPolish(start.files);
	if (!file) throw new Error("Polish works with Word, PDF and text files.");
	const added = await addToProject(file, start);
	const { home, also } = added;
	let { path } = added;
	if (OLDER_DOCUMENT.test(path)) {
		({ path } = await desktopClient.invoke<{ path: string }>(
			"copy_as_word",
			{ id: home.id, path },
			{ timeoutMs: null },
		));
	}
	return {
		folder: home.folder,
		prompt: [`Polish "${path}".${also}`, start.words]
			.filter(Boolean)
			.join("\n"),
	};
}

export function fileToAnalyse(files: readonly File[]): File | undefined {
	return files.find(({ name }) => SPREADSHEET.test(name));
}

export function analyseNote(
	files: readonly File[],
	project: ProjectSummary | undefined,
	folder: string,
): string | undefined {
	const file = fileToAnalyse(files);
	return file && !project
		? `Nimble will keep this in a new project called ${projectName(file, folder)}.`
		: undefined;
}

export async function prepareAnalyse(start: Start) {
	const file = fileToAnalyse(start.files);
	if (!file) throw new Error("Analyse works with Excel and CSV files.");
	const { home, path, also } = await addToProject(file, start);
	return {
		folder: home.folder,
		projectId: home.id,
		path,
		prompt: [start.words, `Spreadsheet: "${path}".${also}`]
			.filter(Boolean)
			.join("\n"),
	};
}
