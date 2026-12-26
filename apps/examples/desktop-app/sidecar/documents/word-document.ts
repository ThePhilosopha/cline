import { createHash } from "node:crypto";
import { posix } from "node:path";
import { openOfficeZip, rewriteOfficeZip } from "@cline/core";
import {
	attr,
	child,
	clone,
	DAMAGED,
	descendants,
	element,
	elements,
	encodeXml,
	fragment,
	parseXml,
	textOf,
	writeXml,
	type XmlNode,
} from "./xml";

export type Role =
	| "title"
	| "heading"
	| "subheading"
	| "text"
	| "bullets"
	| "numbers"
	| "quote";
export const ROLES: readonly Role[] = [
	"title",
	"heading",
	"subheading",
	"text",
	"bullets",
	"numbers",
	"quote",
];
/** `from` is the run this text came from, whose look it keeps. */
export type Run = {
	text: string;
	bold: boolean;
	italic: boolean;
	link?: string;
	from?: number;
	/** Looks the page shows but cannot set: struck, raised, lowered, underlined. */
	marks?: ("s" | "sup" | "sub" | "u")[];
};
export type Block = {
	/** Position in reading order, from 1. */
	id: number;
	role: Role;
	runs: Run[];
	/** The number or bullet Word shows before the words, and how deep it is. */
	marker?: string;
	level?: number;
	cell?: { table: number; row: number; column: number; span?: number };
	image?: { part: string; width: number; height: number; description: string };
	locked?: "tracked-changes" | "field" | "special";
};
export type Change =
	| { do: "text"; id: number; runs: Run[] }
	| { do: "role"; id: number; role: Role }
	| { do: "insert"; after: number; role: Role; runs: Run[] }
	| { do: "delete"; id: number };
/** The first row of a table is its heading row. */
export type NewBlock = { role: Role; runs: Run[] } | { rows: string[][] };
export type WordDocument = {
	blocks: Block[];
	hidden: string[];
	fingerprint: string;
};

const LOCKED = "This part can only be changed in Word.";
export const RELATIONSHIPS =
	"http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_PART =
	"application/vnd.openxmlformats-officedocument.wordprocessingml";
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const EMU_PER_PIXEL = 9525;

/** Word's own names. Style ids are translated in some languages; names are not. */
export const ROLE_STYLES: Record<Role, { id: string; name: string }> = {
	title: { id: "Title", name: "Title" },
	heading: { id: "Heading1", name: "heading 1" },
	subheading: { id: "Heading2", name: "heading 2" },
	text: { id: "Normal", name: "Normal" },
	bullets: { id: "ListBullet", name: "List Bullet" },
	numbers: { id: "ListNumber", name: "List Number" },
	quote: { id: "Quote", name: "Quote" },
};
/** Used only when a document has no style of its own for a role. */
export const BASIC_LOOK: Record<Role, string> = {
	title:
		'<w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:sz w:val="52"/></w:rPr>',
	heading:
		'<w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr>',
	subheading:
		'<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/></w:rPr>',
	text: "",
	bullets: '<w:pPr><w:ind w:left="567" w:hanging="283"/></w:pPr>',
	numbers: '<w:pPr><w:ind w:left="567" w:hanging="283"/></w:pPr>',
	quote:
		'<w:pPr><w:ind w:left="567" w:right="567"/></w:pPr><w:rPr><w:i/></w:rPr>',
};

/** Word expects the settings of a run or paragraph in this order. */
const RUN_ORDER =
	"rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang eastAsianLayout specVanish oMath rPrChange".split(
		" ",
	);
const PARAGRAPH_ORDER =
	"pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange".split(
		" ",
	);

export function removeProperty(properties: XmlNode, ...names: string[]): void {
	properties.children = properties.children.filter(
		(item) => typeof item === "string" || !names.includes(item.name.slice(2)),
	);
}

export function setProperty(properties: XmlNode, value: XmlNode): void {
	const order = properties.name === "w:pPr" ? PARAGRAPH_ORDER : RUN_ORDER;
	const rank = (node: XmlNode) => order.indexOf(node.name.slice(2));
	removeProperty(properties, value.name.slice(2));
	const next = properties.children.findIndex(
		(item) => typeof item !== "string" && rank(item) > rank(value),
	);
	properties.children.splice(
		next < 0 ? properties.children.length : next,
		0,
		value,
	);
}

/** The settings element of a run or paragraph, which must come first in it. */
export function propertiesOf(node: XmlNode): XmlNode {
	const name = `${node.name}Pr`;
	const existing = child(node, name);
	if (existing) return existing;
	const created = element(name);
	node.children.unshift(created);
	return created;
}

export const val = (node: XmlNode | undefined, name: string) =>
	attr(child(node, name), "w:val");

/** On, off, or not stated. */
export function toggle(
	properties: XmlNode | undefined,
	name: string,
): boolean | undefined {
	const node = child(properties, name);
	if (!node) return undefined;
	return !/^(?:0|false|off|none)$/.test(attr(node, "w:val") ?? "");
}

/** A Word file with its parts opened on demand and written back only if changed. */
export class WordPackage {
	readonly main: string;
	private readonly zip;
	private readonly trees = new Map<string, { tree: XmlNode; was: string }>();
	private readonly added = new Map<string, Buffer>();

	constructor(private readonly data: Buffer) {
		this.zip = openOfficeZip(data);
		const target = elements(this.root("_rels/.rels")).find((node) =>
			attr(node, "Type")?.endsWith("/officeDocument"),
		);
		this.main = (attr(target, "Target") ?? "word/document.xml").replace(
			/^\//,
			"",
		);
		if (this.root(this.main)?.name !== "w:document") throw new Error(DAMAGED);
	}

	get names(): string[] {
		return this.zip.names;
	}

