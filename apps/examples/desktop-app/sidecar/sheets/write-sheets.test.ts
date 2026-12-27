import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOfficeZip, readWorkbook, rewriteOfficeZip } from "@cline/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createSidecarContext } from "../context";
import { refusedFileCall } from "../documents/locate";
import type { LiveSession } from "../types";
import { sheetTools } from "./sheet-tools";
import { analyse, loadSheets } from "./sheets";
import { buildSpreadsheet } from "./write-sheets";

let folder = "";
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), "nimble-write-"));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const save = async (input: unknown) => {
	const tool = sheetTools(
		createSidecarContext(folder),
		() => "s1",
		folder,
	).find((t) => t.name === "save_spreadsheet");
	return (await tool?.execute(input, {
		agentId: "a",
		iteration: 1,
	})) as string;
};

const at = (name: string) => join(folder, name);
const zip = (name: string) => openOfficeZip(readFileSync(at(name)));

/** Cells of one sheet as { A1: "text" or "=formula -> result" }. */
async function cells(name: string, sheet = 0) {
	const book = await readWorkbook(at(name));
	return Object.fromEntries(
		(book.sheets[sheet]?.rows ?? []).flatMap(({ row, cells }) =>
			cells.flatMap((cell, index) =>
				cell
					? [
							[
								`${String.fromCharCode(65 + index)}${row}`,
								cell.formula === undefined
									? cell.shown
									: `=${cell.formula} -> ${cell.shown}`,
							],
						]
					: [],
			),
		),
	);
}

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";

