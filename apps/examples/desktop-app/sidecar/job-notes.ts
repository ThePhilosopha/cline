import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveClineDataDir } from "@cline/shared/storage";

/**
 * What Nimble must remember about a conversation after it closes. Kept apart
 * from the conversation's own metadata, which is replaced wholesale on every
 * save: writing there during a job could erase the undo copies the engine
 * records in it.
 */
export type JobNote = {
	openQuestion?: {
		requestId: string;
		question: string;
		options: string[];
		createdAt: string;
	};
	undone?: { runCount: number; ref: string };
};

const notesPath = () => join(resolveClineDataDir(), "job-notes.json");

export function listJobNotes(): Record<string, JobNote> {
	let text: string;
	try {
		text = readFileSync(notesPath(), "utf8");
	} catch {
		return {};
	}
	try {
		const parsed: unknown = JSON.parse(text);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, JobNote>)
			: {};
	} catch (error) {
		console.error("Nimble could not read its job notes", error);
		return {};
	}
}

export function readJobNote(sessionId: string): JobNote {
	return listJobNotes()[sessionId] ?? {};
}

/** Merges into the note; an undefined value removes that part. */
export function patchJobNote(sessionId: string, patch: JobNote): void {
	const notes = listJobNotes();
	const merged = JSON.parse(
		JSON.stringify({ ...notes[sessionId], ...patch }),
	) as JobNote;
	if (Object.keys(merged).length > 0) notes[sessionId] = merged;
	else if (notes[sessionId]) delete notes[sessionId];
	else return;
	const path = notesPath();
	const temporary = `${path}.${process.pid}.tmp`;
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(temporary, JSON.stringify(notes), { mode: 0o600 });
	renameSync(temporary, path);
}