	bytes(part: string): Buffer | undefined {
		return this.added.get(part) ?? this.zip.bytes(part);
	}

	/** The outermost element of a part, or undefined when the part is missing. */
	root(part: string): XmlNode | undefined {
		let entry = this.trees.get(part);
		if (!entry) {
			const xml = this.bytes(part)
				?.toString("utf8")
				.replace(/^\ufeff/, "");
			if (xml === undefined) return undefined;
			entry = { tree: parseXml(xml), was: xml };
			this.trees.set(part, entry);
		}
		return elements(entry.tree)[0];
	}

	put(part: string, content: string | Buffer): void {
		this.added.set(part, Buffer.from(content));
		this.trees.delete(part);
	}

	get body(): XmlNode {
		const body = child(this.root(this.main), "w:body");
		if (!body) throw new Error(DAMAGED);
		return body;
	}

	private get relationsPart(): string {
		return posix.join(
			posix.dirname(this.main),
			"_rels",
			`${posix.basename(this.main)}.rels`,
		);
	}

	/** Where a relationship of the main part leads: a part name or an address. */
	relation(id: string | undefined): string | undefined {
		const node = elements(this.root(this.relationsPart)).find(
			(item) => id !== undefined && attr(item, "Id") === id,
		);
		const target = attr(node, "Target");
		if (!target || attr(node, "TargetMode") === "External") return target;
		return this.partName(target);
	}

	private partName(target: string): string {
		return target.startsWith("/")
			? target.slice(1)
			: posix.join(posix.dirname(this.main), target);
	}

	relate(type: string, target: string, external = false): string {
		if (!this.root(this.relationsPart)) {
			this.put(
				this.relationsPart,
				`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`,
			);
		}
		const relations = this.root(this.relationsPart) as XmlNode;
		const taken = new Set(elements(relations).map((node) => attr(node, "Id")));
		let number = 1;
		while (taken.has(`rIdNimble${number}`)) number += 1;
		const id = `rIdNimble${number}`;
		relations.children.push(
			element("Relationship", {
				Id: id,
				Type: `${RELATIONSHIPS}/${type}`,
				Target: target,
				...(external ? { TargetMode: "External" } : {}),
			}),
		);
		return id;
	}

	/** The part of this kind, such as "styles", if the document has one. */
	find(type: string): string | undefined {
		const node = elements(this.root(this.relationsPart)).find((item) =>
			attr(item, "Type")?.endsWith(`/${type}`),
		);
		const target = attr(node, "Target");
		return target ? this.partName(target) : undefined;
	}

	/** The part of this kind, created empty when the document has none. */
	ensure(type: "styles" | "numbering"): XmlNode {
		const found = this.root(this.find(type) ?? "");
		if (found) return found;
		const part = posix.join(posix.dirname(this.main), `${type}.xml`);
		this.put(
			part,
			`${HEAD}<w:${type} xmlns:w="${WORD}" xmlns:r="${RELATIONSHIPS}"></w:${type}>`,
		);
		if (!this.find(type)) this.relate(type, `${type}.xml`);
		this.declare(part, `${WORD_PART}.${type}+xml`);
		return this.root(part) as XmlNode;
	}

	declare(part: string, contentType: string): void {
		const types = this.root("[Content_Types].xml");
		if (!types) throw new Error(DAMAGED);
		const name = `/${part}`;
		if (elements(types).some((node) => attr(node, "PartName") === name)) return;
		types.children.push(
			element("Override", { PartName: name, ContentType: contentType }),
		);
	}

	save(): Buffer {
		const changes: Record<string, string | Buffer> = Object.fromEntries(
			this.added,
		);
		for (const [part, { tree, was }] of this.trees) {
			const now = writeXml(tree);
			if (now !== was) changes[part] = now;
		}
		return rewriteOfficeZip(this.data, changes);
	}
}

export type Style = {
	id: string;
	name: string;
	node: XmlNode;
	basedOn?: string;
};

export class Styles {
	readonly byId = new Map<string, Style>();
	readonly fallback: string | undefined;

	constructor(readonly root: XmlNode | undefined) {
		for (const node of elements(root)) {
			if (node.name !== "w:style") continue;
			const id = attr(node, "w:styleId") ?? "";
			this.byId.set(id, {
				id,
				name: (val(node, "w:name") ?? id).toLowerCase(),
				node,
				basedOn: val(node, "w:basedOn"),
			});
			if (
				attr(node, "w:type") === "paragraph" &&
				/^(?:1|true|on)$/.test(attr(node, "w:default") ?? "")
			) {
				this.fallback = id;
			}
		}
	}

	/** The style and those it builds on, nearest first. */
	chain(id: string | undefined): Style[] {
		const chain: Style[] = [];
		let style = this.byId.get(id ?? "");
		while (style && !chain.includes(style)) {
			chain.push(style);
			style = this.byId.get(style.basedOn ?? "");
		}
		return chain;
	}

	first<T>(
		id: string | undefined,
		look: (style: Style) => T | undefined,
	): T | undefined {
		for (const style of this.chain(id)) {
			const found = look(style);
			if (found !== undefined) return found;
		}
		return undefined;
	}

	find(role: Role): Style | undefined {
		const name = ROLE_STYLES[role].name.toLowerCase();
		return [...this.byId.values()].find(
			(style) =>
				style.name === name && attr(style.node, "w:type") === "paragraph",
		);
	}
}

function roleFromName(name: string): Role | undefined {
	if (name === "title") return "title";
	if (/^(?:heading 1|toc heading)$/.test(name)) return "heading";
	if (/^(?:heading [2-9]|subtitle)$/.test(name)) return "subheading";
	if (/quote$/.test(name)) return "quote";
	if (/^list bullet/.test(name)) return "bullets";
	if (/^list number/.test(name)) return "numbers";
	return undefined;
}

