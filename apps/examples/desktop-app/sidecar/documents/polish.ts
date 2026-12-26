import { basename, parse } from "node:path";
import { extractDocumentText } from "@cline/core";
import { isFolderBusy } from "../chat-session";
import { broadcastEvent } from "../context";
import { readJobRecord } from "../job-files";
import { type PolishOffer, patchJobNote, readJobNote } from "../job-notes";
import { findProjectByFolder, resolveOpenTarget } from "../projects";
import type { SidecarContext } from "../types";
import {
	appearanceOf,
	applyLook,
	type DesignId,
	documentWords,
	type Look,
} from "./designs";
import {
	fingerprintOf,
	readLook,
	readWordFile,
	writeBeside,
} from "./open-documents";
import { pageHtml } from "./page-html";
import { READ_ONLY } from "./shared";
import { readWord, WordPackage } from "./word-document";

/** Enough to judge a design by; the chosen file opens in full. */
const PREVIEW_BLOCKS = 40;
const MAX_WORDS_LISTED = 20;

export type WordDifferences = { missing: string[]; added: string[] };

/** Three designs as the page shows them, or why they cannot be shown. */
export type ShownOffer = {
	projectId: string;
	path: string;
	name: string;
	suggested: DesignId;
	reason: string;
	chosen?: string;
	/** Name of the PDF this was rebuilt from, and how the words compare. */
	original?: string;
	differences?: WordDifferences & { more: number };
	previews?: { design: DesignId; html: string }[];
	problem?: string;
};

export const POLISH_COMMANDS = new Set(["get_polish_offer", "choose_polish"]);

async function findOffer(ctx: SidecarContext, sessionId: string) {
	const { polish } = readJobNote(sessionId);
	if (!polish) return undefined;
	const { folder } = await readJobRecord(ctx, sessionId);
	const project = folder ? findProjectByFolder(folder) : undefined;
	return project && { polish, project };
}

/** The file the designs were made for, refused once it has changed. */
function readOriginal(id: string, polish: PolishOffer): Buffer {
	const data = readWordFile(resolveOpenTarget(id, polish.path).path);
	if (fingerprintOf(data) !== polish.fingerprint) {
		throw new Error(
			`${basename(polish.path)} has changed since these designs were made.`,
		);
	}
	return data;
}

function preview(data: Buffer, look: Look, roles: PolishOffer["roles"]) {
	const next = applyLook(data, look, roles);
	const document = readWord(next);
	const word = new WordPackage(next);
	return pageHtml(
		{ ...document, blocks: document.blocks.slice(0, PREVIEW_BLOCKS) },
		{ appearance: appearanceOf(next), image: (part) => word.bytes(part) },
	);
}

export async function getPolishOffer(
	ctx: SidecarContext,
	sessionId: string,
	wordsIn: (path: string) => Promise<string | undefined> = extractDocumentText,
): Promise<ShownOffer | null> {
	const found = await findOffer(ctx, sessionId);
	if (!found) return null;
	const { polish, project } = found;
	const { path, suggested, reason, chosen, original } = polish;
	const shown: ShownOffer = {
		projectId: project.id,
		path,
		name: basename(path),
		suggested,
		reason,
		...(chosen ? { chosen } : {}),
		...(original ? { original: basename(original) } : {}),
	};
	try {
		const data = readOriginal(project.id, polish);
		shown.previews = polish.designs.map((design) => ({
			design,
			html: preview(data, { design, accent: 0 }, polish.roles),
		}));
		if (original) {
			const differences = await compareWithOriginal(
				resolveOpenTarget(project.id, original).path,
				data,
				wordsIn,
			).catch(() => undefined);
			if (differences) shown.differences = differences;
		}
	} catch (error) {
		shown.problem = error instanceof Error ? error.message : String(error);
	}
	return shown;
}

