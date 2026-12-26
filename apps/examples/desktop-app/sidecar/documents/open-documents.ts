import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { copyFile, open, readFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
	basename,
	dirname,
	extname,
	join,
	parse,
	relative,
	sep,
} from "node:path";
import { extractDocumentText } from "@cline/core";
import { z } from "zod";
import { isFolderBusy } from "../chat-session";
import { broadcastEvent, getSidecarContextOwner } from "../context";
import {
	getProject,
	MAX_FILE_BYTES,
	recordMadeFiles,
	resolveOpenTarget,
	writeNewFile,
} from "../projects";
import { loadSheets, viewSheets } from "../sheets/sheets";
import type { SidecarContext } from "../types";
import {
	appearanceOf,
	applyLook,
	DESIGNS,
	type DesignId,
	lookOf,
} from "./designs";
import { pagePicture, pdfPages, savePdf, toWordCopy } from "./mac-documents";
import { pageHtml } from "./page-html";
import { joinNames, OLDER_DOCUMENT, READ_ONLY, type ReadOnly } from "./shared";
import {
	type Block,
	type Change,
	changeWord,
	keepLooks,
	ROLES,
	readWord,
	WordPackage,
} from "./word-document";

export { READ_ONLY };

const MAX_VERSIONS = 50;
const MAX_VERSION_BYTES = 100 * 1024 * 1024;
const CHECK_EVERY_MS = 2_000;
const CHANGED = "This file has changed since you opened it.";

export type OpenDocument = {
	/** Folder-relative, forward slashes. */
	path: string;
	name: string;
	fingerprint: string;
	html: string;
	blocks: Block[];
	hidden: string[];
	look?: { design: DesignId; accent: number };
	readOnly?: ReadOnly;
	canUndo: boolean;
	canRedo: boolean;
};

type OpenFile = {
	id: string;
	path: string;
	target: string;
	fingerprint: string;
	size: number;
	modifiedAt: number;
	readOnly: OpenDocument["readOnly"];
	past: Buffer[];
	future: Buffer[];
};

const openFiles = new WeakMap<SidecarContext, Map<string, OpenFile>>();
const timers = new WeakMap<SidecarContext, ReturnType<typeof setInterval>>();
const queues = new Map<string, Promise<unknown>>();

function filesOf(ctx: SidecarContext): Map<string, OpenFile> {
	const owner = getSidecarContextOwner(ctx);
	const files = openFiles.get(owner) ?? new Map<string, OpenFile>();
	openFiles.set(owner, files);
	return files;
}

export function fingerprintOf(data: Buffer): string {
	return createHash("sha256").update(data).digest("hex");
}

/** One change to a file at a time, whoever asks for it. */
export async function oneAtATime<T>(
	target: string,
	work: () => Promise<T>,
): Promise<T> {
	const before = queues.get(target) ?? Promise.resolve();
	const current = before.catch(() => {}).then(work);
	queues.set(target, current);
	try {
		return await current;
	} finally {
		if (queues.get(target) === current) queues.delete(target);
	}
}

/** The bytes of a Word file, or a plain reason why it cannot be shown. */
export function readWordFile(target: string): Buffer {
	if (extname(target).toLowerCase() !== ".docx") {
		throw new Error("Nimble can only show Word files here.");
	}
	if (statSync(target).size > MAX_FILE_BYTES) {
		throw new Error("That file is larger than 24 MB.");
	}
	const data = readFileSync(target);
	// Word wraps a file with a password in its older container.
	if (data.subarray(0, 4).equals(Buffer.from("d0cf11e0", "hex"))) {
		throw new Error("This document has a password. Open it in Word.");
	}
	return data;
}

/** Replaces a file only if it is still the one expected, and never in part. */
export async function saveOver(
	path: string,
	expected: string,
	next: Buffer,
): Promise<void> {
	if (fingerprintOf(await readFile(path)) !== expected) {
		throw new Error(CHANGED);
	}
	const temporary = join(dirname(path), `.${randomUUID()}.nimble.tmp`);
	try {
		// A copy first, so permissions and Finder tags come along.
		await copyFile(path, temporary);
		const file = await open(temporary, "r+");
		try {
			await file.truncate(0);
			await file.writeFile(next);
			await file.sync();
		} finally {
			await file.close();
		}
		if (fingerprintOf(await readFile(path)) !== expected) {
			throw new Error(CHANGED);
		}
		await rename(temporary, path);
	} catch (error) {
		if ((error as Error).message === CHANGED) throw error;
		throw new Error("Nimble could not save this file.", { cause: error });
	} finally {
		await rm(temporary, { force: true }).catch(() => {});
	}
}