export type Numbering = { id: string; level: string };

/** The list a paragraph belongs to, stated on it or by its style. */
export function numberingOf(
	paragraph: XmlNode,
	styles: Styles,
): Numbering | undefined {
	const properties = child(paragraph, "w:pPr");
	const direct = child(properties, "w:numPr");
	const styleId = val(properties, "w:pStyle") ?? styles.fallback;
	const inherited = (name: string) =>
		styles.first(styleId, (style) =>
			val(child(child(style.node, "w:pPr"), "w:numPr"), name),
		);
	const id = val(direct, "w:numId") ?? inherited("w:numId");
	if (id === undefined || id === "0") return undefined;
	return { id, level: val(direct, "w:ilvl") ?? inherited("w:ilvl") ?? "0" };
}

function levelOf(
	root: XmlNode | undefined,
	{ id, level }: Numbering,
): { list?: XmlNode; kind?: XmlNode; step?: XmlNode } {
	const list = elements(root).find(
		(node) => node.name === "w:num" && attr(node, "w:numId") === id,
	);
	const kind = elements(root).find(
		(node) =>
			node.name === "w:abstractNum" &&
			attr(node, "w:abstractNumId") === val(list, "w:abstractNumId"),
	);
	const step = elements(kind).find(
		(node) => node.name === "w:lvl" && attr(node, "w:ilvl") === level,
	);
	return { list, kind, step };
}

function roman(value: number): string {
	let left = value;
	let text = "";
	for (const [size, letters] of [
		[1000, "m"],
		[900, "cm"],
		[500, "d"],
		[400, "cd"],
		[100, "c"],
		[90, "xc"],
		[50, "l"],
		[40, "xl"],
		[10, "x"],
		[9, "ix"],
		[5, "v"],
		[4, "iv"],
		[1, "i"],
	] as const) {
		while (left >= size) {
			text += letters;
			left -= size;
		}
	}
	return text;
}

function formatNumber(value: number, format: string | undefined): string {
	if (value < 1 || value > 10_000) return String(value);
	// After z, Word repeats the letter: aa, bb, cc.
	const letter = String.fromCharCode(97 + ((value - 1) % 26)).repeat(
		Math.ceil(value / 26),
	);
	switch (format) {
		case "lowerLetter":
			return letter;
		case "upperLetter":
			return letter.toUpperCase();
		case "lowerRoman":
			return roman(value);
		case "upperRoman":
			return roman(value).toUpperCase();
		case "decimalZero":
			return String(value).padStart(2, "0");
		case "none":
			return "";
		default:
			return String(value);
	}
}

/** Counts through a document's lists, giving each paragraph its number. */
class ListCounter {
	private readonly counts = new Map<string, number[]>();
	private readonly started = new Set<string>();

	constructor(private readonly root: XmlNode | undefined) {}

	next(list: Numbering): string {
		const { list: item, kind, step } = levelOf(this.root, list);
		if (!step) return "";
		if (val(step, "w:numFmt") === "bullet") {
			// Symbol fonts keep their bullets at private addresses.
			const sign = val(step, "w:lvlText") ?? "";
			return /^[\ue000-\uf8ff]?$/.test(sign) || sign === "o" ? "•" : sign;
		}
		const key = attr(kind, "w:abstractNumId") ?? "";
		const level = Number(list.level);
		const counts = this.counts.get(key) ?? [];
		this.counts.set(key, counts);
		const stepAt = (index: number) =>
			elements(kind).find((node) => attr(node, "w:ilvl") === String(index));
		const startAt = (index: number) =>
			Number(val(stepAt(index), "w:start") ?? 1);
		if (!this.started.has(list.id)) {
			this.started.add(list.id);
			for (const override of elements(item)) {
				const start = val(override, "w:startOverride");
				const index = Number(attr(override, "w:ilvl"));
				if (start === undefined || !(index >= 0 && index < 9)) continue;
				counts.length = Math.min(counts.length, index);
				counts[index] = Number(start) - 1;
			}
		}
		counts[level] = (counts[level] ?? startAt(level) - 1) + 1;
		counts.length = level + 1;
		return (val(step, "w:lvlText") ?? "").replace(/%([1-9])/g, (_, digit) => {
			const index = Number(digit) - 1;
			counts[index] ??= startAt(index);
			return formatNumber(counts[index], val(stepAt(index), "w:numFmt"));
		});
	}
}

export function roleOf(
	paragraph: XmlNode,
	styles: Styles,
	numbering: XmlNode | undefined,
): Role {
	const properties = child(paragraph, "w:pPr");
	const styleId = val(properties, "w:pStyle") ?? styles.fallback;
	const named =
		styles.first(styleId, (style) => roleFromName(style.name)) ??
		// A file may use a style it never describes.
		(styles.byId.has(styleId ?? "")
			? undefined
			: ROLES.find((role) => ROLE_STYLES[role].id === styleId));
	if (named && named !== "text") return named;
	const outline =
		val(properties, "w:outlineLvl") ??
		styles.first(styleId, (style) =>
			val(child(style.node, "w:pPr"), "w:outlineLvl"),
		);
	if (outline !== undefined && Number(outline) < 9) {
		return outline === "0" ? "heading" : "subheading";
	}
	const list = numberingOf(paragraph, styles);
	if (!list) return "text";
	return val(levelOf(numbering, list).step, "w:numFmt") === "bullet"
		? "bullets"
		: "numbers";
}

/** A run or picture in a paragraph, with the link around it. */
type Piece = { node: XmlNode; link?: XmlNode; run?: Run };

const QUIET = new Set([
	"w:bookmarkStart",
	"w:bookmarkEnd",
	"w:proofErr",
	"w:lastRenderedPageBreak",
]);
const TRACKED = /^w:(?:ins|del|moveFrom|moveTo|\w+Change|moveFromRangeStart)$/;
const FIELD = /^w:(?:fldSimple|fldChar|instrText)$/;

