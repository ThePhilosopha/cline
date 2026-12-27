/**
 * Reading, adding up and checking a spreadsheet. The assistant asks for a
 * figure; the arithmetic happens here, so it is never done in its head.
 */

import { readFile, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import { readWorkbook, type SheetCell, type Workbook } from "@cline/core";
import {
	adder,
	type CalcCell,
	calculate,
	cellKey,
	shiftFormula,
} from "./calculate";
import { columnLetter, type SheetView } from "./shared";

export const MAX_FILE_BYTES = 24 * 1024 * 1024;
const MAX_ROWS_ANSWERED = 200;
/** A sheet this short is shown whole, so it need not be asked for twice. */
const SHORT_SHEET_ROWS = 30;
const MAX_REFERENCES = 20;

type Sheet = Workbook["sheets"][number];
type Cells = Sheet["rows"][number]["cells"];

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** "£1,250", "(40)" and "25%" are numbers; "07700 900123" and dates are not. */
export function parseNumber(
	text: string,
	decimalComma = false,
): number | undefined {
	let value = text.trim();
	const negative = /^\(.*\)$/.test(value);
	if (negative) value = value.slice(1, -1);
	value = value.replace(/^(-?)\s*[£$€]\s*/, "$1").replace(/\s*€$/, "");
	const percent = value.endsWith("%");
	if (percent) value = value.slice(0, -1).trim();
	if (decimalComma && /^-?\d{1,3}(\.?\d{3})*,\d+$/.test(value)) {
		value = value.replace(/\./g, "").replace(",", ".");
	}
	if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(value)) {
		value = value.replace(/,/g, "");
	}
	if (!/^-?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(value)) return undefined;
	const number = Number(value) / (percent ? 100 : 1);
	return negative ? -number : number;
}

function parseCsv(text: string, delimiter: string): string[][] {
	const rows: string[][] = [[]];
	let field = "";
	let quoted = false;
	for (let index = 0; index < text.length; index++) {
		const character = text[index] as string;
		if (quoted) {
			if (character !== '"') field += character;
			else if (text[index + 1] === '"') field += text[++index];
			else quoted = false;
		} else if (character === '"' && field === "") quoted = true;
		else if (character === delimiter) {
			rows.at(-1)?.push(field);
			field = "";
		} else if (character === "\n" || character === "\r") {
			if (character === "\r" && text[index + 1] === "\n") index++;
			rows.at(-1)?.push(field);
			rows.push([]);
			field = "";
		} else field += character;
	}
	if (field !== "" || (rows.at(-1)?.length ?? 0) > 0) rows.at(-1)?.push(field);
	else rows.pop();
	return rows;
}

function csvWorkbook(data: Buffer, name: string): Workbook {
	let text: string;
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(data);
	} catch {
		// What Excel on Windows writes.
		text = new TextDecoder("windows-1252").decode(data);
	}
	text = text.replace(/^﻿/, "");
	const first = text.slice(0, 2000);
	const often = (mark: string) => first.split(mark).length;
	const delimiter = [",", ";", "\t"].reduce((best, mark) =>
		often(mark) > often(best) ? mark : best,
	);
	const rows = parseCsv(text, delimiter).flatMap((fields, index) => {
		const cells: Cells = fields.map((field) => {
			if (field === "") return undefined;
			const number = parseNumber(field, delimiter === ";");
			return {
				text: field,
				shown: field,
				...(number !== undefined && { number }),
			};
		});
		return cells.some(Boolean) ? [{ row: index + 1, cells }] : [];
	});
	return { sheets: [{ name, rows }], truncated: false };
}

export async function loadSheets(path: string): Promise<Workbook> {
	const type = extname(path).toLowerCase();
	if (![".xlsx", ".xlsm", ".xltx", ".csv"].includes(type)) {
		throw new Error(
			"Nimble reads Excel (.xlsx) and CSV files. Save this one as either.",
		);
	}
	if ((await stat(path)).size > MAX_FILE_BYTES) {
		throw new Error("That file is larger than 24 MB.");
	}
	if (type === ".csv") {
		return csvWorkbook(await readFile(path), basename(path, extname(path)));
	}
	return fillResults(await readWorkbook(path));
}

