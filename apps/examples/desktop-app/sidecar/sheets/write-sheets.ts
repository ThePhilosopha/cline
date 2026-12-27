/**
 * Making a new Excel file, from rows or from a copy of another. Parts Nimble
 * does not need to touch keep their bytes; anything it cannot change safely is
 * refused before a byte is written.
 */

import { readFile, stat } from "node:fs/promises";
import { basename, extname, posix } from "node:path";
import {
	openOfficeZip,
	readWorkbook,
	rewriteOfficeZip,
	type SheetCell,
	type Workbook,
} from "@cline/core";
import {
	attr,
	decodeXml,
	element,
	elements,
	encodeXml,
	parseXml,
	textOf,
	writeXml,
	type XmlNode,
} from "../documents/xml";
import {
	affected,
	type CalcCell,
	type CalcSheet,
	calculate,
	cellKey,
	columnNumber,
	holds,
	type Range,
	reads,
	shiftFormula,
	tokens,
} from "./calculate";
import { columnLetter } from "./shared";
import {
	isTotalRow,
	loadSheets,
	MAX_FILE_BYTES,
	parseNumber,
	pickSheet,
	ranges,
	table,
} from "./sheets";

const MAX_ROW = 1_048_576;
const MAX_COLUMN = 16_384;
const MAX_TEXT = 32_767;
const MAX_CELLS = 500_000;
const MAX_SHEET_CHARS = 40_000_000;
const MAX_LINES = 30;

const UNSAFE =
	"This file is laid out in a way Nimble cannot change safely. Ask the person to change it in Excel.";
const TOO_LARGE = "This file is too large for Nimble to change safely.";

const refuse = (message: string): never => {
	throw new Error(message);
};

export type Given = string | number | boolean | null;

export interface SheetChange {
	do: "cell" | "total_row" | "column";
	cell?: string;
	value?: Given;
	formula?: string;
	columns?: string[];
	label?: string;
	heading?: string;
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

type Content =
	| { formula: string }
	| { number: number; format?: string }
	| { date: string }
	| { text: string }
	| { flag: boolean }
	| null;

/** What a piece of text is. Anything that could be a code stays text. */
function typed(text: string, number = parseNumber(text)): Content {
	if (text === "") return null;
	const value = text.trim();
	const date = /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
	if (date && Number(date[1]) > 1900) {
		const day = new Date(`${value}T00:00:00Z`);
		if (!Number.isNaN(day.getTime()) && day.toISOString().startsWith(value))
			return { date: value };
	}
	if (
		number === undefined ||
		!/^\(?-?\s*[£$€]?\s*\.?\d[\d,.]*\s*€?%?\)?$/.test(value) ||
		// Codes and phone numbers, and more digits than Excel can hold.
		/^\D*0\d/.test(value) ||
		value.replace(/\D/g, "").length > 15
	) {
		return { text };
	}
	const symbol = /[£$€]/.exec(value)?.[0];
	const percent = value.includes("%");
	const places = percent
		? (/[.,](\d+)\s*%/.exec(value)?.[1]?.length ?? 0)
		: /[.,]\d{1,2}\)?(\s*€)?$/.test(value)
			? 2
			: 0;
	const decimals = places ? `.${"0".repeat(places)}` : "";
	const format = percent
		? `0${decimals}%`
		: symbol
			? `"${symbol}"#,##0${decimals}`
			: /\d,\d{3}/.test(value)
				? `#,##0${decimals}`
				: undefined;
	return { number, format };
}

// ---------------------------------------------------------------------------
// Formulas
// ---------------------------------------------------------------------------

/** Ones that fetch or run something. */
const BANNED = /^(WEBSERVICE|FILTERXML|IMAGE|RTD|CALL|REGISTER\.ID|EXEC)$/i;
/** Newer functions, which the file has to name in full. */
const NEWER =
	/^(XLOOKUP|XMATCH|FILTER|UNIQUE|SORT|SORTBY|SEQUENCE|LET|IFS|SWITCH|MAXIFS|MINIFS|CONCAT|TEXTJOIN|DAYS|IFNA)$/i;