function isPicture(node: XmlNode): boolean {
	return (
		node.name === "w:drawing" &&
		[...descendants(node)].some((item) => item.name === "pic:pic")
	);
}

class Paragraph {
	readonly pieces: Piece[] = [];
	readonly pictures: XmlNode[] = [];
	locked: Block["locked"];

	constructor(
		readonly node: XmlNode,
		private readonly word: WordPackage,
		private readonly styles: Styles,
	) {
		for (const item of descendants(child(node, "w:pPr"))) {
			if (TRACKED.test(item.name)) this.lock("tracked-changes");
		}
		this.walk(node);
	}

	get runs(): Run[] {
		return this.pieces.flatMap(({ run }) => (run ? [run] : []));
	}

	private lock(reason: NonNullable<Block["locked"]>): void {
		// Tracked changes are the most useful thing to name.
		if (!this.locked || reason === "tracked-changes") this.locked = reason;
	}

	private walk(parent: XmlNode, link?: XmlNode): void {
		for (const node of elements(parent)) {
			if (node.name === "w:pPr") continue;
			if (node.name === "w:r") {
				this.addRun(node, link);
			} else if (node.name === "w:hyperlink" && !link) {
				this.walk(node, node);
			} else if (QUIET.has(node.name)) {
				this.pieces.push({ node, link });
			} else {
				this.lock(
					TRACKED.test(node.name)
						? "tracked-changes"
						: FIELD.test(node.name)
							? "field"
							: "special",
				);
				if (!/^w:(?:del|moveFrom)$/.test(node.name)) {
					this.walk(child(node, "w:sdtContent") ?? node, link);
				}
			}
		}
	}

	private addRun(node: XmlNode, link?: XmlNode): void {
		let text = "";
		let picture = false;
		let other = false;
		for (const item of elements(node)) {
			if (item.name === "w:t") text += textOf(item);
			else if (item.name === "w:tab") text += "\t";
			else if (item.name === "w:noBreakHyphen") {
				text += "\u2011";
				this.lock("special");
			} else if (
				item.name === "w:cr" ||
				(item.name === "w:br" &&
					/^(?:textWrapping)?$/.test(attr(item, "w:type") ?? ""))
			)
				text += "\n";
			else if (isPicture(item)) {
				picture = true;
				this.pictures.push(item);
			} else if (item.name === "w:rPr") {
				for (const property of elements(item)) {
					if (TRACKED.test(property.name)) this.lock("tracked-changes");
				}
			} else if (item.name !== "w:lastRenderedPageBreak") {
				other = true;
				this.lock(FIELD.test(item.name) ? "field" : "special");
			}
		}
		if (picture && text) this.lock("special");
		if ((picture || other) && !text) {
			this.pieces.push({ node, link });
			return;
		}
		const properties = child(node, "w:rPr");
		const styled = (name: string) =>
			toggle(properties, name) ??
			this.styles.first(val(properties, "w:rStyle"), (style) =>
				toggle(child(style.node, "w:rPr"), name),
			) ??
			false;
		// Hidden words stay in the file, in their place, and off the page.
		if (styled("w:vanish")) {
			this.pieces.push({ node, link });
			return;
		}
		const raised = val(properties, "w:vertAlign");
		const underline = val(properties, "w:u");
		const address = link && this.address(link);
		const marks: NonNullable<Run["marks"]> = [
			...(styled("w:strike") || styled("w:dstrike") ? ["s" as const] : []),
			...(raised === "superscript" ? ["sup" as const] : []),
			...(raised === "subscript" ? ["sub" as const] : []),
			...(underline && underline !== "none" && !address ? ["u" as const] : []),
		];
		this.pieces.push({
			node,
			link,
			run: {
				text,
				bold: styled("w:b"),
				italic: styled("w:i"),
				...(address ? { link: address } : {}),
				...(marks.length ? { marks } : {}),
				from: this.runs.length,
			},
		});
	}

	private address(link: XmlNode): string | undefined {
		const anchor = attr(link, "w:anchor");
		const target = this.word.relation(attr(link, "r:id"));
		if (target) return anchor ? `${target}#${anchor}` : target;
		return anchor ? `#${anchor}` : undefined;
	}

	image(): Block["image"] {
		const picture = this.pictures[0];
		if (!picture) return undefined;
		const inside = [...descendants(picture)];
		const named = (name: string) => inside.find((node) => node.name === name);
		const size = (name: string) =>
			Math.round(Number(attr(named("wp:extent"), name) ?? 0) / EMU_PER_PIXEL);
		return {
			part: this.word.relation(attr(named("a:blip"), "r:embed")) ?? "",
			width: size("cx"),
			height: size("cy"),
			description: attr(named("wp:docPr"), "descr") ?? "",
		};
	}

	/** What a new run should look like when it names no run of its own. */
	private look(from: number | undefined): Piece | undefined {
		const sources = this.pieces.filter((piece) => piece.run);
		return sources[from ?? 0] ?? sources[0];
	}