/** Whether Word or LibreOffice says it has this file open. */
export function isOpenElsewhere(target: string): boolean {
	const name = basename(target);
	// Word drops up to two letters of the name for its owner file.
	return [
		...[0, 1, 2].map((letters) => `~$${name.slice(letters)}`),
		`.~lock.${name}#`,
	].some((owner) => existsSync(join(dirname(target), owner)));
}

async function whyReadOnly(
	ctx: SidecarContext,
	folder: string,
	target: string,
): Promise<OpenDocument["readOnly"]> {
	if (isFolderBusy(ctx, folder)) return "job-running";
	if (isOpenElsewhere(target)) return "open-elsewhere";
	try {
		await (await open(target, "r+")).close();
		return undefined;
	} catch {
		return "file-locked";
	}
}

function remember(file: OpenFile, data: Buffer): void {
	const { size, mtimeMs } = statSync(file.target);
	file.fingerprint = fingerprintOf(data);
	file.size = size;
	file.modifiedAt = mtimeMs;
}

function forgetVersions(file: OpenFile): void {
	file.past = [];
	file.future = [];
}

function trimVersions(file: OpenFile): void {
	const bytes = () =>
		[...file.past, ...file.future].reduce((sum, item) => sum + item.length, 0);
	while (
		file.past.length > 0 &&
		(file.past.length + file.future.length > MAX_VERSIONS ||
			bytes() > MAX_VERSION_BYTES)
	) {
		file.past.shift();
	}
}

async function openFile(
	ctx: SidecarContext,
	id: string,
	path: string,
): Promise<{ file: OpenFile; data: Buffer }> {
	const { path: target } = resolveOpenTarget(id, path);
	const data = readWordFile(target);
	const files = filesOf(ctx);
	const folder = getProject(id).folder;
	const readOnly = await whyReadOnly(ctx, folder, target);
	let file = files.get(target);
	if (!file) {
		file = {
			id,
			path,
			target,
			fingerprint: "",
			size: 0,
			modifiedAt: 0,
			readOnly,
			past: [],
			future: [],
		};
		files.set(target, file);
		watch(ctx);
	}
	file.readOnly = readOnly;
	if (file.fingerprint !== fingerprintOf(data)) {
		forgetVersions(file);
	}
	remember(file, data);
	return { file, data };
}

function describe(file: OpenFile, data: Buffer): OpenDocument {
	const document = readWord(data);
	const word = new WordPackage(data);
	const look = lookOf(data);
	return {
		path: file.path,
		name: basename(file.path),
		fingerprint: document.fingerprint,
		html: pageHtml(document, {
			appearance: appearanceOf(data),
			image: (part) => word.bytes(part),
		}),
		blocks: document.blocks,
		hidden: document.hidden,
		...(look ? { look } : {}),
		...(file.readOnly ? { readOnly: file.readOnly } : {}),
		canUndo: file.past.length > 0,
		canRedo: file.future.length > 0,
	};
}

/** Saves the next version, keeping the one it replaces for Undo. */
async function replaceWith(
	ctx: SidecarContext,
	args: { id: string; path: string; fingerprint: string },
	next: (file: OpenFile, data: Buffer) => Buffer,
	after: (file: OpenFile, data: Buffer) => void,
): Promise<OpenDocument> {
	const { path: target } = resolveOpenTarget(args.id, args.path);
	return await oneAtATime(target, async () => {
		const { file, data } = await openFile(ctx, args.id, args.path);
		if (file.fingerprint !== args.fingerprint) throw new Error(CHANGED);
		if (file.readOnly) throw new Error(READ_ONLY[file.readOnly]);
		const content = next(file, data);
		if (!content.equals(data)) {
			await saveOver(target, args.fingerprint, content);
			after(file, data);
			trimVersions(file);
			remember(file, content);
		}
		return describe(file, content);
	});
}

