/**
 * The few Excel sums Nimble can work out itself. Anything else is left for
 * Excel: a wrong figure is worse than none.
 */

import { columnLetter } from "./shared";

export const cellKey = (row: number, column: number) => row * 16_384 + column;

export interface CalcCell {
	text: string;
	number?: number;
	error?: true;
	/** Without the leading "=". */
	formula?: string;
	/** Work this one out; otherwise the value above is taken as it stands. */
	compute?: boolean;
}

export interface CalcSheet {
	name: string;
	cells: Map<number, CalcCell>;
}

const TOKEN =
	/("(?:[^"]|"")*")|((?:'(?:[^']|'')+'|[\p{L}\p{N}_.]+)!)?(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?|\$?[A-Z]{1,3}:\$?[A-Z]{1,3}|\$?\d+:\$?\d+)(?![\p{L}\p{N}_.(![])|((?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?)|(#(?:REF!|DIV\/0!|VALUE!|NAME\?|N\/A|NUM!|NULL!))|([\p{L}_\\][\p{L}\p{N}_.\\]*)|(\s+)|([\s\S])/iuy;

export interface Token {
	kind: "text" | "ref" | "number" | "error" | "name" | "space" | "mark";
	raw: string;
	/** For a ref: the sheet as written, with its "!". */
	sheet?: string;
}

export function tokens(formula: string): Token[] {
	const found: Token[] = [];
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < formula.length) {
		const match = TOKEN.exec(formula) as RegExpExecArray;
		const [raw, text, sheet, ref, number, error, name, space] = match;
		found.push(
			text !== undefined
				? { kind: "text", raw }
				: ref !== undefined
					? { kind: "ref", raw: ref, sheet }
					: number !== undefined
						? { kind: "number", raw }
						: error !== undefined
							? { kind: "error", raw }
							: name !== undefined
								? { kind: "name", raw }
								: { kind: space !== undefined ? "space" : "mark", raw },
		);
	}
	return found;
}

export const columnNumber = (letters: string) => {
	let column = 0;
	for (const letter of letters.toUpperCase())
		column = column * 26 + letter.charCodeAt(0) - 64;
	return column - 1;
};

/** The same formula filled down or across: parts without "$" move. */
export function shiftFormula(
	formula: string,
	rows: number,
	columns: number,
): string {
	return tokens(formula)
		.map(({ kind, raw, sheet = "" }) => {
			if (kind !== "ref") return raw;
			const moved = raw
				.split(":")
				.map((part) => {
					const [, fixedColumn = "", column, fixedRow = "", row] =
						/^(?:(\$?)([A-Z]+))?(?:(\$?)(\d+))?$/i.exec(part) ?? [];
					const across = column
						? fixedColumn +
							(fixedColumn
								? column
								: columnLetter(Math.max(0, columnNumber(column) + columns)))
						: "";
					const down = row
						? fixedRow + (fixedRow ? row : String(Number(row) + rows))
						: "";
					return across + down;
				})
				.join(":");
			return sheet + moved;
		})
		.join("");
}

export interface Range {
	sheet: number;
	top: number;
	left: number;
	bottom: number;
	right: number;
}

export const holds = (range: Range, key: number) => {
	const row = Math.floor(key / 16_384);
	const column = key % 16_384;
	return (
		row >= range.top &&
		row <= range.bottom &&
		column >= range.left &&
		column <= range.right
	);
};

const FAR = 2_000_000;

function rangeOf(
	token: Token,
	sheets: CalcSheet[],
	own: number,
): Range | undefined {
	let sheet = own;
	if (token.sheet) {
		let name = token.sheet.slice(0, -1);
		if (name.startsWith("'")) name = name.slice(1, -1).replaceAll("''", "'");
		sheet = sheets.findIndex(
			(s) => s.name.toLowerCase() === name.toLowerCase(),
		);
		if (sheet < 0) return undefined;
	}
	const [from, to = from] = token.raw.replaceAll("$", "").split(":");
	const part = (text = "") => {
		const [, column, row] = /^([A-Z]*)(\d*)$/i.exec(text) ?? [];
		return {
			column: column ? columnNumber(column) : undefined,
			row: row ? Number(row) : undefined,
		};
	};
	const a = part(from);
	const b = part(to);
	const rows = [a.row ?? 1, b.row ?? FAR];
	const columns = [a.column ?? 0, b.column ?? 16_383];
	return {
		sheet,
		top: Math.min(...rows),
		bottom: Math.max(...rows),
		left: Math.min(...columns),
		right: Math.max(...columns),
	};
}

