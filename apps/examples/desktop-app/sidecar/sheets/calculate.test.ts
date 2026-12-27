import { describe, expect, it } from "vitest";
import {
	affected,
	type CalcSheet,
	calculate,
	cellKey,
	columnNumber,
	shiftFormula,
} from "./calculate";
import { analyse } from "./sheets";

/** 5 is a number, "x" is words, "=A1" a formula to work out. */
function sheet(
	name: string,
	cells: Record<string, number | string>,
): CalcSheet {
	const out: CalcSheet = { name, cells: new Map() };
	for (const [at, value] of Object.entries(cells)) {
		const [, column = "", row = ""] = /^([A-Z]+)(\d+)$/.exec(at) ?? [];
		out.cells.set(
			cellKey(Number(row), columnNumber(column)),
			typeof value === "number"
				? { text: String(value), number: value }
				: value.startsWith("=")
					? { text: "", formula: value.slice(1), compute: true }
					: { text: value },
		);
	}
	return out;
}

/** What a formula in Z1 comes to; undefined when it cannot be worked out. */
function work(formula: string, cells: Record<string, number | string> = {}) {
	const one = sheet("Sheet1", { ...cells, Z1: formula });
	calculate([one, sheet("Other sheet", { A1: 7 })]);
	const result = one.cells.get(cellKey(1, 25));
	return result?.text === "" ? undefined : (result?.number ?? result?.text);
}

const DATA = { A1: 10, A2: "words", A3: "20", A5: 2 };

describe("calculate", () => {
	it.each([
		["=SUM(A1:A5)", 12],
		["=AVERAGE(A1:A5)", 6],
		["=MIN(A1:A5)", 2],
		["=MAX(A:A)", 10],
		["=COUNT(A1:A5)", 2],
		["=sum($A$1,A5,3)", 15],
		["=A1+A4", 10],
		["=-A5*3+10%", -5.9],
		["=(A1+A5)/4", 3],
		["=ROUND(2.675,2)", 2.68],
		["=ROUND(-2.5,0)", -3],
		["=ROUND(1234,-2)", 1200],
		["=0.1+0.2", 0.3],
		["='Other sheet'!A1*2", 14],
		["=SUM('Other sheet'!A1:A3)", 7],
		["=A1/0", "#DIV/0!"],
		["=SUM(A1,A1/0)", "#DIV/0!"],
		["=A2+1", "#VALUE!"],
		["=AVERAGE(A2)", "#DIV/0!"],
		["=MIN(A2)", 0],
	])("%s is %s", (formula, expected) => {
		expect(work(formula, DATA)).toBe(expected);
	});

	it.each([
		"=2^2",
		"=IF(A1>1,1,2)",
		'="a"&A1',
		"=Rate*2",
		"=Table1[Fee]",
		"=A3+1",
		"=SUM(B1:B2)",
		"=B1+1",
		"=Missing!A1",
		"=SUM(A1",
		"=1+",
		"=SUM()",
	])("will not guess at %s", (formula) => {
		expect(work(formula, { ...DATA, B1: "2026-01-05" })).toBeUndefined();
	});

	it("gives up on a circle and follows a long running total", () => {
		expect(work("=A1+1", { A1: "=Z1" })).toBeUndefined();
		const cells: Record<string, number | string> = { A1: 1 };
		for (let row = 2; row <= 20_000; row++) cells[`A${row}`] = `=A${row - 1}+1`;
		expect(work("=A20000", cells)).toBe(20_000);
	});

	it("adds thousands of pence without rounding noise", () => {
		const cells: Record<string, number> = {};
		let pence = 0;
		let seed = 1;
		for (let row = 1; row <= 4000; row++) {
			// Unordered amounts, the same every run.
			seed = (seed * 48_271) % 2_147_483_647;
			const fee = (100_000 + (seed % 400_000)) / 100;
			cells[`A${row}`] = fee;
			pence += Math.round(fee * 100);
		}
		expect(work("=SUM(A1:A4000)", cells)).toBe(pence / 100);
		expect(work("=AVERAGE(A1:A4000)", cells)).toBe(
			Number((pence / 100 / 4000).toPrecision(15)),
		);
		const one: CalcSheet = sheet("S", cells);
		const fees = analyse(
			{
				truncated: false,
				sheets: [
					{
						name: "S",
						rows: [
							{ row: 1, cells: [{ text: "Fee", shown: "Fee" }] },
							...[...one.cells.values()].map((cell, i) => ({
								row: i + 2,
								cells: [{ ...cell, shown: cell.text }],
							})),
						],
					},
				],
			},
			{ figures: [{ do: "sum", column: "Fee" }] },
		);
		expect(fees.split("\n")[1]).toBe(String(pence / 100));
	});

	it("moves a filled-down formula, leaving fixed parts", () => {
		expect(shiftFormula("A2*$B$1+SUM(C$1:C2)+LOG10(D2)", 2, 1)).toBe(
			"B4*$B$1+SUM(D$1:D4)+LOG10(E4)",
		);
		expect(shiftFormula("\"A1\"&'A1 tab'!A1", 1, 0)).toBe("\"A1\"&'A1 tab'!A2");
	});

	it("knows which figures a change can reach", () => {
		const one = sheet("S", {
			A1: 1,
			B1: "=A1*2",
			C1: "=SUM(B1:B3)",
			D1: "=E1",
			F1: "=Rate",
			G1: '=INDIRECT("A1")',
		});
		const reached = affected([one], [new Set([cellKey(1, 0)])]);
		expect([...(reached[0] ?? [])].sort((a, b) => a - b)).toEqual(
			[1, 2, 5, 6].map((column) => cellKey(1, column)),
		);
	});
});