async function compareWithOriginal(
	original: string,
	rebuilt: Buffer,
	wordsIn: (path: string) => Promise<string | undefined>,
) {
	// The reader heads each PDF page "[Page 1]"; the PDF does not say that.
	const words = (await wordsIn(original))?.replace(/^\[Page \d+\]$/gm, "");
	if (!words?.trim()) return undefined;
	// A PDF prints list numbers that a Word file only counts.
	const numbers = readWord(rebuilt).blocks.flatMap(({ marker }) =>
		marker ? [marker] : [],
	);
	const { missing, added } = wordDifferences(
		words,
		[documentWords(rebuilt), ...numbers].join("\n"),
	);
	const first = missing.slice(
		0,
		Math.max(MAX_WORDS_LISTED / 2, MAX_WORDS_LISTED - added.length),
	);
	const listed = {
		missing: first,
		added: added.slice(0, MAX_WORDS_LISTED - first.length),
	};
	return {
		...listed,
		more:
			missing.length +
			added.length -
			listed.missing.length -
			listed.added.length,
	};
}

/** Saves the chosen design beside the original. Uses no AI. */
export async function choosePolish(
	ctx: SidecarContext,
	sessionId: string,
	choice: unknown,
): Promise<{ path: string }> {
	const found = await findOffer(ctx, sessionId);
	if (!found) throw new Error("There are no designs to choose from here.");
	const { polish, project } = found;
	if (isFolderBusy(ctx, project.folder)) {
		throw new Error(READ_ONLY["job-running"]);
	}
	const look = readLook(project.id, choice);
	const data = applyLook(readOriginal(project.id, polish), look, polish.roles);
	const target = resolveOpenTarget(project.id, polish.path).path;
	const made = writeBeside(
		project.id,
		target,
		`${parse(target).name} (polished).docx`,
		data,
	);
	patchJobNote(sessionId, {
		polish: { ...polish, chosen: made.path },
		picked: { file: made.path, from: polish.path },
	});
	broadcastEvent(ctx, "projects_changed", {});
	return made;
}

export async function handlePolishCommand(
	ctx: SidecarContext,
	command: string,
	args: Record<string, unknown>,
): Promise<unknown> {
	const sessionId = String(args.sessionId ?? "").trim();
	if (!sessionId) throw new Error("sessionId is required");
	return command === "choose_polish"
		? await choosePolish(ctx, sessionId, args.look)
		: await getPolishOffer(ctx, sessionId);
}

/** Words as printed, without the punctuation around them. */
function wordsOf(text: string): string[] {
	return text
		.normalize("NFKC")
		.replace(/\u00ad/g, "")
		.replace(/[‐‑–−]/g, "-")
		.replace(/[‘’]/g, "'")
		.replace(/(\p{L})-[^\S\n]*\n\s*(?=\p{L})/gu, "$1")
		.replace(/(\S-)[^\S\n]*\n\s*/g, "$1")
		.split(/\s+/)
		.flatMap((word) => {
			const [trimmed] =
				/(?:-?\p{Sc}?(?=\p{N})|(?=[\p{L}\p{N}])).*[\p{L}\p{M}\p{N}%\p{Sc}]/u.exec(
					word,
				) ?? [];
			return trimmed ? [trimmed] : [];
		});
}

/** A word split at a line end may have had a hyphen of its own. */
const keyOf = (word: string) => word.replace(/(?<=\p{L})-(?=\p{L})/gu, "");

function without(words: string[], others: string[]): string[] {
	const left = new Map<string, number>();
	for (const other of others) {
		left.set(keyOf(other), (left.get(keyOf(other)) ?? 0) + 1);
	}
	return words.filter((word) => {
		const count = left.get(keyOf(word)) ?? 0;
		left.set(keyOf(word), count - 1);
		return count <= 0;
	});
}

/** Words of one text that the other lacks, counting repeats. */
export function wordDifferences(
	original: string,
	rebuilt: string,
): WordDifferences {
	const before = wordsOf(original);
	const after = wordsOf(rebuilt);
	return { missing: without(before, after), added: without(after, before) };
}