	/** A run of this text, keeping everything it can of the run it came from. */
	private build(run: Run, source: Piece | undefined): XmlNode {
		if (
			source?.run &&
			source.run.text === run.text &&
			source.run.bold === run.bold &&
			source.run.italic === run.italic &&
			source.run.link === run.link
		) {
			return clone(source.node);
		}
		const model =
			child(source?.node, "w:rPr") ??
			(source ? undefined : child(child(this.node, "w:pPr"), "w:rPr"));
		const properties = element("w:rPr");
		properties.children = model ? clone(model).children : [];
		for (const [name, on] of [
			["b", run.bold],
			["i", run.italic],
		] as const) {
			const now = source
				? source.run?.[name === "b" ? "bold" : "italic"]
				: (toggle(properties, `w:${name}`) ?? false);
			if (now === on) continue;
			removeProperty(properties, name, `${name}Cs`);
			const styled = this.styles.first(val(properties, "w:rStyle"), (style) =>
				toggle(child(style.node, "w:rPr"), `w:${name}`),
			);
			if (on || styled) {
				const state: Record<string, string> = on ? {} : { "w:val": "0" };
				setProperty(properties, element(`w:${name}`, state));
				setProperty(properties, element(`w:${name}Cs`, state));
			}
		}
		if (run.link && !source?.run?.link) {
			setProperty(properties, element("w:color", { "w:val": "0563C1" }));
			setProperty(properties, element("w:u", { "w:val": "single" }));
		} else if (!run.link && source?.run?.link) {
			removeProperty(properties, "rStyle", "color", "u");
		}
		const node = element("w:r");
		if (properties.children.length) node.children.push(properties);
		for (const part of run.text.replace(/\r\n?/g, "\n").split(/([\t\n])/)) {
			if (part === "\t") node.children.push(element("w:tab"));
			else if (part === "\n") node.children.push(element("w:br"));
			else if (encodeXml(part)) {
				node.children.push(
					element("w:t", { "xml:space": "preserve" }, [encodeXml(part)]),
				);
			}
		}
		return node;
	}

	private linkNode(address: string, source: Piece | undefined): XmlNode {
		const links = this.pieces.filter((piece) => piece.run?.link === address);
		const existing =
			source?.run?.link === address ? source.link : links[0]?.link;
		if (existing) return { ...existing, children: [] };
		if (address.startsWith("#")) {
			return element("w:hyperlink", { "w:anchor": address.slice(1) });
		}
		const root = this.word.root(this.word.main) as XmlNode;
		if (!attr(root, "xmlns:r")) {
			root.open = root.open.replace(
				/\s*>$/,
				` xmlns:r="${encodeXml(RELATIONSHIPS)}">`,
			);
		}
		return element("w:hyperlink", {
			"r:id": this.word.relate("hyperlink", address, true),
		});
	}

	/** Runs for text that came from this paragraph, wrapped in their links. */
	write(runs: Run[]): { node: XmlNode; slot: number }[] {
		const count = this.runs.length;
		const out: { node: XmlNode; slot: number }[] = [];
		let slot = 0;
		let open: { address: string; source?: XmlNode; node: XmlNode } | undefined;
		for (const wanted of runs) {
			if (!wanted.text) continue;
			const known =
				wanted.from !== undefined && wanted.from >= 0 && wanted.from < count;
			const source = this.look(known ? wanted.from : undefined);
			const allowed =
				wanted.link !== undefined &&
				(/^(?:https?:|mailto:|#)/i.test(wanted.link) ||
					this.runs.some((run) => run.link === wanted.link));
			const run = allowed ? wanted : { ...wanted, link: undefined };
			slot = Math.max(slot, known ? (wanted.from as number) : slot);
			const node = this.build(run, source);
			if (!run.link) {
				open = undefined;
				out.push({ node, slot });
				continue;
			}
			if (open?.address !== run.link || open.source !== source?.link) {
				open = {
					address: run.link,
					source: source?.link,
					node: this.linkNode(run.link, source),
				};
				out.push({ node: open.node, slot });
			}
			open.node.children.push(node);
			if (open.node.selfClosing) {
				open.node.open = open.node.open.replace(/\s*\/>$/, ">");
				open.node.selfClosing = false;
			}
		}
		return out;
	}

	setText(runs: Run[]): void {
		if (this.locked) throw new Error(LOCKED);
		const written = this.write(runs);
		if (!written.length) this.rememberLook();
		const properties = child(this.node, "w:pPr");
		const children: XmlNode[] = properties ? [properties] : [];
		// Pictures and bookmarks keep their place among the words.
		let index = -1;
		let next = 0;
		for (const piece of this.pieces) {
			if (piece.run) index += 1;
			else children.push(piece.node);
			while (index >= 0 && (written[next]?.slot ?? Infinity) <= index) {
				children.push((written[next] as { node: XmlNode }).node);
				next += 1;
			}
		}
		children.push(...written.slice(next).map(({ node }) => node));
		this.node.children = children;
	}

	/** Keeps the look of the words on the empty paragraph, for the next ones. */
	private rememberLook(): void {
		const look = child(this.look(0)?.node, "w:rPr");
		if (!look) return;
		const properties = propertiesOf(this.node);
		setProperty(properties, clone(look));
	}

	clear(): void {
		this.rememberLook();
		this.node.children = this.node.children.filter(
			(item) =>
				typeof item !== "string" &&
				(item.name === "w:pPr" || /^w:bookmark/.test(item.name)),
		);
	}
}

export type Place = {
	block: Block;
	paragraph: Paragraph;
	parent: XmlNode;
};

const CONTAINER: Record<string, string> = {
	"w:sdt": "w:sdtContent",
	"w:sdtContent": "",
	"w:customXml": "",
};

/** Elements of one kind, looking through wrappers such as content controls. */
export function* through(
	parent: XmlNode,
	...names: string[]
): Generator<{ node: XmlNode; parent: XmlNode }> {
	for (const node of elements(parent)) {
		if (names.includes(node.name)) yield { node, parent };
		else if (node.name in CONTAINER) yield* through(node, ...names);
	}
}

function plural(count: number, one: string, many: string): string[] {
	if (!count) return [];
	return [count === 1 ? `a ${one}` : `${count} ${many}`];
}

export class WordFile {
	readonly word: WordPackage;
	readonly places: Place[] = [];
	private tables = 0;

	constructor(data: Buffer) {
		this.word = new WordPackage(data);
		this.collect(this.word.body);
	}

