import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { promisify } from "node:util";
import { inflateRawSync } from "node:zlib";

/** Caps one unpacked part, so a crafted archive cannot exhaust memory. */
const MAX_PART_BYTES = 100 * 1024 * 1024;
/** Roughly 50,000 tokens: a long contract or a few thousand spreadsheet rows. */
const MAX_DOCUMENT_CHARS = 200_000;
const CONVERTER_TIMEOUT_MS = 60_000;

type Zip = { names: string[]; read(name: string): string };
type Extractor = (path: string) => Promise<string>;

/** Office files are ZIP archives of XML parts. ZIP64 is not supported. */
function openZip(data: Buffer): Zip {
	const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	if (end < 0) {
		throw new Error(
			"This document could not be opened. It may be damaged or password protected.",
		);
	}
	const entries = new Map<string, () => Buffer>();
	let offset = data.readUInt32LE(end + 16);
	for (let left = data.readUInt16LE(end + 10); left > 0; left -= 1) {
		const method = data.readUInt16LE(offset + 10);
		const size = data.readUInt32LE(offset + 20);
		const nameLength = data.readUInt16LE(offset + 28);
		const local = data.readUInt32LE(offset + 42);
		const name = data.toString("utf8", offset + 46, offset + 46 + nameLength);
		entries.set(name, () => {
			const start =
				local +
				30 +
				data.readUInt16LE(local + 26) +
				data.readUInt16LE(local + 28);
			const packed = data.subarray(start, start + size);
			return method === 0
				? packed
				: inflateRawSync(packed, { maxOutputLength: MAX_PART_BYTES });
		});
		offset +=
			46 +
			nameLength +
			data.readUInt16LE(offset + 30) +
			data.readUInt16LE(offset + 32);
	}
	return {
		names: [...entries.keys()],
		read: (name) => entries.get(name)?.().toString("utf8") ?? "",
	};
}

const XML_ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

function decodeXml(value: string): string {
	return value.replace(/&(#x?[\da-f]+|\w+);/gi, (match, entity: string) => {
		if (!entity.startsWith("#")) return XML_ENTITIES[entity] ?? match;
		const code = /^#x/i.test(entity)
			? Number.parseInt(entity.slice(2), 16)
			: Number(entity.slice(1));
		return code <= 0x10ffff ? String.fromCodePoint(code) : match;
	});
}

function attribute(attributes: string, name: string): string | undefined {
	const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
	return match ? decodeXml(match[1] ?? "") : undefined;
}

/** Text runs, tabs, line breaks, paragraphs and table cells, in order. */
function flowText(xml: string): string {
	let text = "";
	for (const [token, run] of xml
		.replace(/<mc:Fallback[\s\S]*?<\/mc:Fallback>/g, "")
		.matchAll(
			/<[wa]:t(?:\s[^>]*)?>([^<]*)<\/[wa]:t>|<w:tab\/>|<[wa]:br\b[^>]*\/>|<\/[wa]:(?:p|tc|tr)>/g,
		)) {
		if (run !== undefined) text += decodeXml(run);
		else if (token === "<w:tab/>") text += "\t";
		else if (token.endsWith(":tc>")) text = `${text.replace(/\n$/, "")} | `;
		else text += "\n";
	}
	return text.trim();
}

/** Parts listed by the main part, in the order the reader sees them. */
function orderedParts(
	zip: Zip,
	folder: string,
	main: string,
	element: string,
): { path: string; attributes: string }[] {
	const targets = new Map<string, string>();
	for (const [, attributes = ""] of zip
		.read(`${folder}/_rels/${main}.rels`)
		.matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)) {
		const target = attribute(attributes, "Target") ?? "";
		targets.set(
			attribute(attributes, "Id") ?? "",
			target.startsWith("/") ? target.slice(1) : `${folder}/${target}`,
		);
	}
	return [
		...zip
			.read(`${folder}/${main}`)
			.matchAll(new RegExp(`<(?:\\w+:)?${element}\\s([^>]*)>`, "g")),
	].flatMap(([, attributes = ""]) => {
		const path = targets.get(attribute(attributes, "\\w+:id") ?? "");
		return path ? [{ path, attributes }] : [];
	});
}

