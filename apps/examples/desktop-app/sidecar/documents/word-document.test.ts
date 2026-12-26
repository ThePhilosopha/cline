import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOfficeZip } from "@cline/core";
import { describe, expect, it } from "vitest";
import { FIXTURES, numbered, p, r, table, wordFile } from "./fixtures";
import {
	type Block,
	type Change,
	changeWord,
	createWord,
	plainRuns,
	type Run,
	readWord,
} from "./word-document";

const text = (block: Block | undefined) =>
	block?.runs.map((run) => run.text).join("");
const texts = (data: Buffer) => readWord(data).blocks.map(text);
const run = (value: string, more: Partial<Run> = {}): Run => ({
	text: value,
	bold: false,
	italic: false,
	...more,
});
const main = (data: Buffer) => openOfficeZip(data).read("word/document.xml");

describe("readWord", () => {
	it("reads title, headings, lists, table cells and a picture", () => {
		const { blocks, hidden, fingerprint } = readWord(FIXTURES.listing());
		expect(blocks.map((block) => [block.id, block.role, text(block)])).toEqual([
			[1, "title", "14 Harbour Lane"],
			[2, "heading", "Rooms"],
			[3, "text", "A bright kitchen with sea views and a garden."],
			[4, "subheading", "Ground floor"],
			[5, "bullets", "Two bathrooms"],
			[6, "bullets", "Garage"],
			[7, "numbers", "Call us"],
			[8, "text", ""],
			[9, "text", "Room"],
			[10, "text", "Size"],
			[11, "text", "Kitchen"],
			[12, "text", "4 x 3 m"],
			[13, "text", "Offers & viewings <by appointment> 👍🏽"],
		]);
		expect(blocks[2]?.runs[3]).toEqual({
			text: "sea views",
			bold: false,
			italic: false,
			link: "https://example.com/a?b=1&c=2",
			from: 3,
		});
		expect(blocks[7]?.image).toEqual({
			part: "word/media/image1.png",
			width: 200,
			height: 100,
			description: "Front of the house",
		});
		expect(blocks[11]?.cell).toMatchObject({ table: 1, row: 2, column: 2 });
		expect(hidden).toEqual([]);
		expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
	});

	it("a paragraph inside a text box does not shift numbering and is reported as hidden", () => {
		const { blocks, hidden } = readWord(FIXTURES.boxes());
		expect(blocks.slice(0, 3).map(text)).toEqual([
			"Before",
			"",
			"After the box",
		]);
		expect(blocks[1]?.locked).toBe("special");
		expect(hidden).toEqual(["a text box"]);
	});

	it("tracked changes and fields are locked, and hidden parts are named", () => {
		const data = FIXTURES.contract();
		const { blocks, hidden } = readWord(data);
		expect(blocks.map((block) => block.locked)).toEqual([
			undefined,
			undefined,
			undefined,
			"tracked-changes",
			"field",
			undefined,
		]);
		expect(text(blocks[3])).toBe("Rent is 950");
		expect(text(blocks[4])).toBe("1 May");
		expect(hidden).toEqual(["a header", "footnotes"]);
		for (const change of [
			{ do: "text", id: 4, runs: [run("x")] },
			{ do: "delete", id: 5 },
		] satisfies Change[]) {
			expect(() => changeWord(data, [change])).toThrow(
				"This part can only be changed in Word.",
			);
		}
	});

	it("list numbers read as they do in Word", () => {
		const data = wordFile(
			[
				p(r("One"), "Clause"),
				p(r("One one"), undefined, numbered(2, 1)),
				p(r("One two"), undefined, numbered(2, 1)),
				p(r("Between")),
				p(r("Two"), "Clause"),
				p(r("Two one"), undefined, numbered(2, 1)),
				p(r("Dot"), undefined, numbered(1)),
			].join(""),
		);
		expect(
			readWord(data).blocks.map(({ marker, level }) => [marker, level]),
		).toEqual([
			["1.", 0],
			["1.1", 1],
			["1.2", 1],
			[undefined, undefined],
			["2.", 0],
			["2.1", 1],
			["•", 0],
		]);
	});

	it("bold from a character style counts as bold", () => {
		expect(readWord(FIXTURES.messy()).blocks[1]?.runs[0]?.bold).toBe(true);
	});

	it("refuses a file that is not a Word document", () => {
		expect(() =>
			readWord(wordFile("", { parts: { "word/document.xml": "<a/>" } })),
		).toThrow(/could not be opened/);
		expect(() =>
			readWord(
				wordFile("", {
					parts: { "word/document.xml": "<!DOCTYPE a><w:document/>" },
				}),
			),
		).toThrow(/could not be opened/);
	});
});