/** Works out formulas saved without a result. Saved results are never changed. */
function fillResults(book: Workbook): Workbook {
	if (book.truncated) return book;
	const waiting: SheetCell[] = [];
	const sheets = book.sheets.map(({ name, rows }) => {
		const byRow = new Map(rows.map((r) => [r.row, r.cells]));
		const cells = new Map<number, CalcCell & { source?: SheetCell }>();
		for (const { row, cells: line } of rows)
			line.forEach((cell, column) => {
				if (cell) cells.set(cellKey(row, column), { ...cell });
			});
		for (const { row, cells: line } of rows) {
			line.forEach((cell, column) => {
				if (cell?.formula === undefined || cell.text !== "") return;
				const copy = cells.get(cellKey(row, column));
				if (!copy) return;
				// A filled-down formula is named for where it was first written.
				const [, letter, first] =
					/^as in ([A-Z]+)(\d+)$/.exec(cell.formula) ?? [];
				if (letter) {
					const from = [...letter].reduce(
						(n, c) => n * 26 + c.charCodeAt(0) - 64,
						0,
					);
					const master = byRow.get(Number(first))?.[from - 1]?.formula;
					if (master === undefined) return;
					copy.formula = shiftFormula(
						master,
						row - Number(first),
						column - (from - 1),
					);
				}
				waiting.push(cell);
				Object.assign(copy, { compute: true, source: cell });
			});
		}
		return { name, cells };
	});
	if (!waiting.length) return book;
	calculate(sheets);
	for (const { cells } of sheets) {
		for (const { source, text, number, error } of cells.values()) {
			if (source && text !== "") {
				Object.assign(source, { text, shown: text, number, error });
			}
		}
	}
	return book;
}

const MAX_ROWS_DRAWN = 1000;
const MAX_COLUMNS_DRAWN = 100;

/** What the page draws: enough to look at, never the whole of a huge file. */
export function viewSheets({ sheets, truncated }: Workbook): SheetView {
	return {
		truncated,
		sheets: sheets.map(({ name, rows }) => {
			const drawn = rows.slice(0, MAX_ROWS_DRAWN);
			const columns = Math.min(
				MAX_COLUMNS_DRAWN,
				drawn.reduce((most, r) => Math.max(most, r.cells.length), 0),
			);
			return {
				name,
				columns,
				hidden: rows.length - drawn.length,
				rows: drawn.map(({ row, cells }) => ({
					row,
					cells: Array.from({ length: columns }, (_, index) => {
						const cell = cells[index];
						return cell
							? { shown: cell.shown, formula: cell.formula, error: cell.error }
							: null;
					}),
				})),
			};
		}),
	};
}

// ---------------------------------------------------------------------------
// Adding up
// ---------------------------------------------------------------------------

export interface Question {
	sheet?: string;
	headerRow?: number;
	where?: {
		column: string;
		is:
			| "equals"
			| "not"
			| "over"
			| "under"
			| "at_least"
			| "at_most"
			| "contains"
			| "blank"
			| "not_blank";
		value?: string;
	}[];
	groupBy?: string[];
	figures?: {
		do: "sum" | "average" | "median" | "min" | "max" | "count";
		column?: string;
	}[];
	sortBy?: string;
	descending?: boolean;
	limit?: number;
	includeTotals?: boolean;
}

export function pickSheet(book: Workbook, name: string | undefined): Sheet {
	const sheet = name
		? book.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase())
		: (book.sheets.find((s) => s.rows.length > 0) ?? book.sheets[0]);
	if (!sheet) {
		throw new Error(
			`There is no sheet "${name}". Sheets: ${book.sheets.map((s) => s.name).join(", ")}.`,
		);
	}
	return sheet;
}

/** Headings are the first row with two or more cells, past any title above. */
export function table(sheet: Sheet, headerRow: number | undefined) {
	const header =
		(headerRow
			? sheet.rows.find((r) => r.row === headerRow)
			: sheet.rows.find((r) => r.cells.filter((c) => c?.text).length > 1)) ??
		sheet.rows[0];
	const body = sheet.rows.filter((r) => r.row > (header?.row ?? 0));
	const width = Math.max(0, ...sheet.rows.map((r) => r.cells.length));
	const seen = new Set<string>();
	const names = Array.from({ length: width }, (_, index) => {
		const given = header?.cells[index]?.text.replace(/\s+/g, " ").trim();
		let name = given || columnLetter(index);
		if (seen.has(name.toLowerCase())) name += ` (${columnLetter(index)})`;
		seen.add(name.toLowerCase());
		return name;
	});
	const column = (wanted: string): number => {
		let index = names.findIndex(
			(n) => n.toLowerCase() === wanted.trim().toLowerCase(),
		);
		if (index < 0) {
			index = names.findIndex((_, i) => columnLetter(i) === wanted.trim());
		}
		if (index < 0) {
			throw new Error(
				`There is no column "${wanted}". Columns: ${names.join(", ")}.`,
			);
		}
		return index;
	};
	return { header, body, names, column };
}