function watch(ctx: SidecarContext): void {
	const owner = getSidecarContextOwner(ctx);
	if (timers.has(owner)) return;
	let checking = false;
	const timer = setInterval(() => {
		if (checking) return;
		checking = true;
		void checkOpenDocuments(ctx).finally(() => {
			checking = false;
		});
	}, CHECK_EVERY_MS);
	timer.unref?.();
	timers.set(owner, timer);
}

/** Tells the page when an open file changed elsewhere, or may be edited again. */
export async function checkOpenDocuments(ctx: SidecarContext): Promise<void> {
	for (const file of filesOf(ctx).values()) {
		if (queues.has(file.target)) continue;
		let changed = false;
		try {
			const { size, mtimeMs } = statSync(file.target);
			if (size !== file.size || mtimeMs !== file.modifiedAt) {
				const data = readFileSync(file.target);
				if (fingerprintOf(data) !== file.fingerprint) {
					forgetVersions(file);
					changed = true;
				}
				remember(file, data);
			}
			const readOnly = await whyReadOnly(
				ctx,
				getProject(file.id).folder,
				file.target,
			);
			if (readOnly !== file.readOnly) changed = true;
			file.readOnly = readOnly;
		} catch {
			// Moved, removed, or on a disk that was unplugged: say so once.
			changed = file.size !== -1;
			file.size = -1;
		}
		if (changed) {
			broadcastEvent(ctx, "document_changed", { id: file.id, path: file.path });
		}
	}
}

export function closeDocument(ctx: SidecarContext, target: string): void {
	const files = filesOf(ctx);
	files.delete(target);
	if (files.size > 0) return;
	const owner = getSidecarContextOwner(ctx);
	clearInterval(timers.get(owner));
	timers.delete(owner);
}

const roleSchema = z.enum(ROLES as [string, ...string[]]);
const runSchema = z.object({
	text: z.string(),
	bold: z.boolean(),
	italic: z.boolean(),
	link: z.string().optional(),
	from: z.number().int().optional(),
});
const number = z.number().int();
const changesSchema = z
	.array(
		z.discriminatedUnion("do", [
			z.object({
				do: z.literal("text"),
				id: number,
				runs: z.array(runSchema),
			}),
			z.object({ do: z.literal("role"), id: number, role: roleSchema }),
			z.object({
				do: z.literal("insert"),
				after: number,
				role: roleSchema,
				runs: z.array(runSchema),
			}),
			z.object({ do: z.literal("delete"), id: number }),
		]),
	)
	.max(5_000);
const lookSchema = z.union([
	z.object({ fromPath: z.string().min(1) }),
	z.object({
		design: z.enum(Object.keys(DESIGNS) as [DesignId, ...DesignId[]]),
		accent: number,
	}),
]);
export type LookChoice = z.infer<typeof lookSchema>;

/** A chosen look, with another document of the project read when it names one. */
export function readLook(id: string, choice: unknown) {
	const look = lookSchema.parse(choice);
	return "fromPath" in look
		? { from: readWordFile(resolveOpenTarget(id, look.fromPath).path) }
		: look;
}

/** Puts a new file beside another one and notes that Nimble made it. */
export function writeBeside(
	id: string,
	beside: string,
	name: string,
	data: Buffer,
): { path: string } {
	const folder = resolveOpenTarget(id, ".").path;
	const directory = dirname(beside);
	const made = join(directory, writeNewFile(directory, name, data));
	const path = relative(folder, made).split(sep).join("/");
	recordMadeFiles(getProject(id).folder, [path]);
	return { path };
}

/** The page sends words, bold and italic. Colours and sizes come from the file. */
function keepingLooks(data: Buffer, changes: Change[]): Change[] {
	const { blocks } = readWord(data);
	return changes.map((change) => {
		if (change.do !== "text" && change.do !== "insert") return change;
		const source = change.do === "text" ? change.id : change.after;
		return {
			...change,
			runs: keepLooks(blocks[source - 1]?.runs ?? [], change.runs),
		};
	});
}