/** Functions whose reach cannot be read off the formula. */
const HIDDEN_REACH = new Set(["INDIRECT", "OFFSET"]);

/** Everything a formula reads, or undefined when that cannot be told. */
export function reads(
	formula: string,
	sheets: CalcSheet[],
	own: number,
): Range[] | undefined {
	const ranges: Range[] = [];
	const all = tokens(formula);
	for (const [index, token] of all.entries()) {
		if (token.kind === "ref") {
			const range = rangeOf(token, sheets, own);
			// "Jan:Mar!A1" spans sheets this cannot follow.
			if (!range || all[index - 1]?.raw === ":") return undefined;
			ranges.push(range);
		} else if (token.kind === "name") {
			const called = all[index + 1]?.raw === "(";
			const name = token.raw.toUpperCase();
			if (called ? HIDDEN_REACH.has(name) : !/^(TRUE|FALSE)$/.test(name))
				return undefined;
		} else if (token.raw === "[") return undefined;
	}
	return ranges;
}

/** Row numbers in order for each column, to find a range without a search. */
type Columns = Map<number, number[]>;

/** Where a row is in the list, or would go. */
function place(rows: number[], row: number) {
	let low = 0;
	let high = rows.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if ((rows[middle] as number) < row) low = middle + 1;
		else high = middle;
	}
	return low;
}

function add(columns: Columns, key: number) {
	const column = key % 16_384;
	const row = Math.floor(key / 16_384);
	const rows = columns.get(column);
	if (!rows) columns.set(column, [row]);
	else if (row > (rows.at(-1) as number)) rows.push(row);
	else {
		const at = place(rows, row);
		if (rows[at] !== row) rows.splice(at, 0, row);
	}
}

function columnsOf(keys: Iterable<number>): Columns {
	const columns: Columns = new Map();
	// In order, so that each one goes on the end.
	for (const key of Float64Array.from(keys).sort()) add(columns, key);
	return columns;
}

/** The cells a range holds, without walking empty space. */
function* inside(columns: Columns, range: Range): Generator<number> {
	const one = (column: number, rows: number[]) => ({ column, rows });
	const wanted =
		range.right - range.left < columns.size
			? Array.from({ length: range.right - range.left + 1 }, (_, i) =>
					one(range.left + i, columns.get(range.left + i) ?? []),
				)
			: [...columns]
					.filter(([c]) => c >= range.left && c <= range.right)
					.map(([c, rows]) => one(c, rows));
	for (const { column, rows } of wanted)
		for (let at = place(rows, range.top); at < rows.length; at++) {
			const row = rows[at] as number;
			if (row > range.bottom) break;
			yield cellKey(row, column);
		}
}

/** Formula cells whose result a change to `changed` could alter. */
export function affected(
	sheets: CalcSheet[],
	changed: Set<number>[],
): Set<number>[] {
	const reached = sheets.map(() => new Set<number>());
	if (!changed.some((set) => set.size)) return reached;
	const dirty = sheets.map((_, i) => columnsOf(changed[i] ?? []));
	let left = sheets.flatMap((sheet, own) =>
		[...sheet.cells]
			// A changed cell is worked out again whatever it reads.
			.filter(
				([key, cell]) => cell.formula !== undefined && !changed[own]?.has(key),
			)
			.map(([key, cell]) => ({
				own,
				key,
				ranges: reads(cell.formula as string, sheets, own),
			})),
	);
	const hits = (range: Range) =>
		!inside(dirty[range.sheet] as Columns, range).next().done;
	let budget = 5_000_000;
	for (let again = true; again; ) {
		again = false;
		left = left.filter(({ own, key, ranges }) => {
			// Too much to trace: take it that the change reaches it.
			if (--budget > 0 && ranges && !ranges.some(hits)) return true;
			add(dirty[own] as Columns, key);
			reached[own]?.add(key);
			again = true;
			return false;
		});
	}
	return reached;
}

