import { rewriteOfficeZip } from "@cline/core";

/** Small Word files for tests, built as text so they can be read here. */

const EMPTY_ZIP = Buffer.from(`504b0506${"00".repeat(18)}`, "hex");
const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NAMESPACES = `xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"`;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** A one-pixel picture. */
export const PIXEL = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

export const p = (inner: string, style?: string, extra = "") =>
	`<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${extra}</w:pPr>${inner}</w:p>`;
export const r = (text: string, properties = "") =>
	`<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
export const numbered = (id: number, level = 0) =>
	`<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`;
export const table = (rows: string[][]) =>
	`<w:tbl><w:tblPr/><w:tblGrid/>${rows
		.map(
			(cells) =>
				`<w:tr>${cells.map((cell) => `<w:tc><w:tcPr/>${cell}</w:tc>`).join("")}</w:tr>`,
		)
		.join("")}</w:tbl>`;
export const picture = (description = "Front of the house") =>
	`<w:r><w:drawing><wp:inline><wp:extent cx="1905000" cy="952500"/><wp:docPr id="1" name="Picture" descr="${description}"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdPic"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
export const textBox = (text: string) =>
	`<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>${p(r(text))}</w:txbxContent></wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>${p(r(text))}</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;

const STYLES = `${HEAD}<w:styles ${NAMESPACES}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/><w:basedOn w:val="Standard"/></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/><w:rPr><w:rFonts w:ascii="Verdana" w:hAnsi="Verdana"/><w:b/><w:color w:val="AA3300"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="berschrift2"><w:name w:val="heading 2"/><w:basedOn w:val="Standard"/></w:style><w:style w:type="paragraph" w:customStyle="1" w:styleId="Clause"><w:name w:val="Clause"/><w:basedOn w:val="Standard"/><w:pPr><w:numPr><w:numId w:val="2"/></w:numPr></w:pPr></w:style><w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style></w:styles>`;
const NUMBERING = `${HEAD}<w:numbering ${NAMESPACES}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;

export function wordFile(
	body: string,
	options: { plain?: boolean; parts?: Record<string, string | Buffer> } = {},
): Buffer {
	const extra = Object.keys(options.parts ?? {})
		.filter((name) => /^word\/\w+\.xml$/.test(name))
		.map(
			(name, index) =>
				`<Relationship Id="rIdX${index}" Type="${R}/${name.slice(5).replace(/\d*\.xml$/, "")}" Target="${name.slice(5)}"/>`,
		)
		.join("");
	return rewriteOfficeZip(EMPTY_ZIP, {
		"[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${options.plain ? "" : '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>'}</Types>`,
		"_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`,
		"word/_rels/document.xml.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${options.plain ? "" : `<Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/numbering" Target="numbering.xml"/>`}<Relationship Id="rIdPic" Type="${R}/image" Target="media/image1.png"/><Relationship Id="rIdLink" Type="${R}/hyperlink" Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"/>${extra}</Relationships>`,
		"word/document.xml": `${HEAD}<w:document ${NAMESPACES}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
		"word/media/image1.png": PIXEL,
		...(options.plain
			? {}
			: { "word/styles.xml": STYLES, "word/numbering.xml": NUMBERING }),
		...options.parts,
	});
}

const link = (inner: string) =>
	`<w:hyperlink r:id="rIdLink" w:history="1">${inner}</w:hyperlink>`;
const wrap = (tag: string, inner: string) =>
	`<w:${tag} ${NAMESPACES}>${inner}</w:${tag}>`;

export const FIXTURES: Record<string, () => Buffer> = {
	listing: () =>
		wordFile(
			[
				p(r("14 Harbour Lane"), "Titel"),
				p(r("Rooms"), "berschrift1"),
				p(
					`${r("A ")}${r("bright", "<w:b/>")}${r(" kitchen with ")}${link(r("sea views", '<w:color w:val="0000FF"/><w:u w:val="single"/>'))}${r(" and a garden.")}`,
				),
				p(r("Ground floor"), "berschrift2"),
				p(r("Two bathrooms"), undefined, numbered(1)),
				p(r("Garage"), undefined, numbered(1)),
				p(r("Call us"), undefined, numbered(2)),
				p(picture()),
				table([
					[p(r("Room")), p(r("Size"))],
					[p(r("Kitchen")), p(r("4 x 3 m"))],
				]),
				p(r("Offers &amp; viewings &lt;by appointment&gt; 👍🏽")),
			].join(""),
		),
	contract: () =>
		wordFile(
			[
				p(r("Agreement"), "Titel"),
				p(r("The parties agree"), "Clause"),
				p(r("to pay the rent"), "Clause", numbered(2, 1)),
				p(
					`${r("Rent is ")}<w:del w:id="1" w:author="A"><w:r><w:delText>900</w:delText></w:r></w:del><w:ins w:id="2" w:author="A">${r("950")}</w:ins>`,
				),
				p(
					'<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>DATE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1 May</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
				),
				p(r("Signed")),
			].join(""),
			{
				parts: {
					"word/header1.xml": wrap("hdr", p(r("Private"))),
					"word/footnotes.xml": wrap(
						"footnotes",
						`<w:footnote w:id="1">${p(r("See schedule"))}</w:footnote>`,
					),
				},
			},
		),
	boxes: () =>
		wordFile(
			[
				p(r("Before")),
				p(textBox("Inside a box")),
				p(r("After the box")),
				table([
					[
						`${p(r("Outer"))}${table([[p(r("Inner"))]])}${p(r("Outer end"))}`,
						p(r("Beside")),
					],
				]),
				p(r("Last")),
			].join(""),
		),
	messy: () =>
		wordFile(
			[
				p(
					r(
						"Big sale",
						'<w:rFonts w:ascii="Comic Sans MS" w:hAnsi="Comic Sans MS"/><w:b/><w:color w:val="FF00FF"/><w:sz w:val="60"/><w:highlight w:val="yellow"/><w:u w:val="single"/>',
					),
					undefined,
					'<w:spacing w:before="900"/><w:jc w:val="center"/>',
				),
				p(r("Strong words", '<w:rStyle w:val="Strong"/>')),
			].join(""),
		),
	plain: () => wordFile(`${p(r("One"))}${p(r("Two"))}`, { plain: true }),
};
