import { existsSync } from "node:fs";
import { type AgentTool, createTool } from "@cline/shared";
import { z } from "zod/v4";
import { locateFile } from "../documents/document-tools";
import type { SidecarContext } from "../types";
import { analyse, check, loadSheets } from "./sheets";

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

/** The assistant's tools for spreadsheets. Both only read. */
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
	] as AgentTool[];
}