describe("changeWord", () => {
	it("changing one word keeps bold, link and colour on the others", () => {
		const data = FIXTURES.listing();
		const runs = readWord(data).blocks[2]?.runs ?? [];
		const next = changeWord(data, [
			{
				do: "text",
				id: 3,
				runs: runs.map((item) =>
					item.from === 2 ? { ...item, text: " lounge with " } : item,
				),
			},
		]);
		expect(readWord(next).blocks[2]?.runs).toEqual([
			run("A ", { from: 0 }),
			run("bright", { bold: true, from: 1 }),
			run(" lounge with ", { from: 2 }),
			run("sea views", { link: "https://example.com/a?b=1&c=2", from: 3 }),
			run(" and a garden.", { from: 4 }),
		]);
		expect(main(next)).toBe(
			main(data).replace(" kitchen with ", " lounge with "),
		);
	});

	it("bold, italic and links can be turned on and off", () => {
		const data = FIXTURES.listing();
		const next = changeWord(data, [
			{
				do: "text",
				id: 3,
				runs: [
					run("bright", { from: 1 }),
					run(" new", { bold: true, italic: true }),
					run(" plain", { from: 3 }),
					run(" site", { link: "https://nimble.example/" }),
					run(" bad", { link: "javascript:alert(1)" }),
				],
			},
		]);
		expect(readWord(next).blocks[2]?.runs).toEqual([
			run("bright", { from: 0 }),
			run(" new", { bold: true, italic: true, from: 1 }),
			run(" plain", { from: 2 }),
			run(" site", { link: "https://nimble.example/", from: 3 }),
			run(" bad", { from: 4 }),
		]);
		expect(main(next)).not.toContain("javascript");
	});

	it("a nested table keeps both tables", () => {
		const data = FIXTURES.boxes();
		const before = readWord(data).blocks;
		expect(
			before.slice(3).map((block) => [text(block), block.cell?.table]),
		).toEqual([
			["Outer", 1],
			["Inner", 2],
			["Outer end", 1],
			["Beside", 1],
			["Last", undefined],
		]);
		const next = changeWord(data, [
			{ do: "text", id: 5, runs: [run("Inner two")] },
		]);
		expect(texts(next)).toEqual(
			before.map((block) => (block.id === 5 ? "Inner two" : text(block))),
		);
		expect(readWord(next).blocks.map((block) => block.cell)).toEqual(
			before.map((block) => block.cell),
		);
	});

	it("delete and insert in one call use the original numbers", () => {
		const next = changeWord(FIXTURES.listing(), [
			{ do: "delete", id: 1 },
			{ do: "insert", after: 5, role: "bullets", runs: [run("Attic")] },
			{ do: "insert", after: 5, role: "bullets", runs: [run("Cellar")] },
			{ do: "delete", id: 6 },
			{ do: "insert", after: 0, role: "title", runs: [run("New name")] },
		]);
		const { blocks } = readWord(next);
		expect(
			blocks.slice(0, 8).map((block) => [block.role, text(block)]),
		).toEqual([
			["title", "New name"],
			["heading", "Rooms"],
			["text", "A bright kitchen with sea views and a garden."],
			["subheading", "Ground floor"],
			["bullets", "Two bathrooms"],
			["bullets", "Attic"],
			["bullets", "Cellar"],
			["numbers", "Call us"],
		]);
		expect(() =>
			changeWord(FIXTURES.listing(), [{ do: "delete", id: 99 }]),
		).toThrow("Paragraph 99 is not in this document.");
	});

	it("the last paragraph of a cell, and one between two tables, is emptied instead of removed", () => {
		const grid = table([[p(r("Only"))]]);
		const data = wordFile(`${grid}${p(r("Gap"))}${grid}${p(r("End"))}`);
		const next = changeWord(data, [
			{ do: "delete", id: 1 },
			{ do: "delete", id: 2 },
		]);
		expect(texts(next)).toEqual(["", "", "Only", "End"]);
	});

	it("untouched parts are byte-identical", () => {
		const data = FIXTURES.contract();
		const next = changeWord(data, [
			{ do: "text", id: 6, runs: [run("Signed today")] },
		]);
		const [before, after] = [openOfficeZip(data), openOfficeZip(next)];
		expect(after.names).toEqual(before.names);
		for (const name of before.names) {
			if (name !== "word/document.xml") {
				expect(after.bytes(name)).toEqual(before.bytes(name));
			}
		}
		expect(main(next)).toBe(main(data).replace("Signed", "Signed today"));
	});

	it("characters such as & < and emoji survive", () => {
		const value = 'Tom & Jerry <b> "quoted"\tnext\nline 👍🏽 é]]>';
		const next = changeWord(FIXTURES.plain(), [
			{ do: "text", id: 1, runs: [run(`${value}\u0001\ud800`)] },
		]);
		expect(texts(next)[0]).toBe(value);
	});

	it("an emptied paragraph keeps its look for new words", () => {
		const emptied = changeWord(FIXTURES.messy(), [
			{ do: "text", id: 1, runs: [] },
		]);
		const next = changeWord(emptied, [
			{ do: "text", id: 1, runs: [run("Again", { bold: true })] },
		]);
		expect(texts(next)[0]).toBe("Again");
		expect(main(next)).toMatch(/Comic Sans MS[\s\S]*Again/);
	});

	it("roles can change, and a new numbered list starts from one", () => {
		const data = FIXTURES.listing();
		const next = changeWord(data, [
			{ do: "role", id: 13, role: "numbers" },
			{ do: "role", id: 5, role: "text" },
			{ do: "role", id: 2, role: "quote" },
		]);
		const roles = readWord(next).blocks.map((block) => block.role);
		expect([roles[12], roles[4], roles[1]]).toEqual([
			"numbers",
			"text",
			"quote",
		]);
		expect(openOfficeZip(next).read("word/numbering.xml")).toContain(
			"startOverride",
		);
	});

	it("a clause keeps its number when a neighbour is added", () => {
		const data = FIXTURES.contract();
		const next = changeWord(data, [
			{ do: "insert", after: 3, role: "numbers", runs: [run("on time")] },
		]);
		expect(main(next).split(numbered(2, 1)).length).toBe(3);
	});

	it("a file without styles or numbering parts gains them only when needed", () => {
		const data = FIXTURES.plain();
		const names = (value: Buffer) => openOfficeZip(value).names;
		expect(
			names(changeWord(data, [{ do: "text", id: 1, runs: [run("Uno")] }])),
		).toEqual(names(data));
		const next = changeWord(data, [
			{ do: "role", id: 1, role: "heading" },
			{ do: "role", id: 2, role: "bullets" },
		]);
		expect(names(next)).toContain("word/styles.xml");
		expect(names(next)).toContain("word/numbering.xml");
		expect(openOfficeZip(next).read("[Content_Types].xml")).toContain(
			"/word/numbering.xml",
		);
		expect(readWord(next).blocks.map((block) => block.role)).toEqual([
			"heading",
			"bullets",
		]);
	});
});