/** A formula from the assistant, without "=", as the file should hold it. */
function checkFormula(
	given: string,
	sheets: string[],
	names: Set<string>,
): string {
	const formula = given.replace(/^\s*=/, "").trim();
	const bad = (why: string) =>
		refuse(`The formula =${formula.slice(0, 100)} ${why}`);
	if (!formula || formula.length > 8000) bad("cannot be used.");
	const all = tokens(formula);
	let open = 0;
	const written = all.map((token, index) => {
		if (token.kind === "mark") {
			if ("|[]!\"'".includes(token.raw))
				bad("is not complete, or reaches outside this file.");
			if (token.raw === "(") open++;
			if (token.raw === ")" && --open < 0) bad("has a stray bracket.");
		}
		if (token.kind === "ref" && token.sheet) {
			const name = token.sheet
				.slice(0, -1)
				.replace(/^'([\s\S]*)'$/, "$1")
				.replaceAll("''", "'")
				.toLowerCase();
			if (!sheets.some((s) => s.toLowerCase() === name))
				bad("names a sheet that is not in this file.");
		}
		if (token.kind === "name") {
			if (all[index + 1]?.raw === "(") {
				if (BANNED.test(token.raw)) bad("reaches outside this file.");
				if (NEWER.test(token.raw)) return `_xlfn.${token.raw}`;
			} else if (
				!/^(TRUE|FALSE)$/i.test(token.raw) &&
				!names.has(token.raw.toLowerCase())
			) {
				bad(
					`uses "${token.raw}", which Excel would not understand. Use cell letters, such as B{row}.`,
				);
			}
		}
		return (token.sheet ?? "") + token.raw;
	});
	if (open !== 0 || /[-+*/^&=<>,(]\s*$/.test(formula)) bad("is not complete.");
	return written.join("");
}

// ---------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------

const local = (name: string) => name.slice(name.indexOf(":") + 1);
const rootOf = (doc: XmlNode) => elements(doc).at(-1) ?? refuse(UNSAFE);
const kid = (node: XmlNode | undefined, name: string) =>
	elements(node).find((item) => local(item.name) === name);
const kids = (node: XmlNode | undefined, name: string) =>
	elements(node).filter((item) => local(item.name) === name);
const prefixOf = (node: XmlNode) =>
	node.name.slice(0, node.name.indexOf(":") + 1);

function setAttr(node: XmlNode, name: string, value?: string | number) {
	const bare = node.open.replace(
		new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*')`),
		"",
	);
	node.open =
		value === undefined
			? bare
			: bare.replace(
					/\s*(\/?)>$/,
					(_, end) => ` ${name}="${encodeXml(String(value))}"${end}>`,
				);
}

function setChildren(node: XmlNode, children: (XmlNode | string)[]) {
	node.children = children;
	node.selfClosing = children.length === 0;
	node.open = node.open.replace(/\s*\/?>$/, node.selfClosing ? "/>" : ">");
}

/** Puts a child after the last of those that must come before it. */
function place(parent: XmlNode, item: XmlNode, after: string[]) {
	let at = 0;
	for (const [index, each] of parent.children.entries())
		if (typeof each !== "string" && after.includes(local(each.name)))
			at = index + 1;
	const children = [...parent.children];
	children.splice(at, 0, item);
	setChildren(parent, children);
}

/** Adds to the end, without copying what is there. */
function append(parent: XmlNode, item: XmlNode) {
	const tail = parent.children.at(-1);
	if (parent.selfClosing) setChildren(parent, [item]);
	else if (typeof tail === "object" && local(tail.name) === "extLst")
		parent.children.splice(-1, 0, item);
	else parent.children.push(item);
}

/** "B2:C4", "B2" or "B:C" on the sheet it belongs to. */
function areaOf(ref: string): Range {
	const [found] = reads(ref.includes(":") ? ref : `${ref}:${ref}`, [], 0) ?? [];
	return found ?? refuse(UNSAFE);
}

const refOf = (row: number, column: number) => `${columnLetter(column)}${row}`;

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const BUILT_IN: Record<number, string> = {
	0: "General",
	1: "0",
	2: "0.00",
	3: "#,##0",
	4: "#,##0.00",
	9: "0%",
	10: "0.00%",
};

function kindOf(format: string) {
	if (/%/.test(format)) return "percent";
	if (/[£$€]/.test(format.replace(/\[\$-[^\]]*\]/g, ""))) return "money";
	const bare = format.replace(/"[^"]*"|\\.|\[[^\]]*\]|General/g, "");
	return /[dmy]/i.test(bare) ? "date" : "number";
}

function stylesOf(xml: string) {
	if (!xml) return undefined;
	const doc = parseXml(xml);
	const root = rootOf(doc);
	const p = prefixOf(root);
	const list = kid(root, "cellXfs") ?? refuse(UNSAFE);
	let formats = kid(root, "numFmts");
	const made = new Map<string, number>();
	const styles = {
		changed: false,
		write: () => writeXml(doc),
		formatOf(style: number): string {
			const id = Number(attr(kids(list, "xf")[style], "numFmtId") ?? 0);
			const own = kids(formats, "numFmt").find(
				(f) => Number(attr(f, "numFmtId")) === id,
			);
			if (own) return attr(own, "formatCode") ?? "General";
			return BUILT_IN[id] ?? (id >= 14 && id <= 22 ? "dd/mm/yyyy" : "other");
		},
		/** The same look, with this number format. */
		with(style: number, format: string): number {
			const known = made.get(`${style} ${format}`);
			if (known !== undefined) return known;
			let id = Number(
				Object.keys(BUILT_IN).find((key) => BUILT_IN[Number(key)] === format) ??
					-1,
			);
			if (id < 0) {
				if (!formats) {
					formats = element(`${p}numFmts`, {}, [""]);
					formats.children = [];
					place(root, formats, []);
				}
				const all = kids(formats, "numFmt");
				const same = all.find((f) => attr(f, "formatCode") === format);
				id = same
					? Number(attr(same, "numFmtId"))
					: Math.max(163, ...all.map((f) => Number(attr(f, "numFmtId")))) + 1;
				if (!same) {
					setChildren(formats, [
						...formats.children,
						element(`${p}numFmt`, { numFmtId: id, formatCode: format }),
					]);
					setAttr(formats, "count", all.length + 1);
				}
			}
			const base = kids(list, "xf")[style];
			const xf: XmlNode = base
				? { ...base, children: [...base.children] }
				: element(`${p}xf`, { numFmtId: 0 });
			setAttr(xf, "numFmtId", id);
			setAttr(xf, "applyNumberFormat", 1);
			const next = kids(list, "xf").length;
			setChildren(list, [...list.children, xf]);
			setAttr(list, "count", next + 1);
			styles.changed = true;
			made.set(`${style} ${format}`, next);
			return next;
		},
	};
	return styles;
}

// ---------------------------------------------------------------------------
// The workbook
// ---------------------------------------------------------------------------

interface Row {
	node: XmlNode;
	cells: Map<number, XmlNode>;
	/** The furthest column in use. */
	last: number;
}

interface Sheet {
	name: string;
	path: string;
	doc: XmlNode;
	root: XmlNode;
	data: XmlNode;
	rows: Map<number, Row>;
	lastRow: number;
	/** What each cell shows now. */
	view: Workbook["sheets"][number];
	/** Cell key to formula, filled-down ones written out. */
	formulas: Map<number, string>;
	/** Cells of array formulas, which Nimble neither writes nor works out. */
	arrays: Set<number>;
	/** Cells hidden under a merged one. */
	merged: Set<number>;
	/** The cells that follow each filled-down formula. */
	groups: Map<string, { key: number; node: XmlNode }[]>;
	written: Set<number>;
	dirty: boolean;
}

interface Table {
	path: string;
	doc: XmlNode;
	sheet: Sheet;
	dirty: boolean;
}

/** One line of the answer: what was put where. */
type Done = { sheet: Sheet; keys: number[]; text?: string };

function relations(xml: string, folder: string) {
	const found = new Map<string, { type: string; path: string }>();
	if (!xml) return found;
	for (const item of elements(rootOf(parseXml(xml)))) {
		const target = attr(item, "Target") ?? "";
		found.set(attr(item, "Id") ?? "", {
			type: (attr(item, "Type") ?? "").split("/").at(-1) ?? "",
			path: target.startsWith("/")
				? target.slice(1)
				: posix.join(folder, target),
		});
	}
	return found;
}