export const isTotalRow = (cells: Cells) =>
	/^(grand |sub-?\s?)?totals?\b|\btotals?:?$/i.test(
		cells.find((c) => c?.text && c.number === undefined)?.text.trim() ?? "",
	);

const numberIn = (cell: SheetCell | undefined) =>
	cell?.error ? undefined : (cell?.number ?? parseNumber(cell?.text ?? ""));

/** Numbers by size, everything else by its words. ISO dates sort correctly. */
function compare(left: string, right: string): number {
	const a = parseNumber(left);
	const b = parseNumber(right);
	return a !== undefined && b !== undefined
		? a - b
		: left.toLowerCase().localeCompare(right.toLowerCase());
}

function matches(
	cell: SheetCell | undefined,
	{ is, value = "" }: NonNullable<Question["where"]>[number],
): boolean {
	const text = cell?.text.trim() ?? "";
	if (is === "blank") return text === "";
	if (is === "not_blank") return text !== "";
	if (is === "contains")
		return text.toLowerCase().includes(value.toLowerCase());
	const wanted = value.trim();
	const number = numberIn(cell);
	const target = parseNumber(wanted);
	const order =
		number !== undefined && target !== undefined
			? number - target
			: compare(text, wanted);
	if (is === "equals") return order === 0;
	if (is === "not") return order !== 0;
	// An empty cell, or words, are neither over nor under a number.
	if (!text || (target !== undefined && number === undefined)) return false;
	if (is === "over") return order > 0;
	if (is === "under") return order < 0;
	return is === "at_least" ? order >= 0 : order <= 0;
}

/** Without the trailing noise of binary arithmetic. */
const tidy = (number: number) => String(Number(number.toFixed(10)));

/** [2,3,4,7] is "2-4, 7". */
export function ranges(rows: number[]): string {
	const parts: string[] = [];
	for (let start = 0, end = 0; start < rows.length; start = end) {
		end = start + 1;
		while (rows[end] === (rows[end - 1] as number) + 1) end++;
		parts.push(
			end - start > 1 ? `${rows[start]}-${rows[end - 1]}` : `${rows[start]}`,
		);
	}
	return parts.length > MAX_REFERENCES
		? `${parts.slice(0, MAX_REFERENCES).join(", ")} and more`
		: parts.join(", ");
}

const oneLine = (text: string) => text.replace(/\s*[\t\r\n]+\s*/g, " ");
const line = (values: string[]) => values.map(oneLine).join("\t");