	get styles(): Styles {
		return new Styles(this.word.root(this.word.find("styles") ?? ""));
	}

	get numbering(): XmlNode | undefined {
		return this.word.root(this.word.find("numbering") ?? "");
	}

	private collect(body: XmlNode): void {
		const { styles, numbering } = this;
		const counter = new ListCounter(numbering);
		const visit = (container: XmlNode, cell?: Block["cell"]) => {
			for (const { node, parent } of through(container, "w:p", "w:tbl")) {
				if (node.name === "w:tbl") {
					this.tables += 1;
					const table = this.tables;
					let row = 0;
					for (const line of through(node, "w:tr")) {
						row += 1;
						let column = 0;
						for (const box of through(line.node, "w:tc")) {
							column += 1;
							const span = Number(
								val(child(box.node, "w:tcPr"), "w:gridSpan") ?? 1,
							);
							visit(box.node, {
								table,
								row,
								column,
								...(span > 1 ? { span } : {}),
							});
						}
					}
					continue;
				}
				const paragraph = new Paragraph(node, this.word, styles);
				const image = paragraph.image();
				const list = numberingOf(node, styles);
				const marker = list && counter.next(list);
				this.places.push({
					paragraph,
					parent,
					block: {
						id: this.places.length + 1,
						role: roleOf(node, styles, numbering),
						runs: paragraph.runs,
						...(marker ? { marker, level: Number(list.level) || 0 } : {}),
						...(cell ? { cell } : {}),
						...(image ? { image } : {}),
						...(paragraph.locked ? { locked: paragraph.locked } : {}),
					},
				});
			}
		};
		visit(body);
	}

	hidden(): string[] {
		const holds = (kind: string) =>
			this.word.names.some(
				(name) =>
					new RegExp(`(?:^|/)${kind}\\d*\\.xml$`).test(name) &&
					[...descendants(this.word.root(name))].some(
						(node) =>
							node.name === "w:drawing" ||
							(node.name === "w:t" && textOf(node).trim() !== ""),
					),
			);
		let boxes = 0;
		let charts = 0;
		let equations = 0;
		let objects = 0;
		let older = 0;
		let symbols = 0;
		let secret = false;
		const count = (parent: XmlNode) => {
			for (const node of elements(parent)) {
				if (node.name === "mc:Fallback" || node.name === "w:pPr") continue;
				if (node.name === "w:txbxContent") boxes += 1;
				else if (/^(?:c|cx):chart$/.test(node.name)) charts += 1;
				else if (node.name === "m:oMath") equations += 1;
				else if (node.name === "w:object") objects += 1;
				else if (node.name === "v:imagedata") older += 1;
				else if (node.name === "w:sym") symbols += 1;
				else if (node.name === "w:vanish") {
					secret ||= !/^(?:0|false|off)$/.test(attr(node, "w:val") ?? "");
				} else count(node);
			}
		};
		count(this.word.body);
		const pictures = this.places.reduce(
			(sum, { paragraph }) => sum + Math.max(0, paragraph.pictures.length - 1),
			0,
		);
		return [
			...(holds("header") ? ["a header"] : []),
			...(holds("footer") ? ["a footer"] : []),
			...plural(boxes, "text box", "text boxes"),
			...plural(charts, "chart", "charts"),
			...plural(pictures, "further picture", "further pictures"),
			...plural(older, "older picture", "older pictures"),
			...(equations === 1
				? ["an equation"]
				: plural(equations, "equation", "equations")),
			...(objects === 1
				? ["an embedded object"]
				: plural(objects, "embedded object", "embedded objects")),
			...plural(symbols, "symbol", "symbols"),
			...(secret ? ["hidden text"] : []),
			...(holds("footnotes") ? ["footnotes"] : []),
			...(holds("endnotes") ? ["endnotes"] : []),
			...(holds("comments") ? ["comments"] : []),
		];
	}

	place(id: number): Place {
		const place = this.places[id - 1];
		if (!place) throw new Error(`Paragraph ${id} is not in this document.`);
		return place;
	}

	private styleFor(role: Role): string {
		const styles = this.styles;
		const found = styles.find(role);
		if (found) return found.id;
		const root = this.word.ensure("styles");
		const { id: wanted, name } = ROLE_STYLES[role];
		const id = styles.byId.has(wanted) ? `${wanted}Nimble` : wanted;
		root.children.push(
			...fragment(
				`<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${styles.fallback ? `<w:basedOn w:val="${encodeXml(styles.fallback)}"/>` : ""}<w:qFormat/>${BASIC_LOOK[role]}</w:style>`,
			),
		);
		return id;
	}

	/** A list of this kind: the document's own, or a new one. */
	listFor(role: "bullets" | "numbers", place: Place): Numbering {
		const styles = this.styles;
		const siblings = elements(place.parent);
		const before = siblings[siblings.indexOf(place.paragraph.node) - 1];
		const joins = (node: XmlNode | undefined) =>
			node?.name === "w:p" && roleOf(node, styles, this.numbering) === role
				? numberingOf(node, styles)
				: undefined;
		const joined = joins(before);
		if (joined) return joined;
		if (role === "bullets") {
			for (const { paragraph } of this.places) {
				const list = joins(paragraph.node);
				if (list) return { ...list, level: "0" };
			}
		}
		const root = this.word.ensure("numbering");
		const highest = (name: string, id: string) =>
			Math.max(
				0,
				...elements(root)
					.filter((node) => node.name === name)
					.map((node) => Number(attr(node, id)) || 0),
			);
		// The name marks lists Nimble made, so they are described once.
		const mark = role === "bullets" ? "NimbleBullets" : "NimbleNumbers";
		let kind = elements(root).find((node) => val(node, "w:name") === mark);
		if (!kind) {
			const id = highest("w:abstractNum", "w:abstractNumId") + 1;
			const step =
				role === "bullets"
					? '<w:numFmt w:val="bullet"/><w:lvlText w:val="•"/>'
					: '<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/>';
			kind = fragment(
				`<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="singleLevel"/><w:name w:val="${mark}"/><w:lvl w:ilvl="0"><w:start w:val="1"/>${step}<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="567" w:hanging="283"/></w:pPr></w:lvl></w:abstractNum>`,
			)[0] as XmlNode;
			const firstList = root.children.findIndex(
				(item) => typeof item !== "string" && item.name === "w:num",
			);
			root.children.splice(
				firstList < 0 ? root.children.length : firstList,
				0,
				kind,
			);
		}
		const id = String(highest("w:num", "w:numId") + 1);
		const list = fragment(
			`<w:num w:numId="${id}"><w:abstractNumId w:val="${attr(kind, "w:abstractNumId")}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`,
		);
		const cleanup = root.children.findIndex(
			(item) => typeof item !== "string" && item.name === "w:numIdMacAtCleanup",
		);
		root.children.splice(
			cleanup < 0 ? root.children.length : cleanup,
			0,
			...list,
		);
		return { id, level: "0" };
	}