/** Every cell of an area, listed once so that each write need only look it up. */
function addArea(keys: Set<number>, area: Range) {
	const size = (area.bottom - area.top + 1) * (area.right - area.left + 1);
	if (keys.size + size > MAX_CELLS) refuse(TOO_LARGE);
	for (let row = area.top; row <= area.bottom; row++)
		for (let column = area.left; column <= area.right; column++)
			keys.add(cellKey(row, column));
}

function loadSheet(
	name: string,
	path: string,
	xml: string,
	view: Workbook["sheets"][number],
): Sheet | undefined {
	if (xml.length > MAX_SHEET_CHARS) refuse(TOO_LARGE);
	const doc = parseXml(xml);
	const root = rootOf(doc);
	// A chart on a sheet of its own has no cells.
	if (local(root.name) !== "worksheet") return undefined;
	const sheet: Sheet = {
		name,
		path,
		doc,
		root,
		data: kid(root, "sheetData") ?? refuse(UNSAFE),
		rows: new Map(),
		lastRow: 0,
		view,
		formulas: new Map(),
		arrays: new Set(),
		merged: new Set(),
		groups: new Map(),
		written: new Set(),
		dirty: false,
	};
	const shared = new Map<
		string,
		{ formula: string; row: number; column: number }
	>();
	for (const merge of kids(kid(root, "mergeCells"), "mergeCell")) {
		const area = areaOf(attr(merge, "ref") ?? "");
		addArea(sheet.merged, area);
		sheet.merged.delete(cellKey(area.top, area.left));
	}
	const followers: { key: number; group: string; node: XmlNode }[] = [];
	for (const node of kids(sheet.data, "row")) {
		const number = Number(attr(node, "r"));
		if (!number) refuse(UNSAFE);
		const row: Row = { node, cells: new Map(), last: -1 };
		sheet.rows.set(number, row);
		sheet.lastRow = Math.max(sheet.lastRow, number);
		for (const cell of kids(node, "c")) {
			const [, letters = ""] =
				/^([A-Z]{1,3})\d+$/.exec(attr(cell, "r") ?? "") ?? [];
			if (!letters) refuse(UNSAFE);
			const column = columnNumber(letters);
			row.cells.set(column, cell);
			row.last = Math.max(row.last, column);
			const f = kid(cell, "f");
			if (!f) continue;
			const key = cellKey(number, column);
			const text = textOf(f);
			const type = attr(f, "t");
			const group = attr(f, "si") ?? "";
			if (type === "array" || type === "dataTable") {
				addArea(sheet.arrays, areaOf(attr(f, "ref") ?? refOf(number, column)));
				sheet.arrays.add(key);
				sheet.formulas.set(key, text);
			} else if (type === "shared" && !text) {
				followers.push({ key, group, node: cell });
			} else {
				if (type === "shared")
					shared.set(group, { formula: text, row: number, column });
				sheet.formulas.set(key, text);
			}
		}
	}
	for (const { key, group, node } of followers) {
		const list = sheet.groups.get(group);
		if (list) list.push({ key, node });
		else sheet.groups.set(group, [{ key, node }]);
		const master = shared.get(group) ?? refuse(UNSAFE);
		sheet.formulas.set(
			key,
			shiftFormula(
				master.formula,
				Math.floor(key / MAX_COLUMN) - master.row,
				(key % MAX_COLUMN) - master.column,
			),
		);
	}
	return sheet;
}

/** Where a row is in the view, or would go. */
function rowAt(rows: Workbook["sheets"][number]["rows"], row: number) {
	let low = 0;
	let high = rows.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if ((rows[middle]?.row ?? 0) < row) low = middle + 1;
		else high = middle;
	}
	return low;
}

function viewCell(sheet: Sheet, row: number, column: number) {
	const found = sheet.view.rows[rowAt(sheet.view.rows, row)];
	return found?.row === row ? found.cells[column] : undefined;
}

function showCell(
	sheet: Sheet,
	row: number,
	column: number,
	cell: SheetCell | undefined,
) {
	const { rows } = sheet.view;
	const at = rowAt(rows, row);
	if (rows[at]?.row !== row) {
		if (!cell) return;
		rows.splice(at, 0, { row, cells: [] });
	}
	const cells = (rows[at] as (typeof rows)[number]).cells;
	cells[column] = cell;
	if (!cell && !cells.some(Boolean)) rows.splice(at, 1);
}

class Book {
	sheets: Sheet[] = [];
	tables: Table[] = [];
	done: Done[] = [];
	notes: string[] = [];
	private dropChain = false;
	private names = new Set<string>();
	private zip;
	private workbook;
	private styles;
	private count = 0;
	/** Day zero for this file's dates. */
	private epoch;
	private formats = new Map<number, string>();

