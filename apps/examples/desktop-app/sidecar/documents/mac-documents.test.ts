import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractDocumentText } from "@cline/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appearanceOf, applyLook } from "./designs";
import {
	pagePicture,
	pdfPages,
	savePdf,
	toWordCopy,
	trimCache,
} from "./mac-documents";
import { pageHtml } from "./page-html";
import { createWord, readWord } from "./word-document";

let dir = "";
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), "mac documents 'quoted\" "));
	process.env.CLINE_DATA_DIR = join(dir, "data");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const read = (data: Buffer) =>
	readWord(data).blocks.map((block) => [
		block.role,
		block.runs.map((run) => run.text).join(""),
	]);

describe("toWordCopy", () => {
	it("turns Markdown and plain text into roles", async () => {
		const path = join(dir, "notes.md");
		writeFileSync(
			path,
			"# Plan\n\nFirst line\nsame **paragraph**\n\n## Steps\n- one\n1. two\n> said\n\n| A | B |\n|---|---|\n| 1 | 2 |\n",
		);
		expect(read(await toWordCopy(path)).slice(0, 10)).toEqual([
			["title", "Plan"],
			["text", "First line same paragraph"],
			["heading", "Steps"],
			["bullets", "one"],
			["numbers", "two"],
			["quote", "said"],
			["text", "A"],
			["text", "B"],
			["text", "1"],
			["text", "2"],
		]);
		const plain = join(dir, "notes.txt");
		writeFileSync(plain, "# not a title\nline two\n");
		expect(read(await toWordCopy(plain))).toEqual([
			["text", "# not a title"],
			["text", "line two"],
		]);
	});

	it("the picture cache removes the oldest first", () => {
		const cache = mkdtempSync(join(dir, "cache-"));
		for (const [index, name] of ["old", "middle", "new"].entries()) {
			writeFileSync(join(cache, name), Buffer.alloc(40));
			utimesSync(join(cache, name), 1_000 + index, 1_000 + index);
		}
		trimCache(cache, 90);
		expect(readdirSync(cache).sort()).toEqual(["middle", "new"]);
	});
});

describe.runIf(process.platform === "darwin")("on a Mac", () => {
	it("a long document gives several PDF pages and the same words", async () => {
		const lines = Array.from({ length: 120 }, (_, index) => `Clause${index}x`);
		const data = applyLook(
			createWord(
				lines.map((text) => ({
					role: "text",
					runs: [{ text, bold: false, italic: false }],
				})),
			),
			{ design: "report", accent: 0 },
		);
		const appearance = appearanceOf(data);
		const target = join(dir, "Out 'one\".pdf");
		await savePdf(
			pageHtml(readWord(data), {
				appearance,
				image: () => undefined,
				links: true,
			}),
			target,
			appearance,
		);
		const text = (await extractDocumentText(target)) ?? "";
		for (const line of lines) expect(text).toContain(line);
		const pages = await pdfPages(target, 0, 2);
		expect(pages.total).toBeGreaterThan(2);
		expect(pages.images).toHaveLength(2);
		expect(pages.images[0]).toMatch(/^data:image\/jpeg;base64,/);
		expect((await pdfPages(target, pages.total - 1, 5)).images).toHaveLength(1);
		expect(readdirSync(dir).filter((name) => /partial/.test(name))).toEqual([]);
	}, 60_000);

	it("an old .doc becomes a readable copy", async () => {
		const source = join(dir, "source.txt");
		writeFileSync(source, "Completion date: 14 March\n");
		const old = join(dir, "Old letter.doc");
		execFileSync("/usr/bin/textutil", [
			"-convert",
			"doc",
			"-output",
			old,
			source,
		]);
		expect(read(await toWordCopy(old))[0]).toEqual([
			"text",
			"Completion date: 14 March",
		]);
	}, 60_000);

	it("a page picture is made once and kept", async () => {
		const path = join(dir, "Pictured one.docx");
		writeFileSync(
			path,
			createWord([
				{ role: "title", runs: [{ text: "Hi", bold: false, italic: false }] },
			]),
		);
		const first = await pagePicture(path);
		expect(first && existsSync(first)).toBe(true);
		expect(await pagePicture(path)).toBe(first);
		expect(await pagePicture(join(dir, "missing.docx"))).toBeUndefined();
	}, 60_000);
});