const readWord: Extractor = async (path) => {
	const zip = openZip(await readFile(path));
	const extras = zip.names
		.filter((name) =>
			/^word\/(?:header|footer|footnotes|endnotes|comments)\d*\.xml$/.test(
				name,
			),
		)
		.map((name) => ({
			label: name.slice(5).replace(/\d*\.xml$/, ""),
			text: flowText(zip.read(name)),
		}))
		.filter(({ text }) => text)
		.map(({ label, text }) => `[${label}]\n${text}`);
	return [flowText(zip.read("word/document.xml")), ...extras].join("\n\n");
};

const readSlides: Extractor = async (path) => {
	const zip = openZip(await readFile(path));
	return orderedParts(zip, "ppt", "presentation.xml", "sldId")
		.map(
			(slide, index) =>
				`[Slide ${index + 1}]\n${flowText(zip.read(slide.path))}`,
		)
		.join("\n\n");
};

function isDateFormat(id: number, code: string | undefined): boolean {
	if (code === undefined) {
		return (
			(id >= 14 && id <= 22) ||
			(id >= 27 && id <= 36) ||
			id === 45 ||
			id === 47 ||
			(id >= 50 && id <= 58)
		);
	}
	// "[h]:mm" is a duration, not a point in time.
	if (/\[[hms]+\]/i.test(code)) return false;
	return /[dmyhs]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""));
}

/** Excel stores dates as day counts; without this they read as plain numbers. */
function dateFromSerial(serial: number, epoch1904: boolean): string {
	const milliseconds = Math.round(
		(serial + (epoch1904 ? 1462 : 0) - 25569) * 86_400_000,
	);
	if (Math.abs(milliseconds) > 8.64e15) return String(serial);
	const iso = new Date(milliseconds).toISOString();
	if (serial < 1) return iso.slice(11, 19);
	return serial % 1 === 0
		? iso.slice(0, 10)
		: iso.slice(0, 19).replace("T", " ");
}

