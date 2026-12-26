import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadUserFileContent } from "../runtime/host/local/user-files";
import { extractDocumentText, readWorkbook } from "./document-text";

function zip(parts: Record<string, string>): Buffer {
	const files: Buffer[] = [];
	const directory: Buffer[] = [];
	let offset = 0;
	for (const [name, content] of Object.entries(parts)) {
		const data = deflateRawSync(content);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(8, 8);
		local.writeUInt16LE(name.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(8, 10);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		files.push(local, Buffer.from(name), data);
		directory.push(central, Buffer.from(name));
		offset += 30 + name.length + data.length;
	}
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Object.keys(parts).length, 10);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...files, ...directory, end]);
}

describe("extractDocumentText", () => {
	let dir = "";
	const save = (name: string, content: Buffer | string) => {
		const path = join(dir, name);
		writeFileSync(path, content);
		return path;
	};
	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "document-text-"));
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	it("reads Word paragraphs, tables and footnotes", async () => {
		const path = save(
			"lease.docx",
			zip({
				"word/document.xml":
					'<w:document><w:p><w:r><w:t>Rent &amp; deposit</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t xml:space="preserve">Flat 2 </w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>&#163;900</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:instrText>PAGE</w:instrText></w:document>',
				"word/footnotes.xml":
					"<w:footnotes><w:p><w:r><w:t>Per month</w:t></w:r></w:p></w:footnotes>",
			}),
		);
		expect(await loadUserFileContent(path)).toBe(
			"Rent & deposit\nFlat 2  | £900 |\n\n[footnotes]\nPer month",
		);
	});

	it("reads spreadsheet sheets in order, keeping columns and dates", async () => {
		const path = save(
			"sales.xlsx",
			zip({
				"xl/workbook.xml":
					'<workbook><sheets><sheet name="Sales" sheetId="2" r:id="rId9"/><sheet name="Notes" sheetId="1" r:id="rId1"/></sheets></workbook>',
				"xl/_rels/workbook.xml.rels":
					'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
				"xl/sharedStrings.xml":
					"<sst><si><t>Date</t></si><si><r><t>Pr</t></r><r><t>ice</t></r></si></sst>",
				"xl/styles.xml":
					'<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
				"xl/worksheets/sheet1.xml":
					'<worksheet><row r="1"><c r="A1" t="inlineStr"><is><t>Hi</t></is></c></row></worksheet>',
				"xl/worksheets/sheet2.xml":
					'<worksheet><cols><col min="1"/></cols><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="1"/><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="A3" s="1"><v>46380</v></c><c r="C3"><f>1+1</f><v>250000</v></c></row></worksheet>',
			}),
		);
		expect(await extractDocumentText(path)).toBe(
			"[Sheet: Sales] (row number, then columns from A)\n1\tDate\t\tPrice\n3\t2026-12-24\t\t250000\n\n[Sheet: Notes] (row number, then columns from A)\n1\tHi",
		);
	});

	it("reads a workbook with formulas, errors and how numbers are shown", async () => {
		const path = save(
			"figures.xlsx",
			zip({
				"xl/workbook.xml":
					'<workbook><sheets><sheet name="Fees" sheetId="1" r:id="rId1"/></sheets></workbook>',
				"xl/_rels/workbook.xml.rels":
					'<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
				"xl/styles.xml":
					'<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;£&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="9"/></cellXfs></styleSheet>',
				"xl/worksheets/sheet1.xml":
					'<worksheet><row r="2"><c r="A2" s="1"><v>1234.5</v></c><c r="B2" s="2"><v>0.25</v></c><c r="C2"><f t="shared" si="0" ref="C2:C3">A2*B2</f><v>308.625</v></c></row><row r="3"><c r="A3"><v>0.30000000000000004</v></c><c r="B3" t="e"><f>1/0</f><v>#DIV/0!</v></c><c r="C3"><f t="shared" si="0"/></c></row></worksheet>',
			}),
		);
		expect(await readWorkbook(path)).toEqual({
			truncated: false,
			sheets: [
				{
					name: "Fees",
					rows: [
						{
							row: 2,
							cells: [
								{ text: "1234.5", number: 1234.5, shown: "£1,234.50" },
								{ text: "0.25", number: 0.25, shown: "25%" },
								{
									text: "308.625",
									number: 308.625,
									shown: "308.625",
									formula: "A2*B2",
								},
							],
						},
						{
							row: 3,
							cells: [
								{
									text: "0.30000000000000004",
									number: 0.30000000000000004,
									shown: "0.3",
								},
								{
									text: "#DIV/0!",
									shown: "#DIV/0!",
									formula: "1/0",
									error: true,
								},
								{ text: "", shown: "", formula: "as in C2" },
							],
						},
					],
				},
			],
		});
		// The text the assistant reads has not changed.
		expect(await extractDocumentText(path)).toBe(
			"[Sheet: Fees] (row number, then columns from A)\n2\t1234.5\t0.25\t308.625\n3\t0.30000000000000004\t#DIV/0!",
		);
	});

	it("reads slides in presentation order", async () => {
		const path = save(
			"pitch.pptx",
			zip({
				"ppt/presentation.xml":
					'<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>',
				"ppt/_rels/presentation.xml.rels":
					'<Relationships><Relationship Id="rId2" Target="slides/slide1.xml"/><Relationship Id="rId3" Target="slides/slide2.xml"/></Relationships>',
				"ppt/slides/slide1.xml":
					"<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>",
				"ppt/slides/slide2.xml":
					"<p:sld><a:p><a:r><a:t>First</a:t></a:r></a:p></p:sld>",
			}),
		);
		expect(await extractDocumentText(path)).toBe(
			"[Slide 1]\nFirst\n\n[Slide 2]\nSecond",
		);
	});

	it("explains a damaged or locked document and leaves other files alone", async () => {
		await expect(extractDocumentText(save("bad.docx", "nope"))).rejects.toThrow(
			/damaged or password protected/,
		);
		expect(await extractDocumentText(save("notes.txt", "hi"))).toBeUndefined();
	});

	it.runIf(process.platform === "darwin")(
		"reads documents produced by real macOS tools",
		async () => {
			const text = save("source.txt", "Completion date: 14 March\n");
			for (const format of ["docx", "doc", "rtf", "odt"]) {
				const path = join(dir, `real.${format}`);
				execFileSync("/usr/bin/textutil", [
					"-convert",
					format,
					"-output",
					path,
					text,
				]);
				expect(await extractDocumentText(path)).toBe(
					"Completion date: 14 March",
				);
			}
			const pdf = save(
				"real.pdf",
				execFileSync("/usr/sbin/cupsfilter", [text], {
					stdio: ["ignore", "pipe", "ignore"],
				}),
			);
			expect(await extractDocumentText(pdf)).toBe(
				"[Page 1]\nCompletion date: 14 March",
			);
		},
		30_000,
	);
});
