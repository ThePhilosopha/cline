import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { type AgentTool, createTool } from "@cline/shared";
import { z } from "zod/v4";
import {
	EXISTS,
	locateFile,
	locateNew,
	locateSource,
} from "../documents/locate";
import type { SidecarContext } from "../types";
import { analyse, check, loadSheets } from "./sheets";
import { buildSpreadsheet } from "./write-sheets";

const file = {
	path: z.string().min(1).describe("The .xlsx or .csv file"),
	sheet: z.string().optional().describe("Sheet name, when there are several"),
};

const analyseInput = z.object({
	...file,
	headerRow: z
		.number()
		.int()
		.min(1)
		.optional()
		.describe("Row holding the column headings, if it was guessed wrongly"),
	where: z
		.array(
			z.object({
				column: z.string(),
				is: z.enum([
					"equals",
					"not",
					"over",
					"under",
					"at_least",
					"at_most",
					"contains",
					"blank",
					"not_blank",
				]),
				value: z.string().optional().describe("Dates as YYYY-MM-DD"),
			}),
		)
		.optional()
		.describe("Only rows that meet all of these"),
	groupBy: z
		.preprocess(
			// Small models sometimes send the list as text.
			(value) =>
				typeof value === "string"
					? (value.match(/"[^"]+"/g)?.map((name) => name.slice(1, -1)) ?? [
							value,
						])
					: value,
			z.array(z.string()).max(2),
		)
		.optional(),
	figures: z
		.array(
			z.object({
				do: z.enum(["sum", "average", "median", "min", "max", "count"]),
				column: z.string().optional(),
			}),
		)
		.optional(),
	sortBy: z.string().optional().describe("A column or a figure heading"),
	descending: z.boolean().optional(),
	limit: z.number().int().min(1).max(200).optional(),
	includeTotals: z.boolean().optional(),
});

const checkInput = z.object(file);

const given = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const saveInput = z.object({
	path: z
		.string()
		.min(1)
		.describe(
			"Only the file name, ending in .xlsx; it is saved in this conversation's folder. Must not exist yet",
		),
	from: z
		.string()
		.optional()
		.describe("An .xlsx or .csv file to copy. Give this or rows, not both"),
	sheet: z
		.string()
		.optional()
		.describe("Sheet to change, or the name of a new sheet"),
	rows: z
		.array(z.array(given))
		.optional()
		.describe(
			'For a brand-new sheet: rows of values, first row headings. A string starting "=" is a formula',
		),
	changes: z
		.array(
			z.object({
				do: z.enum(["cell", "total_row", "column"]),
				cell: z.string().optional().describe('For cell, such as "C5"'),
				value: given
					.optional()
					.describe('For cell. A string starting "=" is a formula'),
				columns: z
					.array(z.string())
					.optional()
					.describe("For total_row: headings or letters to add up"),
				label: z.string().optional().describe('For total_row, else "Total"'),
				heading: z.string().optional().describe("For column: its heading"),
				formula: z
					.string()
					.optional()
					.describe(
						'For column: formula with {row} for the row number, such as "=B{row}*0.2"',
					),
			}),
		)
		.max(200)
		.optional()
		.describe("Made in order"),
});

/** Small models send lists as text, one thing without its list, and blanks. */
function loose(raw: unknown): unknown {
	if (!raw || typeof raw !== "object") return raw;
	const parsed = (value: unknown) => {
		if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return value;
		try {
			return JSON.parse(value);
		} catch {
			return value;
		}
	};
	const input = Object.fromEntries(
		Object.entries(raw).filter(([, value]) => value !== "" && value !== null),
	);
	if (input.rows !== undefined) input.rows = parsed(input.rows);
	if (input.changes !== undefined) {
		const list = parsed(input.changes);
		input.changes = (Array.isArray(list) ? list : [list]).map((change) => {
			if (!change || typeof change !== "object") return change;
			const next = { ...change };
			if (next.do === "total") next.do = "total_row";
			const columns = parsed(next.columns ?? next.column);
			if (typeof columns === "string") next.columns = columns.split(/\s*,\s*/);
			else if (columns !== undefined) next.columns = columns;
			return next;
		});
	}
	return input;
}

/** The assistant's tools for spreadsheets. Only save_spreadsheet writes. */
export function sheetTools(
	ctx: SidecarContext,
	sessionId: () => string,
	cwd: string,
): AgentTool[] {
	const open = async (given: string) => {
		const { target } = await locateFile(ctx, sessionId(), cwd, given, true);
		if (!existsSync(target))
			throw new Error("There is no file with that name.");
		return loadSheets(target);
	};
	return [
		createTool({
			name: "analyse_spreadsheet",
			description:
				"Exact figures from an Excel or CSV file: filter, group, sum, average, median, lowest, highest, count. Always use it for any number; never add up yourself. Call it with only the path first to see the columns. The figures are exact, so do not ask again to check them; one call with groupBy also gives the overall line. Say which rows the answer used. When a chart helps, write a ```mermaid block with xychart-beta (bar or line) or pie using these figures.",
			inputSchema: z.toJSONSchema(analyseInput),
			executionMode: "parallel",
			execute: async (raw: unknown) => {
				const { path, ...question } = analyseInput.parse(raw);
				return analyse(await open(path), question);
			},
		}),
		createTool({
			name: "check_spreadsheet",
			description:
				"Look for mistakes in an Excel or CSV file: formula errors, numbers stored as text, typed numbers in a column of formulas. Name the cells to the person.",
			inputSchema: z.toJSONSchema(checkInput),
			executionMode: "parallel",
			execute: async (raw: unknown) => {
				const { path, sheet } = checkInput.parse(raw);
				return check(await open(path), sheet);
			},
		}),
		createTool({
			name: "save_spreadsheet",
			description:
				"Make a new Excel (.xlsx) file, or a changed copy of an .xlsx or .csv file, with real formulas. Always use this for making or changing any Excel file; never write a script or Python. To change or convert an existing file give it as from and list only the changes; never retype its rows. changes: cell (set one cell), total_row (add up columns under the data), column (a new column with a formula on every row). The original is never altered. The answer gives the totals, so do not read the new file to check them.",
			inputSchema: z.toJSONSchema(saveInput),
			executionMode: "sequential",
			retryable: false,
			maxRetries: 0,
			execute: async (raw: unknown) => {
				const {
					path,
					from,
					sheet,
					rows,
					changes = [],
				} = saveInput.parse(loose(raw));
				if (!/\.xlsx$/i.test(path)) {
					throw new Error("The file name must end in .xlsx.");
				}
				if ((from === undefined) === (rows === undefined)) {
					throw new Error(
						"Give either from, to copy a file, or rows, for a new one.",
					);
				}
				const target = await locateNew(ctx, sessionId(), cwd, path);
				const source =
					from === undefined
						? undefined
						: await locateSource(ctx, sessionId(), cwd, from);
				const { data, report } = await buildSpreadsheet({
					source,
					sheet,
					rows,
					changes,
				});
				mkdirSync(dirname(target), { recursive: true });
				try {
					writeFileSync(target, data, { flag: "wx" });
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
					throw new Error(EXISTS);
				}
				return [`Saved ${basename(target)}.`, ...report].join("\n");
			},
		}),
	] as AgentTool[];
}