const readSpreadsheet: Extractor = async (path) => {
	const zip = openZip(await readFile(path));
	const textRuns = (xml: string) =>
		[
			...xml
				.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "")
				.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?t>/g),
		]
			.map(([, text = ""]) => decodeXml(text))
			.join("");
	const strings = [
		...zip
			.read("xl/sharedStrings.xml")
			.matchAll(/<(?:\w+:)?si(?:\s*\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g),
	].map(([, item = ""]) => textRuns(item));

	const styles = zip.read("xl/styles.xml");
	const formats = new Map(
		[...styles.matchAll(/<(?:\w+:)?numFmt\s([^>]*)>/g)].map(
			([, attributes = ""]) => [
				Number(attribute(attributes, "numFmtId")),
				attribute(attributes, "formatCode") ?? "",
			],
		),
	);
	const cellFormats =
		/<(?:\w+:)?cellXfs\b[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(styles)?.[0] ?? "";
	const dateStyles = [...cellFormats.matchAll(/<(?:\w+:)?xf\s([^>]*)>/g)].map(
		([, attributes = ""]) => {
			const id = Number(attribute(attributes, "numFmtId") ?? 0);
			return isDateFormat(id, formats.get(id));
		},
	);
	const epoch1904 = /date1904="(?:1|true)"/.test(zip.read("xl/workbook.xml"));

	const cellText = (attributes: string, body: string): string => {
		const type = attribute(attributes, "t");
		if (type === "inlineStr") return textRuns(body);
		const raw = decodeXml(
			/<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)</.exec(body)?.[1] ?? "",
		);
		if (type === "s") return strings[Number(raw)] ?? "";
		if (type === "b") return raw === "1" ? "TRUE" : "FALSE";
		const isNumber = raw !== "" && (type === undefined || type === "n");
		return isNumber && dateStyles[Number(attribute(attributes, "s") ?? 0)]
			? dateFromSerial(Number(raw), epoch1904)
			: raw;
	};

	const sheets: string[] = [];
	let length = 0;
	for (const sheet of orderedParts(zip, "xl", "workbook.xml", "sheet")) {
		const rows = new Map<string, string[]>();
		for (const [, attributes = "", body = ""] of zip
			.read(sheet.path)
			.matchAll(
				/<(?:\w+:)?c(?=[\s>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g,
			)) {
			const text = cellText(attributes, body).replace(/\s*[\t\r\n]+\s*/g, " ");
			const [, column = "", row = ""] =
				/^([A-Z]+)(\d+)$/.exec(attribute(attributes, "r") ?? "") ?? [];
			if (!text || !row) continue;
			let index = 0;
			for (const letter of column) {
				index = index * 26 + letter.charCodeAt(0) - 64;
			}
			const cells = rows.get(row) ?? [];
			cells[index - 1] = text;
			rows.set(row, cells);
			length += text.length;
			if (length > MAX_DOCUMENT_CHARS) break;
		}
		const lines = [...rows].map(([row, cells]) =>
			[row, ...Array.from(cells, (cell) => cell ?? "")].join("\t"),
		);
		sheets.push(
			`[Sheet: ${attribute(sheet.attributes, "name") ?? ""}] (row number, then columns from A)\n${lines.join("\n")}`,
		);
		if (length > MAX_DOCUMENT_CHARS) break;
	}
	return sheets.join("\n\n");
};

async function runMacConverter(file: string, args: string[]): Promise<string> {
	if (process.platform !== "darwin") {
		throw new Error(
			"Reading this type of document is only supported on macOS.",
		);
	}
	const { stdout } = await promisify(execFile)(file, args, {
		maxBuffer: MAX_PART_BYTES,
		timeout: CONVERTER_TIMEOUT_MS,
	});
	return stdout;
}

const PDF_SCRIPT = `
ObjC.import("PDFKit");
function run(argv) {
	const pdf = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
	if (pdf.isNil()) return "damaged";
	if (pdf.isLocked) return "locked";
	const pages = [];
	for (let i = 0; i < pdf.pageCount; i++) {
		const text = ObjC.unwrap(pdf.pageAtIndex(i).string) || "";
		if (text.trim()) pages.push("[Page " + (i + 1) + "]\\n" + text.trim());
	}
	return "text:" + pages.join("\\n\\n");
}`;

const readPdf: Extractor = async (path) => {
	const output = (
		await runMacConverter("/usr/bin/osascript", [
			"-l",
			"JavaScript",
			"-e",
			PDF_SCRIPT,
			path,
		])
	).trim();
	if (output === "damaged") throw new Error("This PDF could not be opened.");
	if (output === "locked") throw new Error("This PDF is password protected.");
	return output.slice("text:".length);
};

const readWithTextutil: Extractor = (path) =>
	runMacConverter("/usr/bin/textutil", ["-convert", "txt", "-stdout", path]);

const EXTRACTORS: Record<string, Extractor> = {
	".docx": readWord,
	".docm": readWord,
	".dotx": readWord,
	".xlsx": readSpreadsheet,
	".xlsm": readSpreadsheet,
	".xltx": readSpreadsheet,
	".pptx": readSlides,
	".pptm": readSlides,
	".pdf": readPdf,
	".doc": readWithTextutil,
	".rtf": readWithTextutil,
	".odt": readWithTextutil,
};

/**
 * The readable text of an office document or PDF, or undefined when the file
 * is not one and should be read as plain text.
 */
export async function extractDocumentText(
	path: string,
): Promise<string | undefined> {
	const extract = EXTRACTORS[extname(path).toLowerCase()];
	if (!extract) return undefined;
	const text = (await extract(path)).trim();
	if (!text) {
		throw new Error(
			"This document has no readable text. It may be a scan or contain only pictures.",
		);
	}
	return text.length > MAX_DOCUMENT_CHARS
		? `${text.slice(0, MAX_DOCUMENT_CHARS)}\n\n[Only the first ${MAX_DOCUMENT_CHARS.toLocaleString("en-GB")} characters of this document are shown.]`
		: text;
}
