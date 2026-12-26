import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { promisify } from "node:util";
import { MAX_PART_BYTES, type OfficeZip, openOfficeZip } from "./office-zip";

/** Roughly 50,000 tokens: a long contract or a few thousand spreadsheet rows. */
const MAX_DOCUMENT_CHARS = 200_000;
const CONVERTER_TIMEOUT_MS = 60_000;

type Extractor = (path: string) => Promise<string>;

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
	zip: OfficeZip,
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
	const zip = openOfficeZip(await readFile(path));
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
	const zip = openOfficeZip(await readFile(path));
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

export interface SheetCell {
	/** The stored value: dates as YYYY-MM-DD, everything else unformatted. */
	text: string;
	/** Set for numbers, not for dates or text. */
	number?: number;
	/** As the spreadsheet would show it. */
	shown: string;
	/** Without the leading "="; "as in C2" for a formula filled down. */
	formula?: string;
	/** A formula that came out as #DIV/0!, #REF! and the like. */
	error?: true;
}

export interface Workbook {
	sheets: {
		name: string;
		/** \`cells[0]\` is column A; gaps are empty cells. */
		rows: { row: number; cells: (SheetCell | undefined)[] }[];
	}[];
	/** True when the file was too long to read to the end. */
	truncated: boolean;
}

/** Excel's own formats, which a file names by number only. */
const BUILT_IN_FORMATS: Record<number, string> = {
	1: "0",
	2: "0.00",
	3: "#,##0",
	4: "#,##0.00",
	9: "0%",
	10: "0.00%",
};

/** Enough of the number format to look familiar: symbol, commas, decimals, %. */
function shownNumber(value: number, format: string | undefined): string {
	const section = format?.split(";")[0] ?? "";
	if (!/[0#]/.test(section)) return String(Number(value.toPrecision(15)));
	const percent = section.includes("%");
	const decimals = /\.(0+)/.exec(section)?.[1]?.length ?? 0;
	const symbol =
		/\[\$([^-\]]+)/.exec(section)?.[1] ?? /[£$€]/.exec(section)?.[0] ?? "";
	const digits = Math.abs(percent ? value * 100 : value).toLocaleString(
		"en-GB",
		{
			minimumFractionDigits: decimals,
			maximumFractionDigits: decimals,
			useGrouping: section.includes(","),
		},
	);
	return `${value < 0 ? "-" : ""}${symbol}${digits}${percent ? "%" : ""}`;
}

/** Reads an Excel file cell by cell. \`maxChars\` bounds how much text is kept. */
export async function readWorkbook(
	path: string,
	maxChars = 5_000_000,
): Promise<Workbook> {
	const zip = openOfficeZip(await readFile(path));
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
	const cellStyles = [...cellFormats.matchAll(/<(?:\w+:)?xf\s([^>]*)>/g)].map(
		([, attributes = ""]) => {
			const id = Number(attribute(attributes, "numFmtId") ?? 0);
			return {
				date: isDateFormat(id, formats.get(id)),
				format: formats.get(id) ?? BUILT_IN_FORMATS[id],
			};
		},
	);
	const epoch1904 = /date1904="(?:1|true)"/.test(zip.read("xl/workbook.xml"));

	const readCell = (attributes: string, body: string): SheetCell => {
		const type = attribute(attributes, "t");
		if (type === "inlineStr") {
			const text = textRuns(body);
			return { text, shown: text };
		}
		const raw = decodeXml(
			/<(?:\w+:)?v(?:\s[^>]*)?>([^<]*)</.exec(body)?.[1] ?? "",
		);
		const style = cellStyles[Number(attribute(attributes, "s") ?? 0)];
		if (type === "s") {
			const text = strings[Number(raw)] ?? "";
			return { text, shown: text };
		}
		if (type === "b") {
			const text = raw === "1" ? "TRUE" : "FALSE";
			return { text, shown: text };
		}
		if (type === "e") return { text: raw, shown: raw, error: true };
		if (raw === "" || (type !== undefined && type !== "n")) {
			return { text: raw, shown: raw };
		}
		if (style?.date) {
			const text = dateFromSerial(Number(raw), epoch1904);
			return { text, shown: text };
		}
		const number = Number(raw);
		return { text: raw, number, shown: shownNumber(number, style?.format) };
	};

	const workbook: Workbook = { sheets: [], truncated: false };
	let length = 0;
	for (const sheet of orderedParts(zip, "xl", "workbook.xml", "sheet")) {
		const rows = new Map<number, (SheetCell | undefined)[]>();
		/** Where each filled-down formula was first written. */
		const shared = new Map<string, string>();
		for (const [, attributes = "", body = ""] of zip
			.read(sheet.path)
			.matchAll(
				/<(?:\w+:)?c(?=[\s>])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g,
			)) {
			const reference = attribute(attributes, "r") ?? "";
			const [, column = "", row = ""] = /^([A-Z]+)(\d+)$/.exec(reference) ?? [];
			const cell = readCell(attributes, body);
			const [, formulaAttributes, formulaText] =
				/<(?:\w+:)?f\b([^>]*?)(?:\/>|>([^<]*)<\/(?:\w+:)?f>)/.exec(body) ?? [];
			if (formulaAttributes !== undefined) {
				const group = attribute(formulaAttributes, "si") ?? "";
				if (formulaText) {
					cell.formula = decodeXml(formulaText);
					if (group) shared.set(group, reference);
				} else {
					cell.formula = `as in ${shared.get(group) ?? "the cell above"}`;
				}
			}
			if ((!cell.text && cell.formula === undefined) || !row) continue;
			let index = 0;
			for (const letter of column) {
				index = index * 26 + letter.charCodeAt(0) - 64;
			}
			const cells = rows.get(Number(row)) ?? [];
			cells[index - 1] = cell;
			rows.set(Number(row), cells);
			length += cell.text.length;
			if (length > maxChars) break;
		}
		workbook.sheets.push({
			name: attribute(sheet.attributes, "name") ?? "",
			rows: [...rows].map(([row, cells]) => ({ row, cells })),
		});
		if (length > maxChars) {
			workbook.truncated = true;
			break;
		}
	}
	return workbook;
}

const readSpreadsheet: Extractor = async (path) => {
	const { sheets } = await readWorkbook(path, MAX_DOCUMENT_CHARS);
	return sheets
		.map(({ name, rows }) => {
			const lines = rows.flatMap(({ row, cells }) => {
				const texts = Array.from(cells, (cell) =>
					(cell?.text ?? "").replace(/\s*[\t\r\n]+\s*/g, " "),
				);
				while (texts.length > 0 && !texts.at(-1)) texts.pop();
				return texts.length > 0 ? [[row, ...texts].join("\t")] : [];
			});
			return `[Sheet: ${name}] (row number, then columns from A)\n${lines.join("\n")}`;
		})
		.join("\n\n");
};

/** Runs a tool that ships with macOS; paths go in as arguments, never as script. */
export async function runMacConverter(
	file: string,
	args: string[],
	timeout = CONVERTER_TIMEOUT_MS,
): Promise<string> {
	if (process.platform !== "darwin") {
		throw new Error(
			"Reading this type of document is only supported on macOS.",
		);
	}
	const { stdout } = await promisify(execFile)(file, args, {
		maxBuffer: MAX_PART_BYTES,
		timeout,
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