export const DOCUMENT_COMMANDS = new Set([
	"open_document",
	"change_document",
	"undo_document",
	"redo_document",
	"set_document_look",
	"save_document_pdf",
	"copy_as_word",
	"document_picture",
	"document_pages",
	"open_sheet",
	"close_document",
]);

export async function handleDocumentCommand(
	ctx: SidecarContext,
	command: string,
	args: Record<string, unknown>,
): Promise<unknown> {
	const id = String(args.id ?? "");
	const path = String(args.path ?? "");
	const { path: target } = resolveOpenTarget(id, path);
	const version = { id, path, fingerprint: String(args.fingerprint ?? "") };

	switch (command) {
		case "open_document":
			return await oneAtATime(target, async () => {
				const { file, data } = await openFile(ctx, id, path);
				return describe(file, data);
			});
		case "change_document": {
			const changes = changesSchema.parse(args.changes) as Change[];
			return await replaceWith(
				ctx,
				version,
				(_, data) => changeWord(data, keepingLooks(data, changes)),
				rememberForUndo,
			);
		}
		case "set_document_look": {
			const look = readLook(id, args.look);
			return await replaceWith(
				ctx,
				version,
				(_, data) => applyLook(data, look),
				rememberForUndo,
			);
		}
		case "undo_document":
			return await replaceWith(
				ctx,
				version,
				(file, data) => file.past.at(-1) ?? data,
				(file, data) => {
					file.past.pop();
					file.future.push(data);
				},
			);
		case "redo_document":
			return await replaceWith(
				ctx,
				version,
				(file, data) => file.future.at(-1) ?? data,
				(file, data) => {
					file.future.pop();
					file.past.push(data);
				},
			);
		case "save_document_pdf": {
			const data = readWordFile(target);
			const document = readWord(data);
			if (document.hidden.length > 0 && args.leaveOutHidden !== true) {
				throw new Error(
					`The PDF will not include ${joinNames(document.hidden, "or")}.`,
				);
			}
			const word = new WordPackage(data);
			const appearance = appearanceOf(data);
			const temporary = join(tmpdir(), `nimble-${randomUUID()}.pdf`);
			try {
				await savePdf(
					pageHtml(document, {
						appearance,
						image: (part) => word.bytes(part),
						links: true,
					}),
					temporary,
					appearance,
				);
				return announce(
					ctx,
					writeBeside(
						id,
						target,
						`${parse(target).name}.pdf`,
						await readFile(temporary),
					),
				);
			} finally {
				await rm(temporary, { force: true });
			}
		}
		case "copy_as_word": {
			if (!OLDER_DOCUMENT.test(target)) {
				throw new Error("Nimble cannot make a Word copy of this file.");
			}
			if (statSync(target).size > MAX_FILE_BYTES) {
				throw new Error("That file is larger than 24 MB.");
			}
			return announce(
				ctx,
				writeBeside(
					id,
					target,
					`${parse(target).name}.docx`,
					await toWordCopy(target),
				),
			);
		}
		case "document_picture": {
			const picture = await pagePicture(target);
			return picture
				? `data:image/png;base64,${readFileSync(picture).toString("base64")}`
				: null;
		}
		case "open_sheet":
			return viewSheets(await loadSheets(target));
		case "document_pages": {
			if (extname(target).toLowerCase() !== ".pdf") {
				throw new Error("Nimble can only show the pages of a PDF here.");
			}
			const from = z
				.number()
				.int()
				.min(0)
				.parse(args.from ?? 0);
			return {
				...(await pdfPages(target, from, 5)),
				...(from === 0 ? { readable: await hasWords(target) } : {}),
			};
		}
		default:
			closeDocument(ctx, target);
			return true;
	}
}

/** A scan is only pictures of words. */
async function hasWords(target: string): Promise<boolean> {
	try {
		await extractDocumentText(target);
		return true;
	} catch (error) {
		// Any other fault says nothing about the words.
		return !(error as Error).message.includes("no readable text");
	}
}

function rememberForUndo(file: OpenFile, data: Buffer): void {
	file.past.push(data);
	file.future = [];
}

function announce<T>(ctx: SidecarContext, result: T): T {
	broadcastEvent(ctx, "projects_changed", {});
	return result;
}