	setRole(place: Place, role: Role): void {
		const { node } = place.paragraph;
		if (roleOf(node, this.styles, this.numbering) === role) return;
		const list =
			role === "bullets" || role === "numbers"
				? this.listFor(role, place)
				: undefined;
		const properties = propertiesOf(node);
		removeProperty(properties, "pStyle", "outlineLvl", "numPr", "ind");
		if (role !== "text") {
			setProperty(
				properties,
				element("w:pStyle", { "w:val": this.styleFor(role) }),
			);
		}
		if (list) {
			setProperty(
				properties,
				element("w:numPr", {}, [
					element("w:ilvl", { "w:val": list.level }),
					element("w:numId", { "w:val": list.id }),
				]),
			);
		}
		// Looks set by hand would hide the new role.
		for (const item of descendants(node)) {
			if (item.name === "w:rPr") {
				removeProperty(item, "rFonts", "sz", "szCs", "color");
			}
		}
	}

	insert(
		at: { parent: XmlNode; index: number },
		role: Role,
		runs: Run[],
		source?: Place,
	): XmlNode {
		const { styles, numbering } = this;
		const matches = (place: Place) =>
			roleOf(place.paragraph.node, styles, numbering) === role;
		const model =
			source && matches(source)
				? source
				: this.places.find(
						(place) => matches(place) && !place.block.cell && role !== "text",
					);
		const node = element("w:p");
		const look = child(model?.paragraph.node, "w:pPr");
		if (look) {
			const properties = clone(look);
			removeProperty(properties, "sectPr", "pageBreakBefore", "pPrChange");
			const mark = child(properties, "w:rPr");
			if (mark) {
				removeProperty(mark, "ins", "del", "moveFrom", "moveTo", "rPrChange");
			}
			node.children.push(properties);
		}
		at.parent.children.splice(at.index, 0, node);
		// A new list of numbers must not carry on from one further up.
		if (model && model !== source && role === "numbers") {
			removeProperty(propertiesOf(node), "numPr", "pStyle");
		}
		if (!model || (model !== source && role === "numbers")) {
			this.setRole(
				{
					block: { id: 0, role: "text", runs: [] },
					paragraph: new Paragraph(node, this.word, styles),
					parent: at.parent,
				},
				role,
			);
		}
		const origin = (model ?? source)?.paragraph;
		const writer =
			origin && model ? origin : new Paragraph(node, this.word, this.styles);
		node.children.push(
			...writer
				.write(
					model === source
						? runs
						: runs.map((run) => ({ ...run, from: undefined })),
				)
				.map((item) => item.node),
		);
		return node;
	}