	constructor(
		private data: Buffer,
		view: Workbook,
	) {
		this.zip = openOfficeZip(data);
		if (
			this.zip.names.some((name) =>
				/vbaProject|^xl\/macrosheets\/|pivotTables|pivotCache|^_xmlsignatures\//i.test(
					name,
				),
			)
		) {
			refuse(
				"This file has macros, pivot tables or a signature that a copy would break. Ask the person to change it in Excel.",
			);
		}
		const book = this.zip.read("xl/workbook.xml");
		this.workbook = parseXml(book);
		this.epoch = /date1904="(1|true)"/.test(book) ? 24_107 : 25_569;
		this.styles = stylesOf(this.zip.read("xl/styles.xml"));
		const root = rootOf(this.workbook);
		for (const item of kids(kid(root, "definedNames"), "definedName"))
			this.names.add((attr(item, "name") ?? "").toLowerCase());
		const links = relations(this.zip.read("xl/_rels/workbook.xml.rels"), "xl");
		for (const [index, item] of kids(kid(root, "sheets"), "sheet").entries()) {
			const id = /\s(?:\w+:)id="([^"]*)"/.exec(item.open)?.[1] ?? "";
			const path = links.get(decodeXml(id))?.path;
			const shown = view.sheets[index];
			if (!path || !shown) refuse(UNSAFE);
			const sheet = loadSheet(
				attr(item, "name") ?? "",
				path as string,
				this.zip.read(path as string),
				shown as Workbook["sheets"][number],
			);
			if (!sheet) continue;
			this.sheets.push(sheet);
			const own = `${posix.dirname(sheet.path)}/_rels/${posix.basename(sheet.path)}.rels`;
			for (const link of relations(
				this.zip.read(own),
				posix.dirname(sheet.path),
			).values()) {
				if (link.type !== "table") continue;
				this.tables.push({
					path: link.path,
					doc: parseXml(this.zip.read(link.path)),
					sheet,
					dirty: false,
				});
			}
		}
	}

	sheet(name: string | undefined): Sheet {
		const view = pickSheet(
			{ sheets: this.sheets.map((s) => s.view), truncated: false },
			name,
		);
		return this.sheets.find((s) => s.view === view) ?? refuse(UNSAFE);
	}

	formula(given: string) {
		return checkFormula(
			given,
			this.sheets.map((s) => s.name),
			this.names,
		);
	}

	styleAt(sheet: Sheet, row: number, column: number) {
		return Number(attr(sheet.rows.get(row)?.cells.get(column), "s") ?? 0);
	}

	private formatOf(style: number) {
		let format = this.formats.get(style);
		if (format === undefined) {
			format = this.styles?.formatOf(style) ?? "";
			this.formats.set(style, format);
		}
		return format;
	}

	isMoney(style: number) {
		return kindOf(this.formatOf(style)) === "money";
	}

	/** A money format without pence would round a worked-out figure away. */
	withPence(style: number) {
		const format = this.formatOf(style);
		if (!this.styles || kindOf(format) !== "money" || /0\.0/.test(format))
			return style;
		return this.styles.with(style, format.replace(/#,##0/g, "#,##0.00"));
	}

	write(
		sheet: Sheet,
		row: number,
		column: number,
		content: Content,
		style?: number,
	) {
		if (row < 1 || row > MAX_ROW || column < 0 || column >= MAX_COLUMN)
			refuse("That is beyond the last row or column Excel has.");
		if (++this.count > MAX_CELLS) refuse(TOO_LARGE);
		const at = refOf(row, column);
		const key = cellKey(row, column);
		const protection = kid(sheet.root, "sheetProtection");
		if (/^(1|true)$/.test(attr(protection, "sheet") ?? ""))
			refuse(
				`The sheet "${sheet.name}" is protected, so Nimble left it alone.`,
			);
		if (sheet.merged.has(key)) refuse(`${at} is part of a merged cell.`);
		if (sheet.arrays.has(key))
			refuse(`${at} is part of an array formula, which Nimble cannot change.`);
		for (const each of this.tables) {
			if (each.sheet !== sheet) continue;
			const root = rootOf(each.doc);
			const area = areaOf(attr(root, "ref") ?? "");
			if (!holds(area, key)) continue;
			const headed = Number(attr(root, "headerRowCount") ?? 1) > 0;
			const totalled = Number(attr(root, "totalsRowCount") ?? 0) > 0;
			if ((headed && row === area.top) || (totalled && row === area.bottom))
				refuse(
					`${at} is a heading or total of an Excel table. Ask the person to change it in Excel.`,
				);
		}

		let line = sheet.rows.get(row);
		const p = prefixOf(sheet.root);
		if (!line) {
			const node = element(`${p}row`, { r: row });
			if (row > sheet.lastRow) append(sheet.data, node);
			else {
				const later = elements(sheet.data).find(
					(item) => Number(attr(item, "r")) > row,
				);
				const children = [...sheet.data.children];
				children.splice(
					later ? children.indexOf(later) : children.length,
					0,
					node,
				);
				setChildren(sheet.data, children);
			}
			sheet.lastRow = Math.max(sheet.lastRow, row);
			line = { node, cells: new Map(), last: -1 };
			sheet.rows.set(row, line);
		}
		let cell = line.cells.get(column);
		if (!cell) {
			cell = element(`${p}c`, { r: at });
			if (column > line.last) append(line.node, cell);
			else {
				const later = [...line.cells]
					.filter(([other]) => other > column)
					.sort(([a], [b]) => a - b)[0]?.[1];
				const children = [...line.node.children];
				children.splice(
					later ? children.indexOf(later) : children.length,
					0,
					cell,
				);
				setChildren(line.node, children);
			}
			line.last = Math.max(line.last, column);
			line.cells.set(column, cell);
		}
		// Only a hint to speed reading, and it would now be wrong.
		setAttr(line.node, "spans");
		this.freeFollowers(sheet, cell);
		if (sheet.formulas.has(key) && !(content && "formula" in content))
			this.dropChain = true;

		let look = style ?? Number(attr(cell, "s") ?? 0);
		const wanted =
			content && "date" in content
				? "dd/mm/yyyy"
				: content && "number" in content
					? content.format
					: undefined;
		if (this.styles) {
			const current = this.formatOf(look);
			if (wanted) {
				const kind = kindOf(wanted);
				if (
					kind === "number" ? current === "General" : kind !== kindOf(current)
				)
					look = this.styles.with(look, wanted);
			} else if (content && "number" in content && kindOf(current) === "date") {
				look = this.styles.with(look, "General");
			}
		} else if (wanted) refuse(UNSAFE);
		setAttr(cell, "s", look || undefined);

		for (const name of ["t", "cm", "vm"]) setAttr(cell, name);
		let inner: XmlNode[] = [];
		let shown: SheetCell | undefined;
		if (content === null) sheet.formulas.delete(key);
		else if ("formula" in content) {
			sheet.formulas.set(key, content.formula);
			inner = [element(`${p}f`, {}, [encodeXml(content.formula)])];
			shown = { text: "", shown: "", formula: content.formula };
		} else {
			sheet.formulas.delete(key);
			if ("number" in content) {
				const text = String(content.number);
				inner = [element(`${p}v`, {}, [text])];
				shown = { text, shown: text, number: content.number };
			} else if ("date" in content) {
				const day = Date.parse(`${content.date}T00:00:00Z`) / 86_400_000;
				inner = [element(`${p}v`, {}, [String(day + this.epoch)])];
				shown = { text: content.date, shown: content.date };
			} else if ("flag" in content) {
				setAttr(cell, "t", "b");
				inner = [element(`${p}v`, {}, [content.flag ? "1" : "0"])];
				const text = content.flag ? "TRUE" : "FALSE";
				shown = { text, shown: text };
			} else {
				if (content.text.length > MAX_TEXT)
					refuse(`The words for ${at} are longer than a cell can hold.`);
				setAttr(cell, "t", "inlineStr");
				// Excel would read "_x0041_" as a letter.
				const words = content.text.replace(/_(?=x[\da-f]{4}_)/gi, "_x005F_");
				inner = [
					element(`${p}is`, {}, [
						element(`${p}t`, { "xml:space": "preserve" }, [encodeXml(words)]),
					]),
				];
				shown = { text: content.text, shown: content.text };
			}
		}
		setChildren(cell, inner);
		showCell(sheet, row, column, shown);
		sheet.written.add(key);
		sheet.dirty = true;
	}

	/** Before the first of filled-down formulas goes, give the rest their own. */
	private freeFollowers(sheet: Sheet, cell: XmlNode) {
		const master = kid(cell, "f");
		if (!master || attr(master, "t") !== "shared" || !textOf(master)) return;
		const group = attr(master, "si") ?? "";
		for (const { key, node } of sheet.groups.get(group) ?? []) {
			const f = kid(node, "f");
			// Written over since, so no longer following.
			if (!f || attr(f, "t") !== "shared") continue;
			const own = sheet.formulas.get(key) ?? refuse(UNSAFE);
			setChildren(
				node,
				node.children.map((item) =>
					item === f ? element(f.name, {}, [encodeXml(own)]) : item,
				),
			);
		}
		sheet.groups.delete(group);
	}

	/** Stores the results Nimble can work out and drops those now out of date. */
	private settle() {
		const changed = this.sheets.map((s) => s.written);
		const calc: (CalcSheet & { sheet: Sheet })[] = this.sheets.map((sheet) => {
			const cells = new Map<number, CalcCell>();
			for (const { row, cells: line } of sheet.view.rows)
				line.forEach((cell, column) => {
					if (cell) cells.set(cellKey(row, column), { ...cell });
				});
			for (const [key, formula] of sheet.formulas)
				cells.set(key, { text: "", ...cells.get(key), formula });
			// An array formula reaches who knows where: never kept, never guessed.
			for (const key of sheet.arrays) {
				const cell = cells.get(key);
				if (cell) cells.set(key, { ...cell, formula: "INDIRECT()" });
			}
			return { name: sheet.name, cells, sheet };
		});
		const reached = affected(calc, changed);
		for (const [index, { sheet, cells }] of calc.entries()) {
			for (const [key, cell] of cells) {
				if (cell.formula === undefined) continue;
				const node = sheet.rows
					.get(Math.floor(key / MAX_COLUMN))
					?.cells.get(key % MAX_COLUMN);
				const value = kid(node, "v");
				const stored = value && (textOf(value) || attr(node, "t") === "str");
				cell.compute =
					!stored || reached[index]?.has(key) || sheet.written.has(key);
			}
		}
		calculate(calc);
		let left = 0;
		for (const { sheet, cells } of calc) {
			for (const [key, cell] of cells) {
				if (!cell.compute) continue;
				const row = Math.floor(key / MAX_COLUMN);
				const column = key % MAX_COLUMN;
				const node = sheet.rows.get(row)?.cells.get(column);
				if (!node) continue;
				const known = cell.text !== "";
				if (!known && !sheet.written.has(key)) left++;
				const before = writeXml(node);
				setAttr(node, "t", known && cell.error ? "e" : undefined);
				setChildren(node, [
					...elements(node).filter((c) => !/^(v|is)$/.test(local(c.name))),
					...(known
						? [element(`${prefixOf(node)}v`, {}, [encodeXml(cell.text)])]
						: []),
				]);
				if (writeXml(node) !== before) sheet.dirty = true;
				const shown = viewCell(sheet, row, column);
				if (shown) {
					shown.text = shown.shown = cell.text;
					shown.number = cell.number;
					shown.error = cell.error;
				}
			}
		}
		if (left) {
			this.notes.push(
				`Excel works out ${left} other ${left === 1 ? "formula" : "formulas"} when the file is opened.`,
			);
		}
	}

	save(): Buffer {
		this.settle();
		const changes: Record<string, string> = {};
		for (const sheet of this.sheets) {
			if (!sheet.dirty) continue;
			const dimension = kid(sheet.root, "dimension");
			if (dimension && sheet.written.size) {
				const [from, to = from] = (attr(dimension, "ref") ?? "A1").split(":");
				const used = areaOf(`${from}:${to}`);
				// One at a time: too many for Math.min(...) to take.
				for (const key of sheet.written) {
					const row = Math.floor(key / MAX_COLUMN);
					const column = key % MAX_COLUMN;
					used.top = Math.min(used.top, row);
					used.bottom = Math.max(used.bottom, row);
					used.left = Math.min(used.left, column);
					used.right = Math.max(used.right, column);
				}
				setAttr(
					dimension,
					"ref",
					`${refOf(used.top, used.left)}:${refOf(used.bottom, used.right)}`,
				);
			}
			changes[sheet.path] = writeXml(sheet.doc);
		}
		for (const each of this.tables)
			if (each.dirty) changes[each.path] = writeXml(each.doc);
		if (this.styles?.changed) changes["xl/styles.xml"] = this.styles.write();

		const root = rootOf(this.workbook);
		let calc = kid(root, "calcPr");
		if (!calc) {
			calc = element(`${prefixOf(root)}calcPr`);
			place(root, calc, [
				"sheets",
				"functionGroups",
				"externalReferences",
				"definedNames",
			]);
		}
		setAttr(calc, "fullCalcOnLoad", 1);
		changes["xl/workbook.xml"] = writeXml(this.workbook);

		let types = this.zip.read("[Content_Types].xml");
		// A template saved as an ordinary workbook has to say so.
		const retyped = types.replace(
			"spreadsheetml.template.main+xml",
			"spreadsheetml.sheet.main+xml",
		);
		const chain = this.dropChain && this.zip.names.includes("xl/calcChain.xml");
		types = chain
			? retyped.replace(/<(\w+:)?Override[^>]*calcChain[^>]*\/>/, "")
			: retyped;
		if (types !== this.zip.read("[Content_Types].xml"))
			changes["[Content_Types].xml"] = types;
		if (!chain) return rewriteOfficeZip(this.data, changes);
		// The list of what to work out first would now name cells with no
		// formula, which Excel calls damage. Excel makes a new one.
		changes["xl/_rels/workbook.xml.rels"] = this.zip
			.read("xl/_rels/workbook.xml.rels")
			.replace(/<(\w+:)?Relationship\s[^>]*calcChain[^>]*\/>/, "");
		const all: Record<string, string | Buffer> = {};
		for (const name of this.zip.names)
			if (name !== "xl/calcChain.xml")
				all[name] = changes[name] ?? (this.zip.bytes(name) as Buffer);
		return rewriteOfficeZip(EMPTY_ZIP, all);
	}
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

type Line = Workbook["sheets"][number]["rows"][number];

const filled = ({ cells }: Line) =>
	cells.filter((c) => c && (c.text || c.formula !== undefined)).length;
const counted = (cell: SheetCell | undefined) =>
	cell?.number !== undefined || cell?.formula !== undefined;

/** The rows of figures, apart from total rows and notes under them. */
function dataRows(sheet: Sheet, body: Line[], summed: number[]) {
	const isTotal = (row: Line) =>
		isTotalRow(row.cells) &&
		(row.cells.some((c) => c?.formula !== undefined) ||
			row.cells.filter((c) => c?.text && c.number === undefined).length === 1);
	const first: number[] = [];
	let previous = (body[0]?.row ?? 1) - 1;
	for (const row of body) {
		if (row.row !== previous + 1 || isTotal(row)) break;
		first.push(filled(row));
		previous = row.row;
	}
	const typical = first.sort((a, b) => a - b)[first.length >> 1] ?? 0;
	const enough = Math.max(2, Math.ceil(typical * 0.6));
	const data: Line[] = [];
	const notes: Line[] = [];
	const totals: Line[] = [];
	let gap = false;
	previous = (body[0]?.row ?? 1) - 1;
	for (const row of body) {
		gap ||= row.row !== previous + 1;
		previous = row.row;
		if (isTotal(row)) totals.push(row);
		else if (!gap || (typical > 2 && filled(row) >= enough)) data.push(row);
		else {
			if (typical <= 2 && summed.some((i) => counted(row.cells[i])))
				refuse(
					`There are figures below a blank row in "${sheet.name}", and Nimble cannot tell whether they belong in the total.`,
				);
			notes.push(row);
		}
	}
	// A line written under the figures is not one of them.
	for (let last = data.at(-1); last; last = data.at(-1)) {
		const figures = summed.some((i) => counted(last.cells[i]));
		if (figures || filled(last) >= Math.min(enough, typical)) break;
		notes.push(data.pop() as Line);
	}
	return { data, notes, totals };
}

function totalRow(book: Book, sheet: Sheet, change: SheetChange) {
	const { header, body, names, column } = table(sheet.view, undefined);
	if (!change.columns?.length) refuse("Say which columns to total.");
	const columns = [...new Set((change.columns ?? []).map(column))];
	const { data, notes, totals } = dataRows(sheet, body, columns);
	const first = data[0]?.row;
	const last = data.at(-1)?.row;
	if (!header || first === undefined || last === undefined)
		return refuse(`There are no rows of figures in "${sheet.name}".`);
	for (const index of columns) {
		if (!data.some((r) => counted(r.cells[index])))
			refuse(`"${names[index]}" has no numbers to add up.`);
		if (notes.some((r) => r.row < last && counted(r.cells[index])))
			refuse(
				`There are other figures among the rows of "${names[index]}", so a total would be wrong.`,
			);
		const words = data.filter((r) => {
			const cell = r.cells[index];
			return !counted(cell) && parseNumber(cell?.text ?? "") !== undefined;
		});
		if (words.length)
			book.notes.push(
				`Not counted, as Excel holds them as text: ${names[index]} rows ${ranges(words.map((r) => r.row))}.`,
			);
	}
	if (totals.some((r) => r.row < last))
		refuse(
			`"${sheet.name}" has subtotals among its rows, so one total would count figures twice.`,
		);
	if (totals.length > 1)
		refuse(`"${sheet.name}" already has several total rows.`);
	const existing = totals[0]?.row;
	const row = existing ?? last + 1;
	if (existing === undefined && sheet.view.rows.some((r) => r.row === row))
		refuse(
			`There is something written directly under the figures in "${sheet.name}", so there is no room for a total row.`,
		);

	const labelAt =
		existing === undefined
			? (names.findIndex(
					(_, i) =>
						!columns.includes(i) &&
						data.some((r) => r.cells[i]?.text && !counted(r.cells[i])),
				) ?? -1)
			: (totals[0]?.cells.findIndex((c) => c?.text && !counted(c)) ?? -1);
	const added: number[] = [];
	if (labelAt >= 0 && (existing === undefined || change.label)) {
		book.write(
			sheet,
			row,
			labelAt,
			{ text: change.label || "Total" },
			existing === undefined ? book.styleAt(sheet, last, labelAt) : undefined,
		);
		if (existing === undefined)
			book.done.push({ sheet, keys: [cellKey(row, labelAt)] });
	}
	for (const index of columns) {
		if (!viewCell(sheet, row, index)) added.push(cellKey(row, index));
		const like = [...data].reverse().find((r) => counted(r.cells[index]));
		const letter = columnLetter(index);
		let look =
			existing === undefined
				? book.styleAt(sheet, like?.row ?? last, index)
				: undefined;
		if (
			look !== undefined &&
			data.some((r) => !Number.isInteger(r.cells[index]?.number ?? 0))
		)
			look = book.withPence(look);
		book.write(
			sheet,
			row,
			index,
			{ formula: `SUM(${letter}${first}:${letter}${last})` },
			look,
		);
		book.done.push({ sheet, keys: [cellKey(row, index)] });
	}
	// A formula that already covers the new cells would now count them too.
	const own = book.sheets.indexOf(sheet);
	for (const [index, other] of book.sheets.entries()) {
		for (const [key, formula] of other.formulas) {
			if (other === sheet && Math.floor(key / MAX_COLUMN) === row) continue;
			const twice = reads(formula, book.sheets as never, index)?.some(
				(area) => area.sheet === own && added.some((k) => holds(area, k)),
			);
			if (twice)
				refuse(
					`${refOf(Math.floor(key / MAX_COLUMN), key % MAX_COLUMN)} on "${other.name}" already covers where the total would go, so it would be counted twice.`,
				);
		}
	}
}

/** So a new heading is not cut off. A width already set is left alone. */
function widenColumn(sheet: Sheet, index: number, heading: string) {
	const p = prefixOf(sheet.root);
	let cols = kid(sheet.root, "cols");
	const set = kids(cols, "col").some(
		(c) =>
			Number(attr(c, "min")) <= index + 1 && index < Number(attr(c, "max")),
	);
	if (set || heading.length < 8) return;
	if (!cols) {
		cols = element(`${p}cols`);
		place(sheet.root, cols, [
			"sheetPr",
			"dimension",
			"sheetViews",
			"sheetFormatPr",
		]);
	}
	const later = kids(cols, "col").find(
		(c) => Number(attr(c, "min")) > index + 1,
	);
	const children = [...cols.children];
	children.splice(
		later ? children.indexOf(later) : children.length,
		0,
		element(`${p}col`, {
			min: index + 1,
			max: index + 1,
			width: Math.min(50, heading.length + 3),
			customWidth: 1,
		}),
	);
	setChildren(cols, children);
}

function addColumn(book: Book, sheet: Sheet, change: SheetChange) {
	const { header, body, names } = table(sheet.view, undefined);
	const heading = change.heading?.trim();
	const given = change.formula?.trim();
	if (!heading || !given)
		return refuse('A column needs "heading" and "formula".');
	if (!header) return refuse(`"${sheet.name}" has no headings.`);
	if (header.cells.some((c) => c?.text.toLowerCase() === heading.toLowerCase()))
		refuse(`There is already a column "${heading}".`);
	const { data } = dataRows(sheet, body, []);
	const first = data[0]?.row;
	if (first === undefined)
		return refuse(`There are no rows of figures in "${sheet.name}".`);
	const index = names.length;

	const template = given.replace(/^=/, "");
	// Names Excel would not know are the clearer thing to report.
	book.formula(template.replace(/\{row\}/gi, String(first)));
	let at: (row: number) => string;
	if (/\{row\}/i.test(template)) {
		at = (row) => template.replace(/\{row\}/gi, String(row));
	} else {
		// Written for the first row: fill it down as Excel would.
		const rows = tokens(template)
			.filter((t) => t.kind === "ref")
			.flatMap((t) => t.raw.split(":"))
			.map((part) => /(?<![$\d])\d+$/.exec(part)?.[0])
			.filter(Boolean);
		if (!rows.length || rows.some((r) => Number(r) !== first))
			refuse(
				'Write the formula with {row} for the row, such as "=B{row}*0.2".',
			);
		at = (row) => shiftFormula(template, row - first, 0);
	}
	widenColumn(sheet, index, heading);
	const headerLook = book.styleAt(sheet, header.row, index - 1);
	book.write(sheet, header.row, index, { text: heading }, headerLook);
	// Money in, money out; a share of one thing by another is not money.
	const from = /\//.test(template)
		? undefined
		: tokens(at(first))
				.filter((t) => t.kind === "ref" && !t.sheet)
				.map((t) => areaOf(t.raw.includes(":") ? t.raw : `${t.raw}:${t.raw}`))
				.find((area) => book.isMoney(book.styleAt(sheet, first, area.left)));
	const keys: number[] = [];
	for (const { row } of data) {
		book.write(
			sheet,
			row,
			index,
			{ formula: book.formula(at(row)) },
			from ? book.withPence(book.styleAt(sheet, row, from.left)) : 0,
		);
		keys.push(cellKey(row, index));
	}
	book.done.push({
		sheet,
		keys,
		text: `New column ${columnLetter(index)} "${heading}", ${ranges(data.map((r) => r.row))}: =${at(first)} and so on.`,
	});

	const last = data.at(-1)?.row ?? first;
	const widen = (node: XmlNode | undefined) => {
		const ref = attr(node, "ref");
		if (!node || !ref) return false;
		const area = areaOf(ref);
		if (area.top !== header.row || area.right !== index - 1) return false;
		if (area.bottom < last) return false;
		setAttr(
			node,
			"ref",
			`${refOf(area.top, area.left)}:${refOf(area.bottom, index)}`,
		);
		return true;
	};
	for (const each of book.tables) {
		if (each.sheet !== sheet) continue;
		const root = rootOf(each.doc);
		const list = kid(root, "tableColumns");
		if (!list) continue;
		const all = kids(list, "tableColumn");
		const taken = all.some(
			(c) => attr(c, "name")?.toLowerCase() === heading.toLowerCase(),
		);
		if (taken || !widen(root)) continue;
		widen(kid(root, "autoFilter"));
		const id = Math.max(0, ...all.map((c) => Number(attr(c, "id")))) + 1;
		setChildren(list, [
			...list.children,
			element(`${prefixOf(root)}tableColumn`, { id, name: heading }),
		]);
		setAttr(list, "count", all.length + 1);
		each.dirty = true;
	}
	widen(kid(sheet.root, "autoFilter"));
}

function setCell(book: Book, sheet: Sheet, change: SheetChange) {
	const [, letters, row] =
		/^\$?([A-Z]{1,3})\$?([1-9]\d*)$/i.exec(change.cell?.trim() ?? "") ?? [];
	if (!letters) refuse('A "cell" change needs a cell such as "C5".');
	const value =
		change.value ?? (change.formula ? `=${change.formula}` : change.value);
	if (value === undefined) refuse(`Say what to put in ${change.cell}.`);
	const column = columnNumber(letters as string);
	book.write(sheet, Number(row), column, contentOf(book, value as Given));
	book.done.push({ sheet, keys: [cellKey(Number(row), column)] });
}

function contentOf(book: Book, value: Given): Content {
	if (value === null) return null;
	if (typeof value === "boolean") return { flag: value };
	if (typeof value === "number")
		return Number.isFinite(value)
			? { number: value }
			: refuse("That is not a number.");
	if (/^\s*=/.test(value)) return { formula: book.formula(value) };
	return typed(value);
}

// ---------------------------------------------------------------------------
// A file from nothing
// ---------------------------------------------------------------------------

const EMPTY_ZIP = Buffer.from(`504b0506${"00".repeat(18)}`, "hex");

function sheetName(wanted: string) {
	const name = wanted
		.replace(/[[\]:*?/\\]/g, "")
		.slice(0, 31)
		.replace(/^'+|'+$/g, "")
		.trim();
	return name && name.toLowerCase() !== "history" ? name : "Sheet1";
}

function blankFile(name: string, widths: number[]): Buffer {
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
	const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
	const office =
		"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
	const pack = "http://schemas.openxmlformats.org/package/2006/relationships";
	const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
	const cols = widths
		.map(
			(width, i) =>
				`<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`,
		)
		.join("");
	return rewriteOfficeZip(EMPTY_ZIP, {
		"[Content_Types].xml": `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
		"_rels/.rels": `${head}<Relationships xmlns="${pack}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		"xl/workbook.xml": `${head}<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="${encodeXml(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
		"xl/_rels/workbook.xml.rels": `${head}<Relationships xmlns="${pack}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
		"xl/styles.xml": `${head}<styleSheet xmlns="${main}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
		"xl/worksheets/sheet1.xml": `${head}<worksheet xmlns="${main}"><dimension ref="A1"/>${cols ? `<cols>${cols}</cols>` : ""}<sheetData/></worksheet>`,
	});
}

/** Rows of values for a new file; CSV text never becomes a formula. */
function newBook(
	name: string,
	rows: Given[][],
	contents: (book: Book, value: Given, row: number, column: number) => Content,
): Book {
	const widths: number[] = [];
	let cells = 0;
	for (const row of rows) {
		cells += row.length;
		row.forEach((value, i) => {
			const length = String(value ?? "").startsWith("=")
				? 12
				: String(value ?? "").length;
			widths[i] = Math.min(50, Math.max(widths[i] ?? 9, length + 3));
		});
	}
	if (rows.length > MAX_ROW || widths.length > MAX_COLUMN || cells > MAX_CELLS)
		refuse(TOO_LARGE);
	const sheet = sheetName(name);
	const book = new Book(
		blankFile(
			sheet,
			Array.from(widths, (w) => w ?? 9),
		),
		{ sheets: [{ name: sheet, rows: [] }], truncated: false },
	);
	const [only] = book.sheets as [Sheet];
	rows.forEach((row, r) => {
		row.forEach((value, c) => {
			const content = contents(book, value, r, c);
			if (content !== null)
				book.write(only, r + 1, c, content, r === 0 ? 1 : 0);
		});
	});
	return book;
}

// ---------------------------------------------------------------------------

async function openSource(source: string): Promise<Book> {
	const type = extname(source).toLowerCase();
	if (type === ".xlsm")
		refuse(
			"This file has macros, which a copy would lose. Ask the person to change it in Excel.",
		);
	if (![".xlsx", ".xltx", ".csv"].includes(type))
		refuse("Nimble can copy from an Excel (.xlsx) or CSV file.");
	if ((await stat(source)).size > MAX_FILE_BYTES)
		refuse("That file is larger than 24 MB.");
	if (type === ".csv") {
		const [csv] = (await loadSheets(source)).sheets;
		const held = new Map<string, number>();
		const rows: Given[][] = [];
		for (const { row, cells } of csv?.rows ?? []) {
			while (rows.length < row) rows.push([]);
			rows[row - 1] = Array.from(cells, (cell, c) => {
				if (cell?.number !== undefined)
					held.set(`${row - 1} ${c}`, cell.number);
				return cell?.text ?? null;
			});
		}
		return newBook(
			// An attached file is stored behind a code the person never sees.
			basename(source, extname(source)).replace(
				/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}-/i,
				"",
			),
			rows,
			(_, value, r, c) => {
				if (value === null) return null;
				const number = held.get(`${r} ${c}`);
				return number === undefined && !/^\d{4}-/.test(String(value))
					? { text: String(value) }
					: typed(String(value), number);
			},
		);
	}
	const data = await readFile(source);
	// Before reading cells, so a locked file is named for what it is.
	openOfficeZip(data);
	const view = await readWorkbook(source);
	if (view.truncated) refuse(TOO_LARGE);
	return new Book(data, view);
}

export interface SaveRequest {
	/** An .xlsx or .csv file to copy. */
	source?: string;
	sheet?: string;
	rows?: Given[][];
	changes: SheetChange[];
}

/** The bytes of the new file, and what was done in words for the assistant. */
export async function buildSpreadsheet({
	source,
	sheet,
	rows,
	changes,
}: SaveRequest): Promise<{ data: Buffer; report: string[] }> {
	const book = source
		? await openSource(source)
		: newBook(sheet ?? "Sheet1", rows ?? [], (made, value) =>
				contentOf(made, value),
			);
	for (const change of changes) {
		// A new file has the one sheet, whatever it was asked for by.
		const target = book.sheet(source ? sheet : undefined);
		const act = { cell: setCell, total_row: totalRow, column: addColumn };
		act[change.do](book, target, change);
	}
	const data = book.save();
	const report = book.done.map(({ sheet: on, keys, text }) => {
		if (text) return `Sheet "${on.name}": ${text}`;
		const [key = 0] = keys;
		const row = Math.floor(key / MAX_COLUMN);
		const column = key % MAX_COLUMN;
		const cell = viewCell(on, row, column);
		const formula = on.formulas.get(key);
		const shown = !cell
			? "emptied"
			: formula === undefined
				? cell.number === undefined
					? `"${cell.text}"`
					: cell.text
				: `=${formula} ${cell.text === "" ? "(Excel works it out when opened)" : `= ${cell.text}`}`;
		return `Sheet "${on.name}": ${refOf(row, column)} ${shown}`;
	});
	return {
		data,
		report: [
			...report.slice(0, MAX_LINES),
			...(report.length > MAX_LINES
				? [`And ${report.length - MAX_LINES} more changes.`]
				: []),
			...book.notes,
		],
	};
}