/** A small Excel file made by hand, so its awkward parts can be chosen. */
function xlsx(
	name: string,
	sheets: Record<string, string>,
	{
		after = {},
		parts = {},
		p = "",
	}: {
		after?: Record<string, string>;
		parts?: Record<string, string>;
		p?: string;
	} = {},
) {
	const ns = p ? `xmlns:${p.slice(0, -1)}="${MAIN}"` : `xmlns="${MAIN}"`;
	const names = Object.keys(sheets);
	const file: Record<string, string> = {
		"[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
		"_rels/.rels": `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
		"xl/workbook.xml": `<${p}workbook ${ns} xmlns:r="${R}"><${p}sheets>${names.map((n, i) => `<${p}sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</${p}sheets></${p}workbook>`,
		"xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PKG}">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId9" Type="${R}/styles" Target="styles.xml"/></Relationships>`,
		"xl/styles.xml": `<${p}styleSheet ${ns}><${p}numFmts count="1"><${p}numFmt numFmtId="164" formatCode="&quot;£&quot;#,##0.00"/></${p}numFmts><${p}fonts count="1"><${p}font/></${p}fonts><${p}fills count="1"><${p}fill/></${p}fills><${p}borders count="1"><${p}border/></${p}borders><${p}cellStyleXfs count="1"><${p}xf/></${p}cellStyleXfs><${p}cellXfs count="2"><${p}xf numFmtId="0"/><${p}xf numFmtId="164" applyNumberFormat="1"/></${p}cellXfs></${p}styleSheet>`,
	};
	for (const [i, sheet] of names.entries()) {
		file[`xl/worksheets/sheet${i + 1}.xml`] =
			`<${p}worksheet ${ns} xmlns:r="${R}"><${p}dimension ref="A1:C4"/><${p}sheetData>${sheets[sheet]}</${p}sheetData>${after[sheet] ?? ""}</${p}worksheet>`;
	}
	const empty = Buffer.from(`504b0506${"00".repeat(18)}`, "hex");
	writeFileSync(at(name), rewriteOfficeZip(empty, { ...file, ...parts }));
	return name;
}

const s = (ref: string, text: string) =>
	`<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const n = (ref: string, value: number, style = 0) =>
	`<c r="${ref}" s="${style}"><v>${value}</v></c>`;
const f = (ref: string, formula: string, value?: number) =>
	`<c r="${ref}"><f>${formula}</f>${value === undefined ? "" : `<v>${value}</v>`}</c>`;
const row = (number: number, ...inner: string[]) =>
	`<row r="${number}">${inner.join("")}</row>`;

const FEES = [
	row(1, s("A1", "Agent"), s("B1", "Fee")),
	row(2, s("A2", "Ann"), n("B2", 100, 1)),
	row(3, s("A3", "Ben"), n("B3", 250.5, 1)),
].join("");
const total = { do: "total_row", columns: ["Fee"] };

describe("from a CSV file", () => {
	const CSV = [
		"Agent,Phone,Code,Fee,Rate,Date,Seen,Note,Long",
		'Ann,07700 900123,007,"£1,250",2.5%,2026-01-05,05/01/2026,=cmd|calc,1234567890123456',
		"Ben,+447700900124,12E4,£0.20,3%,2026-02-01,1/2/2026,\"a <b> & 'c'\",12",
	].join("\n");

	it("keeps what each value is, and adds a real total", async () => {
		writeFileSync(at("fees.csv"), CSV);
		const answer = await save({
			path: "Out/fees.xlsx",
			from: "fees.csv",
			changes: [{ do: "total_row", columns: ["Fee"] }],
		});
		expect(answer).toContain("D4 =SUM(D2:D3) = 1250.2");
		const got = await cells("Out/fees.xlsx");
		expect(got).toMatchObject({
			B2: "07700 900123",
			B3: "+447700900124",
			C2: "007",
			C3: "12E4",
			D2: "£1,250",
			D3: "£0.20",
			E2: "2.5%",
			F2: "2026-01-05",
			G2: "05/01/2026",
			H2: "=cmd|calc",
			H3: "a <b> & 'c'",
			I2: "1234567890123456",
			A4: "Total",
			D4: "=SUM(D2:D3) -> £1,250.20",
		});
		// A worked-out figure never loses its pence to a whole-pound format.
		await save({
			path: "comm.xlsx",
			from: "fees.csv",
			changes: [
				{ do: "column", heading: "Commission", formula: "=D{row}*E{row}" },
			],
		});
		expect(await cells("comm.xlsx")).toMatchObject({
			J2: "=D2*E2 -> £31.25",
		});
		expect(zip("comm.xlsx").read("xl/worksheets/sheet1.xml")).toContain(
			'<col min="10" max="10" width="13" customWidth="1"/>',
		);
		const xml = zip("Out/fees.xlsx").read("xl/worksheets/sheet1.xml");
		expect(xml).not.toContain("<f>cmd");
		expect(readFileSync(at("fees.csv"), "utf8")).toBe(CSV);
	});
});

describe("a new sheet from rows", () => {
	it("writes formulas with their results and a column to each row", async () => {
		const answer = await save({
			path: "new.xlsx",
			sheet: "Q1: Fees",
			rows: [
				["Agent", "Fee"],
				["Ann", "£100"],
				["Ben", 50],
				[null, "=SUM(B2:B3)"],
			],
		});
		expect(answer).toContain("new.xlsx");
		expect(await cells("new.xlsx")).toMatchObject({
			B4: "=SUM(B2:B3) -> 150",
		});
		expect(zip("new.xlsx").read("xl/workbook.xml")).toContain('name="Q1 Fees"');
		await save({
			path: "vat.xlsx",
			from: "new.xlsx",
			rows: "",
			changes: '[{"do":"column","heading":"VAT","formula":"B{row}*0.2"}]',
		});
		expect(await cells("vat.xlsx")).toMatchObject({
			C1: "VAT",
			C2: "=B2*0.2 -> £20.00",
			C3: "=B3*0.2 -> 10",
		});
	});

	it("takes a formula written for the first row and fills it down", async () => {
		await save({
			path: "a.xlsx",
			rows: [["Fee"], [10], [20]],
			changes: [{ do: "column", heading: "Double", formula: "=A2*2" }],
		});
		expect(await cells("a.xlsx")).toMatchObject({ B3: "=A3*2 -> 40" });
		await expect(
			save({
				path: "b.xlsx",
				rows: [["Fee"], [10]],
				changes: [{ do: "column", heading: "X", formula: "=Fee*2" }],
			}),
		).rejects.toThrow(/Fee/);
		expect(existsSync(at("b.xlsx"))).toBe(false);
	});

	it("refuses formulas that reach outside the file", async () => {
		for (const value of [
			'=WEBSERVICE("http://x")',
			"=cmd|' /C calc'!A0",
			"=[other.xlsx]Sheet1!A1",
			"=SUM(A1",
		])
			await expect(
				save({ path: "x.xlsx", rows: [["a"], [value]] }),
			).rejects.toThrow();
		expect(existsSync(at("x.xlsx"))).toBe(false);
	});
});

describe("safety", () => {
	it("never writes over a file or outside the folder", async () => {
		writeFileSync(at("here.xlsx"), "mine");
		await expect(save({ path: "here.xlsx", rows: [["a"]] })).rejects.toThrow(
			/already exists/,
		);
		expect(readFileSync(at("here.xlsx"), "utf8")).toBe("mine");
		await expect(save({ path: "../away.xlsx", rows: [["a"]] })).rejects.toThrow(
			/outside/,
		);
		await expect(
			save({ path: "a.xlsx", from: "../../etc/x.csv" }),
		).rejects.toThrow(/outside/);
		await expect(save({ path: "a.csv", rows: [["a"]] })).rejects.toThrow(
			/\.xlsx/,
		);
		await expect(save({ path: "a.xlsx" })).rejects.toThrow();
		await expect(
			save({ path: "a.xlsx", from: "here.xlsx", rows: [["a"]] }),
		).rejects.toThrow();
	});

	it("writes nothing when the conversation has no folder", async () => {
		const ctx = createSidecarContext(folder);
		ctx.liveSessions.set("s1", {
			config: { cwd: "", workspaceRoot: "" },
		} as unknown as LiveSession);
		const tool = sheetTools(ctx, () => "s1", "").find(
			(t) => t.name === "save_spreadsheet",
		);
		const input = { path: "no-folder.xlsx", rows: [["a"]] };
		await expect(
			Promise.resolve(tool?.execute(input, { agentId: "a", iteration: 1 })),
		).rejects.toThrow(/no folder/);
		expect(existsSync("no-folder.xlsx")).toBe(false);
		expect(await refusedFileCall(ctx, "s1", "save_spreadsheet", input)).toMatch(
			/^Not asked.*no folder/,
		);
	});

	it.each([
		["89e1b447-995e-4dfe-95fc-e09631dc0a11-March sales.csv", "March sales"],
		["2026-03 March sales.csv", "2026-03 March sales"],
	])("names the tab of a copy of %s", async (file, tab) => {
		writeFileSync(at(file), "a,b\n1,2\n");
		const { data } = await buildSpreadsheet({ source: at(file), changes: [] });
		expect(openOfficeZip(data).read("xl/workbook.xml")).toContain(
			`name="${tab}"`,
		);
	});

	it.each([
		["macros", { parts: { "xl/vbaProject.bin": "x" } }],
		["pivot", { parts: { "xl/pivotTables/pivotTable1.xml": "<a/>" } }],
		["signature", { parts: { "_xmlsignatures/sig1.xml": "<a/>" } }],
		["protected", { after: { Fees: '<sheetProtection sheet="1"/>' } }],
	])("refuses a file with %s", async (_name, options) => {
		xlsx("in.xlsx", { Fees: FEES }, options);
		await expect(
			save({ path: "out.xlsx", from: "in.xlsx", changes: [total] }),
		).rejects.toThrow();
		expect(existsSync(at("out.xlsx"))).toBe(false);
	});

	it("refuses a password protected file", async () => {
		writeFileSync(at("locked.xlsx"), Buffer.from("d0cf11e0a1b11ae1", "hex"));
		await expect(
			save({ path: "out.xlsx", from: "locked.xlsx" }),
		).rejects.toThrow(/password/);
	});

	it("refuses to write into a merged or array cell", async () => {
		xlsx(
			"in.xlsx",
			{
				Fees: `${FEES}${row(5, '<c r="A5"><f t="array" ref="A5:B5">B2:C2</f><v>1</v></c>')}`,
			},
			{
				after: {
					Fees: '<mergeCells count="1"><mergeCell ref="D1:E1"/></mergeCells>',
				},
			},
		);
		for (const cell of ["E1", "B5"])
			await expect(
				save({
					path: "out.xlsx",
					from: "in.xlsx",
					changes: [{ do: "cell", cell, value: 1 }],
				}),
			).rejects.toThrow();
	});
});

describe("from an Excel file", () => {
	it("adds a total in the column's format and keeps everything else", async () => {
		xlsx("in.xlsx", {
			Fees: FEES,
			Summary: row(1, f("A1", "Fees!B2*2", 200), f("B1", "Fees!B3", 250.5)),
		});
		const before = readFileSync(at("in.xlsx"));
		await save({ path: "out.xlsx", from: "in.xlsx", changes: [total] });
		expect(readFileSync(at("in.xlsx"))).toEqual(before);
		expect(await cells("out.xlsx")).toMatchObject({
			A4: "Total",
			B4: "=SUM(B2:B3) -> £350.50",
		});
		// The sheet nothing changed in is the same bytes.
		expect(zip("out.xlsx").bytes("xl/worksheets/sheet2.xml")).toEqual(
			zip("in.xlsx").bytes("xl/worksheets/sheet2.xml"),
		);
		expect(zip("out.xlsx").read("xl/worksheets/sheet1.xml")).toContain(
			'ref="A1:C4"',
		);
		expect(zip("out.xlsx").read("xl/workbook.xml")).toContain(
			'fullCalcOnLoad="1"',
		);
	});

	it("drops a stored result a change can reach, and only that", async () => {
		xlsx("in.xlsx", {
			Fees: FEES,
			Other: row(
				1,
				f("A1", "Fees!B2*2", 200),
				f("B1", "IF(Fees!B2&gt;1,1,2)", 1),
				f("C1", "IF(Fees!B3&gt;1,1,2)", 1),
				f("D1", "Rate*2", 8),
			),
		});
		await save({
			path: "out.xlsx",
			from: "in.xlsx",
			changes: [{ do: "cell", cell: "B2", value: 500 }],
		});
		expect(await cells("out.xlsx", 1)).toEqual({
			A1: "=Fees!B2*2 -> 1000",
			B1: "=IF(Fees!B2>1,1,2) -> ",
			C1: "=IF(Fees!B3>1,1,2) -> 1",
			D1: "=Rate*2 -> ",
		});
		// Keeps the look of the cell it replaced.
		expect((await cells("out.xlsx")).B2).toBe("£500.00");
	});

	it("keeps filled-down formulas when the first one is overwritten", async () => {
		xlsx(
			"in.xlsx",
			{
				Fees: [
					row(1, s("A1", "Fee"), s("B1", "Tax")),
					row(
						2,
						n("A2", 10),
						'<c r="B2"><f t="shared" ref="B2:B3" si="0">A2*0.2</f><v>2</v></c>',
					),
					row(3, n("A3", 20), '<c r="B3"><f t="shared" si="0"/><v>4</v></c>'),
				].join(""),
			},
			{
				parts: {
					"xl/calcChain.xml": `<calcChain xmlns="${MAIN}"><c r="B2" i="1"/><c r="B3"/></calcChain>`,
				},
			},
		);
		await save({
			path: "out.xlsx",
			from: "in.xlsx",
			changes: [{ do: "cell", cell: "B2", value: "none" }],
		});
		expect(await cells("out.xlsx")).toMatchObject({
			B2: "none",
			B3: "=A3*0.2 -> 4",
		});
		expect(zip("out.xlsx").names).not.toContain("xl/calcChain.xml");
	});

	it("writes into a total row that is there rather than adding another", async () => {
		xlsx("in.xlsx", {
			Fees: `${FEES}${row(5, s("A5", "Total"), n("B5", 1, 1))}${row(7, s("A7", "Checked by Ann"))}`,
		});
		await save({ path: "out.xlsx", from: "in.xlsx", changes: [total] });
		const got = await cells("out.xlsx");
		expect(got.B5).toBe("=SUM(B2:B3) -> £350.50");
		expect(got.A4).toBeUndefined();
		expect(got.A7).toBe("Checked by Ann");
	});

	it("refuses when there is no safe place or a total would count twice", async () => {
		for (const [index, sheet] of [
			`${FEES}${row(4, s("A4", "Prepared by Ann"))}`,
			`${FEES}${row(4, s("A4", "Subtotal"), n("B4", 350))}${row(5, s("A5", "Cat"), n("B5", 1))}`,
			`${FEES}${row(4, s("A4", ""))}${row(6, s("A6", "VAT rate"), n("B6", 20))}`,
		].entries()) {
			xlsx(`${index}.xlsx`, { Fees: sheet });
			await expect(
				save({ path: "out.xlsx", from: `${index}.xlsx`, changes: [total] }),
			).rejects.toThrow();
		}
		xlsx("whole.xlsx", {
			Fees: FEES,
			Sum: row(1, f("A1", "SUM(Fees!B:B)", 350.5)),
		});
		await expect(
			save({ path: "out.xlsx", from: "whole.xlsx", changes: [total] }),
		).rejects.toThrow(/twice/);
		expect(existsSync(at("out.xlsx"))).toBe(false);
	});

	it("handles a prefixed file with empty rows and cells", async () => {
		const prefixed = [
			'<x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>Fee</x:t></x:is></x:c></x:row>',
			'<x:row r="2"><x:c r="A2"><x:v>5</x:v></x:c></x:row>',
			'<x:row r="3"/>',
		].join("");
		xlsx("in.xlsx", { Fees: prefixed }, { p: "x:" });
		await save({
			path: "out.xlsx",
			from: "in.xlsx",
			changes: [{ do: "total_row", columns: "A" }],
		});
		expect(await cells("out.xlsx")).toMatchObject({
			A3: "=SUM(A2:A2) -> 5",
		});
		expect(zip("out.xlsx").read("xl/worksheets/sheet1.xml")).toContain(
			'<x:row r="3"><x:c r="A3"',
		);
	});

	it("widens a table and its filter to take a new column", async () => {
		xlsx(
			"in.xlsx",
			{ Fees: FEES },
			{
				after: {
					Fees: '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
				},
				parts: {
					"xl/worksheets/_rels/sheet1.xml.rels": `<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${R}/table" Target="../tables/table1.xml"/></Relationships>`,
					"xl/tables/table1.xml": `<table xmlns="${MAIN}" id="1" name="T" displayName="T" ref="A1:B3"><autoFilter ref="A1:B3"/><tableColumns count="2"><tableColumn id="1" name="Agent"/><tableColumn id="2" name="Fee"/></tableColumns></table>`,
				},
			},
		);
		await save({
			path: "out.xlsx",
			from: "in.xlsx",
			changes: [{ do: "column", heading: "VAT", formula: "=B{row}*0.2" }],
		});
		const table = zip("out.xlsx").read("xl/tables/table1.xml");
		expect(table).toContain('ref="A1:C3"><autoFilter ref="A1:C3"/>');
		expect(table).toContain('<tableColumns count="3">');
		expect(table).toContain('<tableColumn id="3" name="VAT"/>');
		await expect(
			save({
				path: "no.xlsx",
				from: "in.xlsx",
				changes: [{ do: "cell", cell: "A1", value: "Name" }],
			}),
		).rejects.toThrow(/table/);
	});
});

