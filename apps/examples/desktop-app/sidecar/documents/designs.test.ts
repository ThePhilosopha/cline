import { openOfficeZip } from "@cline/core";
import { describe, expect, it } from "vitest";
import {
	appearanceOf,
	applyLook,
	DESIGNS,
	type DesignId,
	documentWords,
	lookOf,
} from "./designs";
import { FIXTURES, numbered, p, r, table, wordFile } from "./fixtures";
import { readWord } from "./word-document";

const ALL = Object.keys(DESIGNS) as DesignId[];
const FONTS = new Set([
	"Georgia",
	"Arial",
	"Verdana",
	"Trebuchet MS",
	"Times New Roman",
	"Courier New",
]);
const read = (data: Buffer, part: string) => openOfficeZip(data).read(part);
const words = (data: Buffer) =>
	readWord(data).blocks.map((block) => block.runs.map((run) => run.text));

function contrastOnWhite(hex: string): number {
	const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((at) => {
		const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	});
	return 1.05 / (0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05);
}

describe("designs", () => {
	for (const [name, build] of Object.entries(FIXTURES)) {
		it(`no design changes a word of ${name}`, () => {
			const data = build();
			const before = readWord(data);
			for (const design of ALL) {
				const next = applyLook(data, { design, accent: 1 });
				expect(documentWords(next)).toBe(documentWords(data));
				expect(words(next)).toEqual(words(data));
				const after = readWord(next);
				expect(after.hidden).toEqual(before.hidden);
				expect(after.blocks.map((block) => block.role)).toEqual(
					before.blocks.map((block) => block.role),
				);
			}
		});
	}

	it("every word includes the hidden parts", () => {
		expect(documentWords(FIXTURES.contract?.() as Buffer)).toContain("Private");
		expect(documentWords(FIXTURES.boxes?.() as Buffer)).toContain(
			"Inside a box",
		);
	});

	it("pictures and tables remain", () => {
		const data = FIXTURES.listing?.() as Buffer;
		const next = applyLook(data, { design: "listing", accent: 0 });
		const pick = (value: Buffer) =>
			readWord(value).blocks.map(({ image, cell }) => ({ image, cell }));
		expect(pick(next)).toEqual(pick(data));
		expect(openOfficeZip(next).bytes("word/media/image1.png")).toEqual(
			openOfficeZip(data).bytes("word/media/image1.png"),
		);
	});

	it("clauses keep their list and level", () => {
		const data = FIXTURES.contract?.() as Buffer;
		const xml = read(
			applyLook(
				data,
				{ design: "agreement", accent: 0 },
				{ 2: "text", 3: "text" },
			),
			"word/document.xml",
		);
		expect(xml).toContain(numbered(2, 0));
		expect(xml).toContain(numbered(2, 1));
	});

	it("coloured Comic Sans text loses its look but keeps bold", () => {
		const next = applyLook(FIXTURES.messy?.() as Buffer, {
			design: "letter",
			accent: 0,
		});
		const xml = read(next, "word/document.xml");
		for (const gone of ["Comic", "FF00FF", "highlight", 'w:sz w:val="60"']) {
			expect(xml).not.toContain(gone);
		}
		expect(xml).toContain('<w:u w:val="single"/>');
		expect(readWord(next).blocks.map((block) => block.runs[0]?.bold)).toEqual([
			true,
			true,
		]);
	});

	it("symbols keep the font that draws them", () => {
		const data = wordFile(
			p(r("\uf0fc", '<w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings"/>')),
		);
		expect(
			read(
				applyLook(data, { design: "report", accent: 0 }),
				"word/document.xml",
			),
		).toContain("Wingdings");
	});

	it("white words on a dark cell stay readable", () => {
		const data = wordFile(
			table([
				[p(r("Dark", '<w:color w:val="FFFFFF"/>')), p(r("B"))],
				[p(r("1")), p(r("2"))],
			]).replace(
				"<w:tcPr/>",
				'<w:tcPr><w:shd w:val="clear" w:fill="000000"/></w:tcPr>',
			),
		);
		const xml = read(
			applyLook(data, { design: "report", accent: 0 }),
			"word/document.xml",
		);
		expect(xml).not.toContain("000000");
		expect(xml).not.toContain('w:color w:val="FFFFFF"');
	});

	it("applying a second design leaves no trace of the first", () => {
		for (const build of Object.values(FIXTURES)) {
			const data = build();
			const direct = applyLook(data, { design: "report", accent: 2 });
			const second = applyLook(
				applyLook(data, { design: "studio", accent: 1 }),
				{ design: "report", accent: 2 },
			);
			for (const part of ["word/document.xml", "word/styles.xml"]) {
				expect(read(second, part)).toBe(read(direct, part));
			}
		}
	});

	it("a list is followed by the space of ordinary text", () => {
		const xml = read(
			applyLook(FIXTURES.listing?.() as Buffer, {
				design: "report",
				accent: 0,
			}),
			"word/document.xml",
		);
		const gap = '<w:spacing w:after="160"/>';
		const paragraph = (text: string) =>
			xml.split("<w:p>").find((part) => part.includes(text));
		expect(paragraph("Two bathrooms")).not.toContain(gap);
		expect(paragraph("Call us")).toContain(gap);
	});

	it("table cells have room around their words", () => {
		expect(
			read(
				applyLook(
					wordFile(
						table([[p(r("A")), p(r("B"))]]).replace(
							"<w:tblPr/>",
							'<w:tblPr><w:tblBorders><w:top w:val="single"/></w:tblBorders><w:tblLook/></w:tblPr>',
						),
					),
					{ design: "report", accent: 0 },
				),
				"word/document.xml",
			),
		).toMatch(/<w:tblCellMar>.*<\/w:tblCellMar><w:tblLook\/>/);
	});

	it("roles from the assistant are used", () => {
		const next = applyLook(
			FIXTURES.plain?.() as Buffer,
			{ design: "briefing", accent: 0 },
			{ 1: "title", 2: "bullets" },
		);
		expect(readWord(next).blocks.map((block) => block.role)).toEqual([
			"title",
			"bullets",
		]);
	});

	it("matching another document uses its heading font", () => {
		const other = FIXTURES.listing?.() as Buffer;
		for (const name of ["plain", "contract"]) {
			const data = FIXTURES[name]?.() as Buffer;
			const next = applyLook(data, { from: other }, { 1: "heading" });
			expect(appearanceOf(next).roles.heading).toMatchObject({
				font: "Verdana",
				color: "AA3300",
			});
			expect(readWord(next).blocks[0]?.role).toBe("heading");
			expect(documentWords(next)).toBe(documentWords(data));
			expect(lookOf(next)).toBeUndefined();
		}
	});

	it("matching a document formatted by hand uses what is seen", () => {
		const other = wordFile(
			p(
				r(
					"A long letter paragraph with its font set by hand",
					'<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:sz w:val="28"/>',
				),
			),
		);
		const next = applyLook(FIXTURES.plain?.() as Buffer, { from: other });
		expect(appearanceOf(next).roles.text).toMatchObject({
			font: "Georgia",
			size: 14,
		});
	});

	it("every accent has at least 4.5:1 on white", () => {
		for (const { accents } of Object.values(DESIGNS)) {
			expect(accents).toHaveLength(4);
			for (const { hex } of accents) {
				expect(contrastOnWhite(hex)).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	it("only allowed fonts appear", () => {
		for (const design of ALL) {
			const next = applyLook(FIXTURES.listing?.() as Buffer, {
				design,
				accent: 0,
			});
			const xml = ["word/styles.xml", "word/document.xml"]
				.map((part) => read(next, part))
				.join("");
			for (const [, font = ""] of xml.matchAll(
				/w:(?:ascii|hAnsi|cs)="([^"]*)"/g,
			)) {
				expect(FONTS).toContain(font);
			}
		}
	});

	it("lookOf returns what was applied", () => {
		const data = FIXTURES.plain?.() as Buffer;
		expect(lookOf(data)).toBeUndefined();
		const once = applyLook(data, { design: "studio", accent: 3 });
		expect(lookOf(once)).toEqual({ design: "studio", accent: 3 });
		expect(lookOf(applyLook(once, { design: "letter", accent: 0 }))).toEqual({
			design: "letter",
			accent: 0,
		});
	});

	it("refuses a design or accent that does not exist", () => {
		const data = FIXTURES.plain?.() as Buffer;
		expect(() =>
			applyLook(data, { design: "neon" as DesignId, accent: 0 }),
		).toThrow("Nimble does not have that design.");
		expect(() => applyLook(data, { design: "letter", accent: 9 })).toThrow(
			"Nimble does not have that design.",
		);
	});
});
