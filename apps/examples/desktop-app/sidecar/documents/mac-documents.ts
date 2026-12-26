import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { runMacConverter } from "@cline/core";
import { resolveClineDataDir } from "@cline/shared/storage";
import type { Appearance } from "./designs";
import { createWord, type NewBlock, plainRuns } from "./word-document";

const PDF_TIMEOUT_MS = 30_000;
const CACHE_BYTES = 50 * 1024 * 1024;

function withTemporaryFolder<T>(work: (dir: string) => Promise<T>): Promise<T> {
	const dir = mkdtempSync(join(tmpdir(), "nimble-document-"));
	return work(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

function script(source: string, args: string[], timeout?: number) {
	return runMacConverter(
		"/usr/bin/osascript",
		["-l", "JavaScript", "-e", source, ...args],
		timeout,
	);
}

/** Lays the page out in a window that is never shown and prints it to a file. */
const PRINT_SCRIPT = `
ObjC.import("Cocoa");
ObjC.import("WebKit");
ObjC.import("PDFKit");
function run([source, target, width, height, margin]) {
	const wait = (seconds) => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(seconds));
	$.NSApplication.sharedApplication.setActivationPolicy(2);
	const frame = $.NSMakeRect(0, 0, Number(width), Number(height));
	const settings = $.WKWebViewConfiguration.alloc.init;
	settings.defaultWebpagePreferences.allowsContentJavaScript = false;
	const view = $.WKWebView.alloc.initWithFrameConfiguration(frame, settings);
	const window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame, 0, 2, false);
	window.contentView = view;
	const html = $.NSString.stringWithContentsOfFileEncodingError(source, $.NSUTF8StringEncoding, null);
	view.loadHTMLStringBaseURL(html, $());
	do wait(0.05); while (view.loading);
	const info = $.NSPrintInfo.alloc.init;
	info.paperSize = $.NSMakeSize(Number(width), Number(height));
	for (const side of ["topMargin", "bottomMargin", "leftMargin", "rightMargin"]) info[side] = Number(margin);
	info.horizontallyCentered = false;
	info.verticallyCentered = false;
	info.jobDisposition = $.NSPrintSaveJob;
	info.dictionary.setObjectForKey($.NSURL.fileURLWithPath(target), $.NSPrintJobSavingURL);
	const job = view.printOperationWithPrintInfo(info);
	job.showsPrintPanel = false;
	job.showsProgressPanel = false;
	job.view.frame = frame;
	job.runOperationModalForWindowDelegateDidRunSelectorContextInfo(window, $(), null, null);
	for (;;) {
		wait(0.05);
		const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(target));
		if (!pdf.isNil() && pdf.pageCount > 0) return "done";
	}
}`;

export async function savePdf(
	html: string,
	target: string,
	{ page, margin }: Pick<Appearance, "page" | "margin">,
): Promise<void> {
	const partial = join(dirname(target), `.${randomUUID()}.partial.pdf`);
	try {
		await withTemporaryFolder(async (dir) => {
			const source = join(dir, "page.html");
			writeFileSync(
				source,
				`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{margin:0}</style>${html}`,
			);
			await script(
				PRINT_SCRIPT,
				[
					source,
					partial,
					String(page.width),
					String(page.height),
					String(margin),
				],
				PDF_TIMEOUT_MS,
			);
		});
		renameSync(partial, target);
	} catch (error) {
		if (process.platform !== "darwin") throw error;
		throw new Error("Nimble could not make the PDF. Try again.");
	} finally {
		rmSync(partial, { force: true });
	}
}

/** Removes the pictures used longest ago until the rest fit. */
export function trimCache(folder: string, limit = CACHE_BYTES): void {
	const files = readdirSync(folder)
		.map((name) => {
			const path = join(folder, name);
			const { size, mtimeMs } = statSync(path);
			return { path, size, mtimeMs };
		})
		.sort((a, b) => b.mtimeMs - a.mtimeMs);
	let total = 0;
	for (const { path, size } of files) {
		total += size;
		if (total > limit) rmSync(path, { force: true });
	}
}

/** A picture of the first page, kept until the file changes. */
export async function pagePicture(path: string): Promise<string | undefined> {
	if (process.platform !== "darwin" || !existsSync(path)) return undefined;
	const { size, mtimeMs } = statSync(path);
	const folder = join(resolveClineDataDir(), "cache", "page-pictures");
	const key = createHash("sha256")
		.update(JSON.stringify([path, size, mtimeMs]))
		.digest("hex");
	const target = join(folder, `${key}.png`);
	if (existsSync(target)) {
		const now = new Date();
		utimesSync(target, now, now);
		return target;
	}
	try {
		await withTemporaryFolder(async (dir) => {
			await runMacConverter(
				"/usr/bin/qlmanage",
				["-t", "-s", "480", "-o", dir, path],
				PDF_TIMEOUT_MS,
			);
			const picture = readFileSync(join(dir, `${basename(path)}.png`));
			mkdirSync(folder, { recursive: true });
			const partial = join(folder, `${randomUUID()}.partial`);
			writeFileSync(partial, picture);
			renameSync(partial, target);
		});
		trimCache(folder);
		return target;
	} catch {
		// The card shows a symbol instead.
		return undefined;
	}
}

const PAGES_SCRIPT = `
ObjC.import("Cocoa");
ObjC.import("PDFKit");
function run([path, folder, from, count]) {
	const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(path));
	if (pdf.isNil()) return "damaged";
	if (pdf.isLocked) return "locked";
	const total = Number(pdf.pageCount);
	const end = Math.min(total, Number(from) + Number(count));
	for (let index = Number(from); index < end; index++) {
		const picture = pdf.pageAtIndex(index).thumbnailOfSizeForBox($.NSMakeSize(1100, 1500), 1);
		const bitmap = $.NSBitmapImageRep.imageRepWithData(picture.TIFFRepresentation);
		const jpeg = bitmap.representationUsingTypeProperties(3, $.NSDictionary.dictionaryWithObjectForKey(0.85, $.NSImageCompressionFactor));
		jpeg.writeToFileAtomically(folder + "/" + index + ".jpg", true);
	}
	return "total:" + total;
}`;

export async function pdfPages(
	path: string,
	from: number,
	count: number,
): Promise<{ total: number; images: string[] }> {
	return withTemporaryFolder(async (dir) => {
		const result = (
			await script(PAGES_SCRIPT, [path, dir, String(from), String(count)])
		).trim();
		if (result === "damaged") throw new Error("This PDF could not be opened.");
		if (result === "locked") {
			throw new Error("This PDF has a password. Open it in your usual app.");
		}
		const total = Number(result.slice("total:".length));
		const images: string[] = [];
		for (let index = from; index < Math.min(total, from + count); index += 1) {
			const picture = readFileSync(join(dir, `${index}.jpg`));
			images.push(`data:image/jpeg;base64,${picture.toString("base64")}`);
		}
		return { total, images };
	});
}

const LINE_ROLES = [
	[/^###+\s+/, "subheading"],
	[/^##\s+/, "heading"],
	[/^#\s+/, "title"],
	[/^[-*+]\s+/, "bullets"],
	[/^\d+[.)]\s+/, "numbers"],
	[/^>\s?/, "quote"],
] as const;

function markdownBlocks(text: string): NewBlock[] {
	const blocks: NewBlock[] = [];
	let words: string[] = [];
	const finish = () => {
		if (words.length) {
			blocks.push({ role: "text", runs: plainRuns(words.join(" ")) });
		}
		words = [];
	};
	let joining = false;
	for (const line of text.split(/\r?\n/).map((item) => item.trim())) {
		if (/^\|.*\|$/.test(line)) {
			finish();
			const cells = line
				.slice(1, -1)
				.split("|")
				.map((cell) => cell.trim());
			const last = blocks.at(-1);
			if (joining && last && "rows" in last) {
				if (!cells.every((cell) => /^:?-+:?$/.test(cell)))
					last.rows.push(cells);
			} else blocks.push({ rows: [cells] });
			joining = true;
			continue;
		}
		joining = false;
		const found = LINE_ROLES.find(([pattern]) => pattern.test(line));
		if (found) {
			finish();
			blocks.push({
				role: found[1],
				runs: plainRuns(line.replace(found[0], "")),
			});
		} else if (line) words.push(line);
		else finish();
	}
	finish();
	return blocks;
}

/** A text file may be UTF-8, UTF-16 or an older Windows encoding. */
function readWords(path: string): string {
	const data = readFileSync(path);
	const mark = data.toString("hex", 0, 2);
	if (mark === "fffe") return new TextDecoder("utf-16le").decode(data);
	if (mark === "feff") {
		return new TextDecoder("utf-16le").decode(Buffer.from(data).swap16());
	}
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(data);
	} catch {
		return new TextDecoder("windows-1252").decode(data);
	}
}

/** The words of an older or simpler file, as a Word document. */
export async function toWordCopy(path: string): Promise<Buffer> {
	const kind = extname(path).toLowerCase();
	if (kind === ".md") {
		return createWord(markdownBlocks(readWords(path)));
	}
	if (kind === ".txt") {
		return createWord(
			readWords(path)
				.split(/\r?\n/)
				.filter((line) => line.trim())
				.map((text) => ({
					role: "text",
					runs: [{ text, bold: false, italic: false }],
				})),
		);
	}
	return withTemporaryFolder(async (dir) => {
		const output = join(dir, "copy.docx");
		await runMacConverter("/usr/bin/textutil", [
			"-convert",
			"docx",
			"-output",
			output,
			path,
		]);
		return readFileSync(output);
	});
}
