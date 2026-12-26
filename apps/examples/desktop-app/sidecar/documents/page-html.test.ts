import { describe, expect, it } from "vitest";
import { appearanceOf, applyLook } from "./designs";
import { FIXTURES, PIXEL, p, r, wordFile } from "./fixtures";
import { pageHtml } from "./page-html";
import { changeWord, readWord } from "./word-document";

const show = (
	data: Buffer,
	options: Partial<Parameters<typeof pageHtml>[1]> = {},
) =>
	pageHtml(readWord(data), {
		appearance: appearanceOf(data),
		image: () => PIXEL,
		...options,
	});
const listing = () => FIXTURES.listing?.() as Buffer;

describe("pageHtml", () => {
	it("text that looks like a tag is escaped", () => {
		const data = changeWord(listing(), [
			{
				do: "text",
				id: 1,
				runs: [
					{
						text: "<img src=x onerror=alert(1)>\"'&",
						bold: false,
						italic: false,
					},
				],
			},
		]);
		const html = show(data);
		expect(html).not.toContain("<img src=x");
		expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
	});

	it("a font name cannot leave its style", () => {
		const html = show(
			wordFile(
				p(
					r(
						"x",
						'<w:rFonts w:ascii="a&quot;}&lt;/style&gt;&lt;script&gt;alert(1)"/>',
					),
				),
			),
		);
		expect(html).not.toContain("<script");
		expect(html.match(/<\/style>/g)).toHaveLength(1);
	});

	it("a javascript: link has no address", () => {
		const data = wordFile(
			p(`<w:hyperlink r:id="bad">${r("press me")}</w:hyperlink>`),
			{
				parts: {
					"word/_rels/document.xml.rels":
						'<Relationships><Relationship Id="bad" Type="x/hyperlink" Target="javascript:alert(1)" TargetMode="External"/></Relationships>',
				},
			},
		);
		for (const links of [true, false]) {
			const html = show(data, { links });
			expect(html).toContain("press me");
			expect(html).not.toContain("javascript");
			expect(html).not.toContain("href");
		}
	});

	it("links are active only when asked for", () => {
		expect(show(listing())).not.toContain("href");
		expect(show(listing(), { links: true })).toContain(
			'href="https://example.com/a?b=1&amp;c=2"',
		);
	});

	it("an unknown picture type shows its description", () => {
		expect(show(listing())).toContain('src="data:image/png;base64,');
		const html = show(listing(), {
			image: () => Buffer.from("<svg onload=alert(1)>"),
		});
		expect(html).not.toContain("<img");
		expect(html).toContain("Front of the house");
	});

	it("block and run numbers match readWord", () => {
		for (const build of Object.values(FIXTURES)) {
			const { blocks } = readWord(build());
			const html = show(build());
			const numbers = [...html.matchAll(/data-block="(\d+)"/g)].map((match) =>
				Number(match[1]),
			);
			expect(numbers).toEqual(blocks.map((block) => block.id));
			expect([...html.matchAll(/data-run="/g)]).toHaveLength(
				blocks.reduce((sum, block) => sum + block.runs.length, 0),
			);
		}
	});

	it("a table inside a table stays inside its cell", () => {
		const html = show(FIXTURES.boxes?.() as Buffer);
		expect(html).toMatch(
			/<td[^>]*>.*Outer<.*<table>.*Inner<.*<\/table>.*Outer end.*<\/td><td[^>]*>.*Beside.*<\/td><\/tr><\/table>/,
		);
	});

	it("uses the look of the file", () => {
		const html = show(applyLook(listing(), { design: "letter", accent: 1 }));
		expect(html).toContain("Georgia");
		expect(html).toContain("#7A1F3D");
	});

	it("the last item of a list is followed by more space", () => {
		const html = show(listing());
		expect(html).toMatch(/class="numbers end" data-block="7"/);
		expect(html).toMatch(/class="bullets" data-block="6"/);
	});

	it("says when a very long document is cut", () => {
		const html = show(wordFile(p(r("x")).repeat(5_001)));
		expect(html).toContain("Only the first 5,000 paragraphs are shown here.");
		expect(html).not.toContain('data-block="5001"');
	});
});
