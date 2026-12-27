import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSidecarContext } from "../context";
import { sheetTools } from "./sheet-tools";
import { analyse, check, loadSheets, viewSheets } from "./sheets";

let folder = "";
const save = (name: string, content: string | Buffer) => {
	const path = join(folder, name);
	writeFileSync(path, content);
	return path;
};
beforeAll(() => {
	folder = mkdtempSync(join(tmpdir(), "nimble-sheets-"));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const SALES = [
	"Sales report",
	"Region,Agent,Fee,Date",
	'North,Ann,"£1,250.10",2026-01-05',
	"South,Ben,0.20,2026-02-01",
	"North,Cat,100,2026-03-09",
	"South,Dan,n/a,2026-03-10",
	'Total,,"1,350.30",',
].join("\r\n");

describe("loadSheets", () => {
	it("reads quoted commas, line breaks and semicolon files", async () => {
		const comma = await loadSheets(save("a.csv", '﻿a,b\n"x, ""y""\nz",2\n'));
		expect(
			comma.sheets[0]?.rows.map(({ cells }) => cells.map((c) => c?.text)),
		).toEqual([
			["a", "b"],
			['x, "y"\nz', "2"],
		]);
		const semicolon = await loadSheets(save("b.csv", "a;b\n1,5;2\n"));
		expect(semicolon.sheets[0]?.rows[1]?.cells[0]?.number).toBe(1.5);
	});

	it("reads an older Windows file without mangling the pound sign", async () => {
		const book = await loadSheets(
			save("c.csv", Buffer.from("Fee\n\xa3900\n", "latin1")),
		);
		expect(book.sheets[0]?.rows[1]?.cells[0]).toMatchObject({
			text: "£900",
			number: 900,
		});
	});
});

describe("viewSheets", () => {
	it("draws only the start of a long sheet and counts the rest", async () => {
		const long = `a,b\n${"1\n".repeat(1200)}`;
		const [sheet] = viewSheets(await loadSheets(save("long.csv", long))).sheets;
		expect(sheet?.rows).toHaveLength(1000);
		expect(sheet?.hidden).toBe(201);
		expect(sheet?.rows[1]?.cells).toEqual([{ shown: "1" }, null]);
	});
});

describe("analyse", () => {
	it("totals by group without the total row, and says what it used", async () => {
		const answer = analyse(await loadSheets(save("s.csv", SALES)), {
			groupBy: ["Region"],
			figures: [{ do: "sum", column: "fee" }, { do: "count" }],
		});
		expect(answer).toContain("Region\tsum of Fee\tcount");
		expect(answer).toContain("North\t1350.1\t2");
		expect(answer).toContain("South\t0.2\t2");
		expect(answer).toContain("Used 4 rows: 3-6.");
		expect(answer).toContain("Left out total rows: 7.");
		expect(answer).toContain('1 value in "Fee" is not a number (row 6).');
	});

	it("sorts groups, adds an overall line and refuses an unknown sort", async () => {
		const book = await loadSheets(save("s.csv", SALES));
		const question = {
			groupBy: ["Agent"],
			figures: [{ do: "sum" as const, column: "Fee" }],
		};
		expect(
			analyse(book, {
				...question,
				sortBy: "sum of Fee",
				descending: true,
			}),
		).toContain("Ann\t1250.1\nCat\t100\nBen\t0.2\nDan\tnone\nAll rows\t1350.3");
		expect(() => analyse(book, { ...question, sortBy: "sum_Fee" })).toThrow(
			'Cannot sort by "sum_Fee". Use one of: Agent, sum of Fee.',
		);
	});

	it("shows every row of a short sheet the first time", async () => {
		const twelve = `n\n${Array.from({ length: 12 }, (_, i) => i + 1).join("\n")}`;
		const answer = analyse(await loadSheets(save("n.csv", twelve)), {});
		expect(answer).toContain("13\t12");
	});

	it("filters, then finds the median and latest date", async () => {
		const answer = analyse(await loadSheets(save("s.csv", SALES)), {
			where: [{ column: "Region", is: "equals", value: "north" }],
			figures: [
				{ do: "median", column: "Fee" },
				{ do: "max", column: "Date" },
			],
		});
		expect(answer).toContain("675.05\t2026-03-09");
		expect(answer).toContain("Used 2 rows: 3, 5.");
	});

	it("lists the matching rows, largest first", async () => {
		const answer = analyse(await loadSheets(save("s.csv", SALES)), {
			where: [{ column: "Fee", is: "over", value: "50" }],
			sortBy: "Fee",
			descending: true,
		});
		expect(answer).toContain(
			"row\tRegion\tAgent\tFee\tDate\n3\tNorth\tAnn\t£1,250.10\t2026-01-05\n5\tNorth\tCat\t100\t2026-03-09",
		);
	});

	it("describes the file when asked nothing in particular", async () => {
		const answer = analyse(await loadSheets(save("s.csv", SALES)), {});
		expect(answer).toContain(
			'Sheet "s" has 4 rows under the headings in row 2',
		);
		expect(answer).toContain("Columns: Region, Agent, Fee, Date");
	});

	it("names the columns when one is misspelt", async () => {
		const book = await loadSheets(save("s.csv", SALES));
		expect(() =>
			analyse(book, { figures: [{ do: "sum", column: "Price" }] }),
		).toThrow('There is no column "Price". Columns: Region, Agent, Fee, Date.');
	});

	it("will not total a file it could not finish reading", () => {
		expect(() => analyse({ sheets: [], truncated: true }, {})).toThrow(
			/too long/,
		);
	});
});

describe("the assistant's tools", () => {
	const use = async (name: string, input: unknown) => {
		const tool = sheetTools(
			createSidecarContext(folder),
			() => "s1",
			folder,
		).find((t) => t.name === name);
		return (await tool?.execute(input, {
			agentId: "a",
			iteration: 1,
		})) as string;
	};

	it("answer from a file in the folder and refuse one outside it", async () => {
		save("s.csv", SALES);
		expect(
			await use("analyse_spreadsheet", {
				path: "s.csv",
				figures: [{ do: "sum", column: "Fee" }],
			}),
		).toContain("1350.3");
		expect(await use("check_spreadsheet", { path: "s.csv" })).toContain(
			"No problems found",
		);
		// Seen from a small model: the list arrives as text.
		expect(
			await use("analyse_spreadsheet", {
				path: "s.csv",
				groupBy: '["Region"]>',
			}),
		).toContain("Region\tcount");
		expect(await use("check_spreadsheet", { path: "s.csv" })).not.toContain(
			"the original",
		);
		await expect(
			use("analyse_spreadsheet", { path: "../../etc/hosts.csv" }),
		).rejects.toThrow();
	});
});

describe("check", () => {
	const cell = (number: number, formula?: string) => ({
		text: String(number),
		number,
		shown: String(number),
		formula,
	});
	const word = (text: string) => ({ text, shown: text });

	it("finds errors, typed-over formulas and numbers kept as text", () => {
		const rows = [
			[word("Price"), word("Tax")],
			[cell(10), cell(2, "A2*0.2")],
			[cell(20), cell(4, "A3*0.2")],
			[cell(30), cell(6, "A4*0.2")],
			[word("40"), cell(9)],
			[cell(50), { ...word("#REF!"), formula: "A9", error: true as const }],
		];
		const found = check({
			truncated: false,
			sheets: [
				{
					name: "Fees",
					rows: rows.map((cells, index) => ({ row: index + 1, cells })),
				},
			],
		});
		expect(found).toContain("Formula errors: B6 (#REF! from =A9)");
		expect(found).toContain("Nimble does not change the original");
		expect(found).toContain("Typed numbers in a column of formulas: B5");
		expect(found).toContain("Numbers stored as text: A5");
	});

	it("says so when nothing is wrong", async () => {
		expect(check(await loadSheets(save("d.csv", "a,b\n1,2\n")))).toContain(
			"No problems found",
		);
	});
});