export function analyse(book: Workbook, question: Question): string {
	if (book.truncated) {
		throw new Error(
			"This file is too long to total reliably. Ask the person to split it or send the sheet that matters.",
		);
	}
	const sheet = pickSheet(book, question.sheet);
	const { header, body, names, column } = table(sheet, question.headerRow);
	const limit = Math.min(question.limit ?? 50, MAX_ROWS_ANSWERED);
	const totals = question.includeTotals
		? []
		: body.filter((r) => isTotalRow(r.cells));
	const rows = body.filter((r) => !totals.includes(r));
	const shown = (entry: Sheet["rows"][number]) =>
		line([
			String(entry.row),
			...names.map((_, i) => entry.cells[i]?.shown ?? ""),
		]);
	const { where = [], groupBy = [], figures = [] } = question;

	if (!where.length && !groupBy.length && !figures.length && !question.sortBy) {
		return [
			`Sheets: ${book.sheets.map((s) => s.name).join(", ")}.`,
			`Sheet "${sheet.name}" has ${rows.length} rows under the headings in row ${header?.row ?? 1}.`,
			`Columns: ${names.join(", ")}`,
			line(["row", ...names]),
			...rows
				.slice(0, rows.length > SHORT_SHEET_ROWS ? 5 : rows.length)
				.map(shown),
			totals.length ? `Total rows: ${ranges(totals.map((r) => r.row))}.` : "",
		]
			.filter(Boolean)
			.join("\n");
	}

	const conditions = where.map((condition) => ({
		...condition,
		index: column(condition.column),
	}));
	const used = rows.filter((r) =>
		conditions.every((c) => matches(r.cells[c.index], c)),
	);
	const notes = [
		`Used ${used.length} ${used.length === 1 ? "row" : "rows"}: ${ranges(used.map((r) => r.row)) || "none"}.`,
		totals.length
			? `Left out total rows: ${ranges(totals.map((r) => r.row))}.`
			: "",
	];

	if (!figures.length && !groupBy.length) {
		const by = question.sortBy ? column(question.sortBy) : undefined;
		if (by !== undefined) {
			used.sort(
				(a, b) =>
					compare(a.cells[by]?.text ?? "", b.cells[by]?.text ?? "") *
					(question.descending ? -1 : 1),
			);
		}
		return [
			line(["row", ...names]),
			...used.slice(0, limit).map(shown),
			used.length > limit ? `Showing ${limit} of ${used.length}.` : "",
			...notes,
		]
			.filter(Boolean)
			.join("\n");
	}

	const asked = (
		figures.length ? figures : [{ do: "count" as const, column: undefined }]
	).map((figure) => {
		if (figure.do !== "count" && !figure.column) {
			throw new Error(`Say which column to ${figure.do}.`);
		}
		const index = figure.column ? column(figure.column) : undefined;
		return {
			...figure,
			index,
			label:
				index === undefined ? figure.do : `${figure.do} of ${names[index]}`,
		};
	});

	const skipped = new Map<number, number[]>();
	const noResult = new Map<number, Set<number>>();
	const asText = new Map<number, Set<number>>();
	const work = (
		{ do: what, index }: (typeof asked)[number],
		group: typeof used,
	): string => {
		if (index === undefined) return String(group.length);
		if (what === "count") {
			return String(group.filter((r) => r.cells[index]?.text).length);
		}
		const numbers: number[] = [];
		const words: string[] = [];
		for (const entry of group) {
			const cell = entry.cells[index];
			if (!cell?.text) {
				if (cell?.formula !== undefined) {
					if (!noResult.has(index)) noResult.set(index, new Set());
					noResult.get(index)?.add(entry.row);
				}
				continue;
			}
			const number = numberIn(cell);
			if (number === undefined) {
				words.push(cell.text);
				if (!skipped.has(index)) skipped.set(index, []);
				if (!skipped.get(index)?.includes(entry.row)) {
					skipped.get(index)?.push(entry.row);
				}
			} else {
				numbers.push(number);
				if (cell.number === undefined) {
					if (!asText.has(index)) asText.set(index, new Set());
					asText.get(index)?.add(entry.row);
				}
			}
		}
		if (!numbers.length) {
			// Earliest and latest date.
			const dates = words.filter((w) => /^\d{4}-\d{2}-\d{2}/.test(w)).sort();
			if (dates.length && (what === "min" || what === "max")) {
				skipped.delete(index);
				return (what === "min" ? dates[0] : dates.at(-1)) as string;
			}
			return "none";
		}
		numbers.sort((a, b) => a - b);
		const sum = adder();
		for (const n of numbers) sum.add(n);
		const total = sum.total();
		const middle = Math.floor(numbers.length / 2);
		return tidy(
			{
				sum: total,
				average: total / numbers.length,
				median:
					numbers.length % 2
						? (numbers[middle] as number)
						: ((numbers[middle - 1] as number) + (numbers[middle] as number)) /
							2,
				min: numbers[0] as number,
				max: numbers.at(-1) as number,
			}[what],
		);
	};

	const keys = groupBy.map(column);
	const groups = new Map<string, { key: string[]; rows: typeof used }>();
	for (const entry of used) {
		const key = keys.map((i) => entry.cells[i]?.shown.trim() || "(blank)");
		const id = key.join("\u0000").toLowerCase();
		if (!groups.has(id)) groups.set(id, { key, rows: [] });
		groups.get(id)?.rows.push(entry);
	}
	if (!keys.length) groups.set("", { key: [], rows: used });
	const headings = [
		...keys.map((i) => names[i] as string),
		...asked.map((a) => a.label),
	];
	const results = [...groups.values()].map(({ key, rows: group }) => [
		...key,
		...asked.map((figure) => work(figure, group)),
	]);
	if (question.sortBy) {
		const wanted = question.sortBy.toLowerCase();
		let by = headings.findIndex((h) => h.toLowerCase() === wanted);
		if (by < 0) {
			const figure = asked.findIndex((a) => a.column?.toLowerCase() === wanted);
			if (figure >= 0) by = keys.length + figure;
		}
		// Unsorted figures presented as sorted would mislead.
		if (by < 0) {
			throw new Error(
				`Cannot sort by "${question.sortBy}". Use one of: ${headings.join(", ")}.`,
			);
		}
		results.sort((a, b) => {
			// "none" goes last whichever way round.
			if (a[by] === "none" || b[by] === "none") {
				return a[by] === "none" ? 1 : -1;
			}
			return compare(a[by] ?? "", b[by] ?? "") * (question.descending ? -1 : 1);
		});
	}
	const overall =
		keys.length && used.length
			? [
					line([
						"All rows",
						...keys.slice(1).map(() => ""),
						...asked.map((figure) => work(figure, used)),
					]),
				]
			: [];
	for (const [index, where_] of asText) {
		notes.push(
			`${where_.size} ${where_.size === 1 ? "value" : "values"} in "${names[index]}" stored as text ${where_.size === 1 ? "was" : "were"} counted as a number.`,
		);
	}
	for (const [index, at] of noResult) {
		notes.push(
			`${at.size} ${at.size === 1 ? "formula has" : "formulas have"} no figure saved in "${names[index]}" (${at.size === 1 ? "row" : "rows"} ${ranges([...at])}), so ${at.size === 1 ? "it is" : "they are"} not included. Opening and saving the file in Excel works them out.`,
		);
	}
	for (const [index, at] of skipped) {
		notes.push(
			`${at.length} ${at.length === 1 ? "value" : "values"} in "${names[index]}" ${at.length === 1 ? "is" : "are"} not a number (${at.length === 1 ? "row" : "rows"} ${ranges(at)}).`,
		);
	}
	return [
		line(headings),
		...results.slice(0, limit).map(line),
		...overall,
		results.length > limit ? `Showing ${limit} of ${results.length}.` : "",
		...notes,
	]
		.filter(Boolean)
		.join("\n");
}