	remove({ paragraph, parent }: Place): void {
		if (paragraph.locked) throw new Error(LOCKED);
		const siblings = elements(parent);
		const at = siblings.indexOf(paragraph.node);
		const [before, after] = [siblings[at - 1], siblings[at + 1]];
		const rest = siblings.filter(
			(node) => node !== paragraph.node && !/^w:bookmark/.test(node.name),
		);
		// Word wants every cell, and every content control in one, to keep a paragraph.
		const needed =
			(parent.name === "w:tc" && rest.at(-1)?.name !== "w:p") ||
			(parent.name === "w:sdtContent" &&
				!rest.some((node) => node.name === "w:p")) ||
			(before?.name === "w:tbl" && after?.name === "w:tbl") ||
			child(child(paragraph.node, "w:pPr"), "w:sectPr");
		if (needed) {
			paragraph.clear();
			return;
		}
		parent.children.splice(
			parent.children.indexOf(paragraph.node),
			1,
			...elements(paragraph.node).filter((node) =>
				/^w:bookmark/.test(node.name),
			),
		);
	}
}

export function readWord(data: Buffer): WordDocument {
	const file = new WordFile(data);
	return {
		blocks: file.places.map(({ block }) => block),
		hidden: file.hidden(),
		fingerprint: createHash("sha256").update(data).digest("hex"),
	};
}

/** Paragraph numbers mean the document as it was before any of the changes. */
export function changeWord(data: Buffer, changes: Change[]): Buffer {
	const file = new WordFile(data);
	const inserted = new Map<number, { parent: XmlNode; node: XmlNode }>();
	for (const change of changes) {
		if (change.do !== "insert") continue;
		const source = change.after ? file.place(change.after) : undefined;
		const last = inserted.get(change.after);
		const parent = last?.parent ?? source?.parent ?? file.word.body;
		const previous = last?.node ?? source?.paragraph.node;
		const index = previous ? parent.children.indexOf(previous) + 1 : 0;
		const node = file.insert(
			{ parent, index },
			change.role,
			change.runs,
			source,
		);
		inserted.set(change.after, { parent, node });
	}
	for (const change of changes) {
		if (change.do === "text") {
			file.place(change.id).paragraph.setText(change.runs);
		}
	}
	for (const change of changes) {
		if (change.do === "role") {
			file.setRole(file.place(change.id), change.role);
		}
	}
	for (const change of changes) {
		if (change.do === "delete") file.remove(file.place(change.id));
	}
	return file.word.save();
}

const EMPTY_ZIP = Buffer.from(`504b0506${"00".repeat(18)}`, "hex");
const TEXT_WIDTH = 9026; // A4 with 2.54 cm margins, in twentieths of a point

/** Without a design; applying one is a separate step. */
export function createWord(blocks: NewBlock[]): Buffer {
	const data = rewriteOfficeZip(EMPTY_ZIP, {
		"[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WORD_PART}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WORD_PART}.styles+xml"/></Types>`,
		"_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="word/document.xml"/></Relationships>`,
		"word/_rels/document.xml.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/styles" Target="styles.xml"/></Relationships>`,
		"word/styles.xml": `${HEAD}<w:styles xmlns:w="${WORD}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:style></w:styles>`,
		"word/document.xml": `${HEAD}<w:document xmlns:w="${WORD}" xmlns:r="${RELATIONSHIPS}"><w:body><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
	});
	const file = new WordFile(data);
	const parent = file.word.body;
	const end = () => parent.children.length - 1; // before the page settings
	for (const block of blocks) {
		if ("rows" in block) {
			const table = buildTable(block.rows);
			parent.children.splice(end(), 0, table, element("w:p"));
			fillCells(file, table, block.rows);
		} else {
			file.insert({ parent, index: end() }, block.role, block.runs);
		}
	}
	return file.word.save();
}

function fillCells(file: WordFile, table: XmlNode, rows: string[][]): void {
	const cells = [...descendants(table)].filter((node) => node.name === "w:p");
	const columns = cells.length / rows.length;
	for (const [index, node] of cells.entries()) {
		const row = Math.floor(index / columns);
		const runs = plainRuns(rows[row]?.[index % columns] ?? "");
		new Paragraph(node, file.word, file.styles).setText(
			row === 0 ? runs.map((run) => ({ ...run, bold: true })) : runs,
		);
	}
}

function buildTable(rows: string[][]): XmlNode {
	const columns = Math.max(1, ...rows.map((row) => row.length));
	const width = Math.floor(TEXT_WIDTH / columns);
	const edges = ["top", "left", "bottom", "right", "insideH", "insideV"]
		.map(
			(side) =>
				`<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>`,
		)
		.join("");
	const line = (heading: boolean) =>
		`<w:tr>${heading ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${Array.from(
			{ length: columns },
			() =>
				`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`,
		).join("")}</w:tr>`;
	return fragment(
		`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${edges}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(columns)}</w:tblGrid>${rows.map((_, index) => line(index === 0)).join("")}</w:tbl>`,
	)[0] as XmlNode;
}

const MARKS =
	/\\([\\*[\]])|\*\*\*(\S(?:[\s\S]*?\S)?)\*\*\*|\*\*(\S(?:[\s\S]*?\S)?)\*\*|\*(\S(?:[\s\S]*?\S)?)\*|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/;

/** Understands **bold**, *italic* and [text](https link), and nothing else. */
export function plainRuns(markdown: string): Run[] {
	const runs: Run[] = [];
	const add = (text: string, look: Omit<Run, "text">) => {
		const last = runs.at(-1);
		if (!text) return;
		if (
			last?.bold === look.bold &&
			last.italic === look.italic &&
			last.link === look.link
		) {
			last.text += text;
		} else runs.push({ text, ...look });
	};
	const walk = (value: string, look: Omit<Run, "text">) => {
		let rest = value;
		for (;;) {
			const match = MARKS.exec(rest);
			if (!match) break;
			const [all, escaped, both, bold, italic, text, link] = match;
			add(rest.slice(0, match.index), look);
			if (escaped) add(escaped, look);
			else if (both) walk(both, { ...look, bold: true, italic: true });
			else if (bold) walk(bold, { ...look, bold: true });
			else if (italic) walk(italic, { ...look, italic: true });
			else walk(text ?? "", { ...look, link });
			rest = rest.slice(match.index + all.length);
		}
		add(rest, look);
	};
	walk(markdown, { bold: false, italic: false });
	return runs;
}

/** New words where each part that stayed keeps the look it had. */
export function keepLooks(old: Run[], next: Run[]): Run[] {
	const letters = (runs: Run[]) =>
		runs.flatMap((run) =>
			run.text.split("").map((letter) => ({ letter, run })),
		);
	const before = letters(old);
	const after = letters(next);
	const most = Math.min(before.length, after.length);
	let start = 0;
	while (start < most && before[start]?.letter === after[start]?.letter)
		start++;
	let end = 0;
	while (
		end < most - start &&
		before.at(-1 - end)?.letter === after.at(-1 - end)?.letter
	) {
		end++;
	}
	const kept: Run[] = [];
	after.forEach(({ letter, run }, index) => {
		const stayed = index < start || index >= after.length - end;
		const source =
			index >= after.length - end
				? before[before.length - (after.length - index)]
				: before[Math.min(index, Math.max(start - 1, 0))];
		const from = source?.run.from;
		// Links inside the document cannot be written in marks, so carry them over.
		const link = run.link ?? (stayed ? source?.run.link : undefined);
		const last = kept.at(-1);
		if (
			last &&
			last.from === from &&
			last.link === link &&
			last.bold === run.bold &&
			last.italic === run.italic
		) {
			last.text += letter;
		} else {
			kept.push({ ...run, text: letter, link, from });
		}
	});
	return kept;
}