// Twenty times this is what made building quadratic; the limit is generous.
it("builds and extends a long sheet quickly", { timeout: 20_000 }, async () => {
	const rows = [
		["Price", "Fee"],
		...Array.from({ length: 20_000 }, (_, i) => [i, `=A${i + 2}*0.2`]),
	];
	await save({ path: "long.xlsx", rows });
	await save({
		path: "more.xlsx",
		from: "long.xlsx",
		changes: [
			{ do: "column", heading: "VAT", formula: "=B{row}*0.2" },
			{ do: "total_row", columns: ["VAT"] },
		],
	});
	expect(existsSync(at("more.xlsx"))).toBe(true);
});

describe("reading formulas with no saved result", () => {
	it("works out what it can and says what it cannot", async () => {
		xlsx("in.xlsx", {
			Fees: [
				row(1, s("A1", "Fee"), s("B1", "Tax"), s("C1", "Band")),
				row(
					2,
					n("A2", 10),
					'<c r="B2"><f t="shared" ref="B2:B3" si="0">A2*0.2</f></c>',
					f("C2", "IF(A2&gt;1,1,2)"),
				),
				row(
					3,
					n("A3", 20),
					'<c r="B3"><f t="shared" si="0"/></c>',
					f("C3", "A3*1", 99),
				),
			].join(""),
		});
		const book = await loadSheets(at("in.xlsx"));
		expect(
			analyse(book, { figures: [{ do: "sum", column: "Tax" }] }),
		).toContain("6");
		const answer = analyse(book, { figures: [{ do: "sum", column: "Band" }] });
		expect(answer).toContain("99");
		expect(answer).toContain('no figure saved in "Band" (row 2)');
	});
});