// ---------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------

function list(references: string[]): string {
	return references.length > MAX_REFERENCES
		? `${references.slice(0, MAX_REFERENCES).join(", ")} and ${references.length - MAX_REFERENCES} more`
		: references.join(", ");
}

export function check(book: Workbook, sheetName?: string): string {
	const sheets = sheetName ? [pickSheet(book, sheetName)] : book.sheets;
	const report: string[] = [];
	for (const sheet of sheets) {
		const { header } = table(sheet, undefined);
		const errors: string[] = [];
		const empty: string[] = [];
		const columns = new Map<
			number,
			{ formulas: number; typed: string[]; numbers: number; text: string[] }
		>();
		for (const { row, cells } of sheet.rows) {
			cells.forEach((cell, index) => {
				if (!cell) return;
				const at = `${columnLetter(index)}${row}`;
				// The formula is given so the cause is read, not guessed.
				const from = cell.formula ? ` from =${cell.formula}` : "";
				if (cell.error) errors.push(`${at} (${cell.text}${from})`);
				else if (cell.formula !== undefined && cell.text === "") empty.push(at);
				if (row <= (header?.row ?? 0)) return;
				if (!columns.has(index)) {
					columns.set(index, { formulas: 0, typed: [], numbers: 0, text: [] });
				}
				const seen = columns.get(index);
				if (!seen) return;
				if (cell.formula !== undefined) seen.formulas++;
				else if (cell.number !== undefined) {
					seen.typed.push(at);
					seen.numbers++;
				} else if (parseNumber(cell.text) !== undefined) seen.text.push(at);
			});
		}
		const typed: string[] = [];
		const asText: string[] = [];
		for (const seen of columns.values()) {
			if (seen.formulas >= 3 && seen.formulas >= seen.typed.length * 2) {
				typed.push(...seen.typed);
			}
			if (seen.numbers + seen.formulas > seen.text.length) {
				asText.push(...seen.text);
			}
		}
		const found = [
			errors.length ? `Formula errors: ${list(errors)}` : "",
			typed.length
				? `Typed numbers in a column of formulas: ${list(typed)}`
				: "",
			asText.length ? `Numbers stored as text: ${list(asText)}` : "",
			empty.length ? `Formulas with no result saved: ${list(empty)}` : "",
		].filter(Boolean);
		if (found.length) report.push(`Sheet "${sheet.name}"`, ...found);
	}
	if (book.truncated) report.push("Only the start of this file was checked.");
	if (!report.length) {
		return "No problems found. Checked for formula errors, numbers stored as text, typed numbers among formulas and formulas with no result. Whether each formula does the right thing was not checked.";
	}
	// Said here because this is where an offer to fix it would start.
	report.push(
		"Nimble does not change the original. Say what belongs in each cell; only if the person asks, save a corrected copy with save_spreadsheet.",
	);
	return report.join("\n");
}
