import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openOfficeZip } from "@cline/core";
import { describe, expect, it } from "vitest";
import { appearanceOf, applyLook } from "./designs";
import { p, r, wordFile } from "./fixtures";
import { toWordCopy } from "./mac-documents";
import { pageHtml } from "./page-html";
import { changeWord, createWord, readWord, WordFile } from "./word-document";

const main = (data: Buffer) =>
	openOfficeZip(data).read("word/document.xml") ?? "";
const html = (data: Buffer) =>
	pageHtml(readWord(data), {
		appearance: appearanceOf(data),
		image: () => undefined,
		links: true,
	});
const shown = (data: Buffer) =>
	readWord(data).blocks.map(({ runs }) => runs.map((x) => x.text).join(""));
const inFolder = async (work: (dir: string) => unknown) => {
	const dir = mkdtempSync(join(tmpdir(), "nimble-fix-"));
	try {
		await work(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
};

describe("the page says what Word says", () => {
	const data = wordFile(
		[
			p(`${r("900", "<w:strike/>")}${r(" 950")}`),
			p(`${r("m")}${r("2", '<w:vertAlign w:val="superscript"/>')}`),
			p(`${r("H")}${r("2", '<w:vertAlign w:val="subscript"/>')}`),
			p(r("Signed", '<w:u w:val="single"/>')),
			p(`${r("Offer")}${r(" accept 450,000", "<w:vanish/>")}`),
			p("<w:r><w:t>020</w:t><w:noBreakHyphen/><w:t>7946</w:t></w:r>"),
			p(
				'<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x</m:t></m:r></m:oMath>',
			),
			p("<w:r><w:object/></w:r>"),
		].join(""),
	);

	it("keeps strike, raised, lowered and underlined words", () => {
		const page = html(data);
		for (const look of ["s", "sup", "sub", "u"]) {
			expect(page).toContain(`class="${look}"`);
		}
	});

	it("leaves hidden words out, keeps them in the file, and says so", () => {
		expect(html(data)).not.toContain("450,000");
		expect(new WordFile(data).hidden()).toContain("hidden text");
		const next = changeWord(data, [
			{
				do: "text",
				id: 5,
				runs: [{ text: "Bid", bold: false, italic: false, from: 0 }],
			},
		]);
		expect(main(next)).toContain("accept 450,000");
	});

	it("keeps a hyphen that must not break", () => {
		expect(shown(data)[5]).toBe("020\u2011" + "7946");
	});

	it("names equations and embedded objects as not shown", () => {
		expect(new WordFile(data).hidden()).toEqual(
			expect.arrayContaining(["an equation", "an embedded object"]),
		);
	});
});

it("deleting the words of a cell leaves it a paragraph", () => {
	const cell = (inner: string) =>
		`<w:tbl><w:tblPr/><w:tblGrid/><w:tr><w:tc><w:tcPr/>${inner}</w:tc></w:tr></w:tbl>`;
	for (const inner of [
		`${p(r("Gone"))}<w:bookmarkEnd w:id="1"/>`,
		`<w:sdt><w:sdtContent>${p(r("Gone"))}</w:sdtContent></w:sdt>`,
	]) {
		const next = changeWord(wordFile(cell(inner)), [{ do: "delete", id: 1 }]);
		expect(main(next)).not.toContain("Gone");
		expect(main(next)).toMatch(/<w:tc>[\s\S]*<w:p[ >/][\s\S]*<\/w:tc>/);
	}
});

it("a new paragraph does not carry someone's deletion mark", () => {
	const data = wordFile(
		p(r("Old"), undefined, '<w:rPr><w:del w:id="9" w:author="Bob"/></w:rPr>'),
	);
	const next = changeWord(data, [
		{
			do: "insert",
			after: 1,
			role: "text",
			runs: [{ text: "New", bold: false, italic: false }],
		},
	]);
	expect(main(next).match(/w:author="Bob"/g)).toHaveLength(1);
});

it("marks in a table cell become bold and links, not asterisks", () => {
	const data = createWord([
		{
			rows: [
				["Room", "Plan"],
				["**Kitchen**", "[see](https://example.com)"],
			],
		},
	]);
	const { blocks } = readWord(data);
	expect(blocks[2]?.runs).toMatchObject([{ text: "Kitchen", bold: true }]);
	expect(blocks[3]?.runs).toMatchObject([
		{ text: "see", link: "https://example.com" },
	]);
});

it("a long document is printed whole", () => {
	const data = createWord(
		Array.from({ length: 5_003 }, (_, index) => ({
			role: "text" as const,
			runs: [{ text: `line ${index}`, bold: false, italic: false }],
		})),
	);
	expect(html(data)).toContain("line 5002");
}, 60_000);

it.runIf(process.platform === "darwin")(
	"matching another document writes XML that can be read",
	async () => {
		const mine = wordFile(p(r("Mine"), "Clause"), {
			parts: {
				"word/styles.xml": `<?xml version="1.0"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:style w:type="paragraph" w:customStyle="1" w:styleId="Clause"><w:name w:val="Clause"/><w:rPr><w14:ligatures w14:val="standard"/></w:rPr></w:style></w:styles>`,
			},
		});
		const other = wordFile(p(r("Other")), {
			parts: {
				"word/styles.xml": `<?xml version="1.0"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Smith &amp; Co Sans" w:hAnsi="Smith &amp; Co Sans"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
			},
		});
		const next = applyLook(mine, { from: other });
		await inFolder((dir) => {
			const zip = openOfficeZip(next);
			for (const [index, name] of zip.names
				.filter((part) => part.endsWith(".xml"))
				.entries()) {
				const path = join(dir, `${index}.xml`);
				writeFileSync(path, zip.read(name) ?? "");
				const said = execFileSync("sh", [
					"-c",
					`xmllint --noout '${path}' 2>&1`,
				]);
				expect(said.toString(), name).toBe("");
			}
		});
	},
);

it.runIf(process.platform === "darwin")(
	"a text file in an older encoding keeps its characters",
	async () => {
		await inFolder(async (dir) => {
			const words = "Price \u00a3450,000 caf\u00e9";
			const files: [string, Buffer][] = [
				["old.txt", Buffer.from(words, "latin1")],
				["wide.txt", Buffer.from(`\ufeff${words}`, "utf16le")],
				["new.md", Buffer.from(`\ufeff${words}`, "utf8")],
			];
			for (const [name, content] of files) {
				writeFileSync(join(dir, name), content);
				expect(shown(await toWordCopy(join(dir, name))), name).toEqual([words]);
			}
		});
	},
);