// ---------------------------------------------------------------------------
// Working out
// ---------------------------------------------------------------------------

/** Thrown for anything Excel might see differently. */
class Unknown extends Error {}
/** A result like #DIV/0!. */
class Fault extends Error {}

const unknown = (): never => {
	throw new Unknown();
};

const DATE = /^\d{4}-\d{2}-\d{2}|^\d{2}:\d{2}:\d{2}$/;

/** What a cell holds when a sum reads it; null for blank. */
function heldIn(cell: CalcCell | undefined): number | string | null {
	if (!cell) return null;
	if (cell.error) throw new Fault(cell.text);
	if (cell.number !== undefined) return cell.number;
	// No result saved, a date (a number to Excel) or true and false.
	if (cell.formula !== undefined && cell.text === "") return unknown();
	if (DATE.test(cell.text) || /^(TRUE|FALSE)$/.test(cell.text))
		return unknown();
	return cell.text === "" ? null : cell.text;
}

/**
 * Adds up without the rounding noise that builds over thousands of pence
 * (Neumaier's way).
 */
export function adder() {
	let total = 0;
	let lost = 0;
	return {
		add(value: number) {
			const next = total + value;
			lost +=
				Math.abs(total) >= Math.abs(value)
					? total - next + value
					: value - next + total;
			total = next;
		},
		total: () => total + lost,
	};
}

/** Half goes away from zero, as Excel does it. */
function round(value: number, places: number): number {
	const to = Math.trunc(places);
	const exact = Math.abs(Number(value.toPrecision(15)));
	const [digits, power = "0"] = String(exact).split("e");
	const moved = Math.round(Number(`${digits}e${Number(power) + to}`));
	return Math.sign(value) * Number(`${moved}e${-to}`);
}