describe("createWord", () => {
	const blocks = [
		{ role: "title" as const, runs: [run("Survey & notes")] },
		{ role: "heading" as const, runs: [run("Findings")] },
		{
			role: "text" as const,
			runs: plainRuns(
				"The **roof** is *sound*. See [us](https://a.example/b).",
			),
		},
		{ role: "numbers" as const, runs: [run("First")] },
		{ role: "bullets" as const, runs: [run("Damp")] },
		{ rows: [["Room", "State"], ["Hall", "Good"], ["Loft"]] },
		{ role: "quote" as const, runs: [run("Lovely")] },
	];

	it("a created file reads back with the same words, roles and table", () => {
		const { blocks: read } = readWord(createWord(blocks));
		expect(read.map((block) => [block.role, text(block)])).toEqual([
			["title", "Survey & notes"],
			["heading", "Findings"],
			["text", "The roof is sound. See us."],
			["numbers", "First"],
			["bullets", "Damp"],
			["text", "Room"],
			["text", "State"],
			["text", "Hall"],
			["text", "Good"],
			["text", "Loft"],
			["text", ""],
			["text", ""],
			["quote", "Lovely"],
		]);
		expect(
			read[2]?.runs.map((item) => [item.bold, item.italic, item.link]),
		).toEqual([
			[false, false, undefined],
			[true, false, undefined],
			[false, false, undefined],
			[false, true, undefined],
			[false, false, undefined],
			[false, false, "https://a.example/b"],
			[false, false, undefined],
		]);
		expect(read[8]?.cell).toMatchObject({ table: 1, row: 2, column: 2 });
	});

	it.runIf(process.platform === "darwin")(
		"another reader finds the same words",
		() => {
			const dir = mkdtempSync(join(tmpdir(), "word-"));
			try {
				const path = join(dir, "made.docx");
				writeFileSync(path, createWord(blocks));
				const output = execFileSync("/usr/bin/textutil", [
					"-convert",
					"txt",
					"-stdout",
					path,
				]).toString();
				for (const word of ["Survey & notes", "roof", "Damp", "Loft"]) {
					expect(output).toContain(word);
				}
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);
});

describe("plainRuns", () => {
	it("leaves ordinary asterisks and unsafe links alone", () => {
		expect(plainRuns("5 * 3 * 2 \\*x\\*")).toEqual([run("5 * 3 * 2 *x*")]);
		expect(plainRuns("***both***")).toEqual([
			run("both", { bold: true, italic: true }),
		]);
		expect(plainRuns("[x](javascript:y)")).toEqual([run("[x](javascript:y)")]);
		expect(plainRuns("")).toEqual([]);
	});
});