function evaluate(
	formula: string,
	sheets: CalcSheet[],
	own: number,
	cellsIn: (sheet: number, range: Range) => Iterable<number>,
): number {
	if (formula.length > 8192) unknown();
	const all = tokens(formula).filter((t) => t.kind !== "space");
	let at = 0;
	let depth = 0;
	const is = (raw: string) => all[at]?.raw === raw;
	const take = (raw: string) => {
		if (!is(raw)) unknown();
		at++;
	};

	const sum = (): number => {
		const value = adder();
		value.add(product());
		while (is("+") || is("-")) {
			const minus = all[at++]?.raw === "-";
			const next = product();
			value.add(minus ? -next : next);
		}
		return value.total();
	};
	const product = (): number => {
		let value = signed();
		while (is("*") || is("/")) {
			const divide = all[at++]?.raw === "/";
			const next = signed();
			if (divide && next === 0) throw new Fault("#DIV/0!");
			value = divide ? value / next : value * next;
		}
		return value;
	};
	const signed = (): number => {
		if (++depth > 200) unknown();
		let value: number;
		if (is("-")) {
			at++;
			value = -signed();
		} else if (is("+")) {
			at++;
			value = signed();
		} else {
			value = one();
			while (is("%")) {
				at++;
				value /= 100;
			}
		}
		depth--;
		return value;
	};
	const one = (): number => {
		const token = all[at++];
		if (token?.kind === "number") return Number(token.raw);
		if (token?.raw === "(") {
			const value = sum();
			take(")");
			return value;
		}
		if (token?.kind === "ref") {
			const range = rangeOf(token, sheets, own);
			if (!range || range.top !== range.bottom || range.left !== range.right)
				return unknown();
			const value = heldIn(
				sheets[range.sheet]?.cells.get(cellKey(range.top, range.left)),
			);
			if (value === null) return 0;
			if (typeof value === "number") return value;
			// Excel reads "5" as 5 here but not in SUM; leave that to Excel.
			if (/^\s*[-+(£$€]*\s*[\d.]/.test(value)) return unknown();
			throw new Fault("#VALUE!");
		}
		if (token?.kind === "name") return call(token.raw.toUpperCase());
		return unknown();
	};
	const call = (name: string): number => {
		take("(");
		if (name === "ROUND") {
			const value = sum();
			take(",");
			const places = sum();
			take(")");
			return round(value, places);
		}
		if (!/^(SUM|AVERAGE|MIN|MAX|COUNT)$/.test(name)) unknown();
		const counting = name === "COUNT";
		let count = 0;
		const total = adder();
		let lowest = Number.POSITIVE_INFINITY;
		let highest = Number.NEGATIVE_INFINITY;
		const include = (value: number) => {
			count++;
			total.add(value);
			if (value < lowest) lowest = value;
			if (value > highest) highest = value;
		};
		do {
			const token = all[at];
			const after = all[at + 1]?.raw;
			if (token?.kind === "ref" && (after === "," || after === ")")) {
				at++;
				const range = rangeOf(token, sheets, own);
				const sheet = range && sheets[range.sheet];
				if (!range || !sheet) return unknown();
				for (const key of cellsIn(range.sheet, range)) {
					try {
						const value = heldIn(sheet.cells.get(key));
						if (typeof value === "number") include(value);
					} catch (error) {
						// COUNT passes over errors; the others give them back.
						if (!(counting && error instanceof Fault)) throw error;
					}
				}
			} else include(sum());
		} while (is(",") && ++at);
		take(")");
		if (counting) return count;
		if (name === "SUM") return total.total();
		if (name === "AVERAGE") {
			if (!count) throw new Fault("#DIV/0!");
			return total.total() / count;
		}
		if (!count) return 0;
		return name === "MIN" ? lowest : highest;
	};

	const result = sum();
	if (at !== all.length || !Number.isFinite(result)) unknown();
	return Number(result.toPrecision(15));
}

/** Fills in every cell marked `compute`; those it cannot do stay empty. */
export function calculate(sheets: CalcSheet[]): void {
	const state = new Map<CalcCell, "open" | "done">();
	let budget = 20_000_000;
	const columns = sheets.map((s) => columnsOf(s.cells.keys()));
	// Only those still to be worked out can hold others up.
	const waiting = sheets.map((s) =>
		columnsOf([...s.cells].filter(([, c]) => c.compute).map(([key]) => key)),
	);
	// Every cell a sum reads is paid for, so running totals cannot run away.
	function* cellsIn(sheet: number, range: Range) {
		for (const key of inside(columns[sheet] as Columns, range)) {
			if (--budget < 0) unknown();
			yield key;
		}
	}
	for (const sheet of sheets)
		for (const cell of sheet.cells.values())
			if (cell.compute) {
				cell.text = "";
				cell.number = undefined;
				cell.error = undefined;
			}
	for (const [first, sheet] of sheets.entries()) {
		for (const start of sheet.cells.values()) {
			if (!start.compute) continue;
			// A list of our own, so a long running total cannot run out of stack.
			const stack = [{ own: first, cell: start }];
			while (stack.length) {
				const { own, cell } = stack.at(-1) as (typeof stack)[number];
				const seen = state.get(cell);
				if (seen === "done") {
					stack.pop();
					continue;
				}
				if (!seen) {
					state.set(cell, "open");
					let circular = false;
					for (const range of reads(cell.formula ?? "", sheets, own) ?? []) {
						const from = sheets[range.sheet] as CalcSheet;
						for (const key of inside(waiting[range.sheet] as Columns, range)) {
							if (--budget < 0) break;
							const next = from.cells.get(key) as CalcCell;
							if (state.get(next) === "done") continue;
							if (state.get(next) === "open") circular = true;
							else stack.push({ own: range.sheet, cell: next });
						}
					}
					// Left empty, and so are all that read it.
					if (circular) state.set(cell, "done");
					continue;
				}
				stack.pop();
				state.set(cell, "done");
				if (budget < 0) continue;
				try {
					const value = evaluate(cell.formula ?? "", sheets, own, cellsIn);
					cell.number = value;
					cell.text = String(value);
				} catch (error) {
					if (error instanceof Fault) {
						cell.text = error.message;
						cell.error = true;
					} else if (!(error instanceof Unknown)) throw error;
				}
			}
		}
	}
}
