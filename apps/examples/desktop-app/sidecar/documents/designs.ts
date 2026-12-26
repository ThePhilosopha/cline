import { DESIGNS, type DesignId } from "./shared";
import {
	BASIC_LOOK,
	HEAD,
	numberingOf,
	propertiesOf,
	RELATIONSHIPS,
	ROLE_STYLES,
	ROLES,
	type Role,
	removeProperty,
	type Style,
	Styles,
	setProperty,
	through,
	toggle,
	val,
	WordFile,
	type WordPackage,
} from "./word-document";
import {
	attr,
	child,
	clone,
	descendants,
	element,
	elements,
	encodeXml,
	fragment,
	textOf,
	type XmlNode,
} from "./xml";

export { type DesignId, DESIGNS };
export type Look = { design: DesignId; accent: number } | { from: Buffer };

/** How one kind of paragraph looks. Lengths are in points. */
export type RoleLook = {
	font: string;
	size: number;
	color: string;
	bold: boolean;
	italic: boolean;
	before: number;
	after: number;
	/** A multiple of the font size. */
	line: number;
	indent: number;
	align: "left" | "center" | "right" | "both";
	rule?: {
		side: "top" | "bottom" | "left";
		width: number;
		color: string;
		space: number;
	};
};
export type Appearance = {
	roles: Record<Role, RoleLook>;
	margin: number;
	page: { width: number; height: number };
	table: { rule: string; heading: string; fill?: string };
};

const NO_DESIGN = "Nimble does not have that design.";

const A4 = { width: 595.3, height: 841.9 };
const INK = "1F2328";
const QUIET_RULE = "C9CED6";
const ACCENT = "accent";

type Values = Partial<Record<Role, Partial<RoleLook>>> & {
	text: Partial<RoleLook>;
};

/** What each design changes from the plain look below it. */
const VALUES: Record<
	DesignId,
	{ margin: number; fill?: string; values: Values }
> = {
	letter: {
		margin: 85,
		values: {
			text: { font: "Georgia", size: 11, line: 1.4, after: 9 },
			title: { size: 21, color: ACCENT, bold: false, after: 22, line: 1.15 },
			heading: { size: 13.5, color: ACCENT, before: 18, after: 5 },
			subheading: { size: 11.5, italic: true, bold: false, before: 12 },
			quote: { italic: true, indent: 24 },
		},
	},
	report: {
		margin: 72,
		fill: "F1F4F8",
		values: {
			text: { font: "Arial", size: 10.5, line: 1.35, after: 8 },
			title: {
				size: 28,
				after: 24,
				rule: { side: "bottom", width: 2.25, color: ACCENT, space: 10 },
			},
			heading: { size: 16, color: ACCENT, before: 24, after: 7 },
			subheading: { size: 12, before: 15 },
			quote: {
				indent: 16,
				rule: { side: "left", width: 2.25, color: ACCENT, space: 10 },
			},
		},
	},
	listing: {
		margin: 62,
		values: {
			text: { font: "Trebuchet MS", size: 11, line: 1.4, after: 9 },
			title: { size: 36, color: ACCENT, after: 18, line: 1.05 },
			heading: {
				size: 17,
				before: 22,
				after: 8,
				rule: { side: "bottom", width: 0.75, color: QUIET_RULE, space: 4 },
			},
			subheading: { size: 12.5, color: ACCENT, before: 14 },
			quote: { size: 13, color: ACCENT, italic: true, indent: 0 },
		},
	},
	briefing: {
		margin: 52,
		fill: "F3F4F6",
		values: {
			text: { font: "Verdana", size: 9, line: 1.35, after: 5 },
			title: { size: 18, after: 10, line: 1.15 },
			heading: {
				size: 10.5,
				color: ACCENT,
				before: 14,
				after: 4,
				rule: { side: "top", width: 1, color: ACCENT, space: 5 },
			},
			subheading: { size: 9, before: 8, after: 2 },
			bullets: { after: 3 },
			numbers: { after: 3 },
			quote: { italic: true, indent: 14 },
		},
	},
	agreement: {
		margin: 72,
		values: {
			text: { font: "Times New Roman", size: 11.5, line: 1.3, after: 8 },
			title: {
				size: 18,
				color: ACCENT,
				align: "center",
				after: 26,
				rule: { side: "bottom", width: 0.75, color: ACCENT, space: 10 },
			},
			heading: { size: 13, color: ACCENT, before: 18, after: 6 },
			subheading: { size: 11.5, italic: true, before: 10 },
			quote: { indent: 28 },
		},
	},
	studio: {
		margin: 60,
		values: {
			text: { font: "Arial", size: 10.5, line: 1.45, after: 9 },
			title: { size: 38, color: "0B0B0C", after: 26, line: 1 },
			heading: { size: 21, color: ACCENT, before: 28, after: 8, line: 1.1 },
			subheading: { size: 11.5, color: "0B0B0C", before: 14 },
			quote: { size: 15, bold: true, color: ACCENT, line: 1.25 },
		},
	},
};

function designAppearance(design: DesignId, accent: number): Appearance {
	const known = Object.hasOwn(DESIGNS, design) ? DESIGNS[design] : undefined;
	const hex = known?.accents[accent]?.hex;
	if (!hex) throw new Error(NO_DESIGN);
	const { margin, fill, values } = VALUES[design];
	const body: RoleLook = {
		font: "Arial",
		size: 11,
		color: INK,
		bold: false,
		italic: false,
		before: 0,
		after: 8,
		line: 1.35,
		indent: 0,
		align: "left",
		...values.text,
	};
	const plain: Record<Role, Partial<RoleLook>> = {
		text: {},
		title: { bold: true, line: 1.1 },
		heading: { bold: true, line: 1.2 },
		subheading: { bold: true, line: 1.25, after: 4 },
		bullets: { after: Math.round(body.after / 2) },
		numbers: { after: Math.round(body.after / 2) },
		quote: { before: 6, after: 12 },
	};
	const ink = (color: string) => (color === ACCENT ? hex : color);
	const roles = Object.fromEntries(
		ROLES.map((role) => {
			const look = { ...body, ...plain[role], ...values[role] };
			return [
				role,
				{
					...look,
					color: ink(look.color),
					...(look.rule
						? { rule: { ...look.rule, color: ink(look.rule.color) } }
						: {}),
				},
			];
		}),
	) as Record<Role, RoleLook>;
	return {
		roles,
		margin,
		page: A4,
		table: { rule: QUIET_RULE, heading: hex, ...(fill ? { fill } : {}) },
	};
}

const twips = (points: number) => String(Math.round(points * 20));

function styleSettings(look: RoleLook, outline?: number): XmlNode[] {
	const { rule } = look;
	return fragment(
		`<w:pPr>${outline === undefined ? "" : "<w:keepNext/>"}${rule ? `<w:pBdr><w:${rule.side} w:val="single" w:sz="${Math.round(rule.width * 8)}" w:space="${rule.space}" w:color="${rule.color}"/></w:pBdr>` : ""}<w:spacing w:before="${twips(look.before)}" w:after="${twips(look.after)}" w:line="${Math.round(look.line * 240)}" w:lineRule="auto"/>${look.indent ? `<w:ind w:left="${twips(look.indent)}"/>` : ""}<w:jc w:val="${look.align}"/>${outline === undefined ? "" : `<w:outlineLvl w:val="${outline}"/>`}</w:pPr><w:rPr><w:rFonts w:ascii="${encodeXml(look.font)}" w:hAnsi="${encodeXml(look.font)}" w:cs="${encodeXml(look.font)}"/>${look.bold ? "<w:b/><w:bCs/>" : ""}${look.italic ? "<w:i/><w:iCs/>" : ""}<w:color w:val="${look.color}"/><w:sz w:val="${Math.round(look.size * 2)}"/><w:szCs w:val="${Math.round(look.size * 2)}"/></w:rPr>`,
	);
}

const SYMBOL_FONT = /wingdings|webdings|symbol|dingbat/i;
const KEPT_RUN_SETTINGS = new Set(
	"b bCs i iCs u strike dstrike vertAlign vanish webHidden specVanish rtl cs lang noProof oMath rPrChange ins del".split(
		" ",
	),
);
/** Styles with a job of their own, such as lining up a table of contents. */
const KEPT_STYLE =
	/^(?:toc \d|caption|header|footer|footnote text|endnote text|table of figures|subtitle|heading [3-9])$/;

function usesSymbols(properties: XmlNode | undefined): boolean {
	return SYMBOL_FONT.test(attr(child(properties, "w:rFonts"), "w:ascii") ?? "");
}

/** Removes a look set by hand, keeping emphasis and anything with meaning. */
function cleanRun(properties: XmlNode, styles: Styles): void {
	const chain = styles.chain(val(properties, "w:rStyle"));
	for (const name of ["b", "i", "u", "strike", "vertAlign", "vanish"]) {
		if (child(properties, `w:${name}`)) continue;
		const styled = chain
			.map((style) => child(child(style.node, "w:rPr"), `w:${name}`))
			.find(Boolean);
		if (styled) setProperty(properties, clone(styled));
	}
	const symbols = usesSymbols(properties);
	properties.children = properties.children.filter(
		(item) =>
			typeof item === "string" ||
			KEPT_RUN_SETTINGS.has(item.name.slice(2)) ||
			(symbols && item.name === "w:rFonts"),
	);
}

/** The runs of a paragraph, but not those of a text box anchored in it. */
function* ownRuns(
	parent: XmlNode,
	linked = false,
): Generator<{ run: XmlNode; linked: boolean }> {
	for (const node of elements(parent)) {
		if (node.name === "w:r") yield { run: node, linked };
		else yield* ownRuns(node, linked || node.name === "w:hyperlink");
	}
}

function hasVisibleEdges(borders: XmlNode | undefined): boolean {
	return elements(borders).some(
		(edge) => !/^(?:nil|none)$/.test(attr(edge, "w:val") ?? "none"),
	);
}

function restyleTable(
	table: XmlNode,
	look: Appearance["table"],
	styles: Styles,
): void {
	const properties = child(table, "w:tblPr") ?? element("w:tblPr");
	if (!table.children.includes(properties)) table.children.unshift(properties);
	const rows = [...through(table, "w:tr")].map(({ node }) => node);
	const cells = rows.map((row) =>
		[...through(row, "w:tc")].map(({ node }) => node),
	);
	// A table without lines is there for layout, and stays without them.
	const ruled =
		hasVisibleEdges(child(properties, "w:tblBorders")) ||
		styles
			.chain(val(properties, "w:tblStyle"))
			.some((style) =>
				[...descendants(style.node)].some(
					(node) => /Borders$/.test(node.name) && hasVisibleEdges(node),
				),
			) ||
		cells
			.flat()
			.some((cell) =>
				hasVisibleEdges(child(child(cell, "w:tcPr"), "w:tcBorders")),
			);
	properties.children = properties.children.filter(
		(item) =>
			typeof item === "string" ||
			!/^w:(?:tblStyle|tblBorders|shd|tblCellMar)$/.test(item.name),
	);
	if (ruled) {
		const borders = fragment(
			`<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="single" w:sz="6" w:space="0" w:color="${look.rule}"/><w:right w:val="nil"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="${look.rule}"/><w:insideV w:val="nil"/></w:tblBorders>`,
		);
		const place = (nodes: XmlNode[], next: RegExp) => {
			const at = properties.children.findIndex(
				(item) => typeof item !== "string" && next.test(item.name),
			);
			properties.children.splice(
				at < 0 ? properties.children.length : at,
				0,
				...nodes,
			);
		};
		place(
			fragment(
				'<w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>',
			),
			/^w:(?:tblLook|tblCaption|tblDescription|tblPrChange)$/,
		);
		place(borders, /^w:(?:tblLayout|tblCellMar)$/);
	}
	const firstRow = cells[0] ?? [];
	const hasHeading =
		ruled &&
		rows.length > 1 &&
		(child(child(rows[0], "w:trPr"), "w:tblHeader") !== undefined ||
			firstRow.every((cell) => {
				const words = [...descendants(cell)]
					.filter((node) => node.name === "w:t")
					.map(textOf)
					.join("");
				return words.trim() !== "" && words.length <= 40;
			}));
	for (const [rowIndex, row] of cells.entries()) {
		for (const cell of row) {
			const heading = hasHeading && rowIndex === 0;
			const settings = child(cell, "w:tcPr") ?? element("w:tcPr");
			if (!cell.children.includes(settings)) cell.children.unshift(settings);
			settings.children = settings.children.filter(
				(item) =>
					typeof item === "string" || !/^w:(?:shd|tcBorders)$/.test(item.name),
			);
			if (heading) {
				const at = settings.children.findIndex(
					(item) =>
						typeof item !== "string" &&
						!/^w:(?:cnfStyle|tcW|gridSpan|hMerge|vMerge)$/.test(item.name),
				);
				settings.children.splice(
					at < 0 ? settings.children.length : at,
					0,
					...fragment(
						`<w:tcBorders><w:bottom w:val="single" w:sz="12" w:space="0" w:color="${look.heading}"/></w:tcBorders>${look.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${look.fill}"/>` : ""}`,
					),
				);
			}
			for (const { node: paragraph } of through(cell, "w:p")) {
				setProperty(
					propertiesOf(paragraph),
					element("w:spacing", { "w:before": 60, "w:after": 60 }),
				);
				if (!heading) continue;
				for (const { run } of ownRuns(paragraph)) {
					setProperty(propertiesOf(run), element("w:b"));
				}
			}
		}
	}
}

const EMPHASIS = ["b", "i"] as const;

export function applyLook(
	data: Buffer,
	look: Look,
	roles: Record<number, Role> = {},
): Buffer {
	const other = "from" in look ? new WordFile(look.from) : undefined;
	const appearance =
		"from" in look
			? seenAppearance(other as WordFile)
			: designAppearance(look.design, look.accent);
	const file = new WordFile(data);
	const { word } = file;
	const before = new Styles(word.root(word.find("styles") ?? ""));

	// Read every paragraph under the old styles before any of them change.
	const plan = file.places.map((place) => {
		const { node } = place.paragraph;
		const asked = roles[place.block.id];
		const role = asked && ROLES.includes(asked) ? asked : place.block.role;
		const styleId = val(child(node, "w:pPr"), "w:pStyle");
		const style = before.byId.get(styleId ?? "");
		const keep = !asked && style && KEPT_STYLE.test(style.name);
		const emphasis = EMPHASIS.filter(
			(name) =>
				role === "text" &&
				!keep &&
				before.first(styleId, (item) =>
					toggle(child(item.node, "w:rPr"), `w:${name}`),
				),
		);
		return {
			place,
			role,
			keep: keep ? style.id : undefined,
			emphasis,
			// A clause number is part of the meaning, so it is never dropped.
			list: numberingOf(node, before),
		};
	});
	for (const item of plan) {
		if (!item.list && (item.role === "bullets" || item.role === "numbers")) {
			item.list = file.listFor(item.role, item.place);
			// The next paragraph joins this list.
			setList(item.place.paragraph.node, item.list);
			setProperty(
				propertiesOf(item.place.paragraph.node),
				element("w:pStyle", { "w:val": ROLE_STYLES[item.role].id }),
			);
		}
	}

	const ids = other
		? copyStyles(word, other, appearance)
		: writeStyles(word, appearance);

	for (const [index, { place, role, keep, emphasis, list }] of plan.entries()) {
		const { node } = place.paragraph;
		const properties = propertiesOf(node);
		removeProperty(
			properties,
			"pStyle",
			"numPr",
			"spacing",
			"ind",
			"shd",
			"pBdr",
			"contextualSpacing",
			"outlineLvl",
			...(role === "text" ? [] : ["jc"]),
		);
		const style = keep ?? (role === "text" ? undefined : ids[role]);
		if (style) {
			setProperty(properties, element("w:pStyle", { "w:val": style }));
		}
		if (list) setList(node, list);
		const isList = (kind: Role | undefined) =>
			kind === "bullets" || kind === "numbers";
		if (!other && isList(role) && !isList(plan[index + 1]?.role)) {
			setProperty(
				properties,
				element("w:spacing", {
					"w:after": twips(appearance.roles.text.after),
				}),
			);
		}
		const mark = child(properties, "w:rPr");
		if (mark) cleanRun(mark, before);
		for (const { run, linked } of ownRuns(node)) {
			const settings = child(run, "w:rPr") ?? element("w:rPr");
			cleanRun(settings, before);
			for (const name of emphasis) {
				if (!child(settings, `w:${name}`)) {
					setProperty(settings, element(`w:${name}`));
				}
			}
			if (linked) {
				setProperty(
					settings,
					element("w:color", { "w:val": appearance.table.heading }),
				);
				setProperty(settings, element("w:u", { "w:val": "single" }));
			}
			run.children = run.children.filter((item) => item !== settings);
			if (settings.children.length) run.children.unshift(settings);
		}
		if (!properties.children.length) {
			node.children = node.children.filter((item) => item !== properties);
		}
	}
	for (const table of [...descendants(word.body)]) {
		if (table.name === "w:tbl") {
			restyleTable(table, appearance.table, before);
		}
	}
	for (const node of [...descendants(word.body)]) {
		if (node.name === "w:sectPr") setMargins(node, appearance.margin);
	}
	const root = word.root(word.main) as XmlNode;
	root.children = root.children.filter(
		(item) => typeof item === "string" || item.name !== "w:background",
	);
	rememberLook(word, "from" in look ? undefined : look);
	return word.save();
}

function setList(
	node: XmlNode,
	{ id, level }: { id: string; level: string },
): void {
	setProperty(
		propertiesOf(node),
		element("w:numPr", {}, [
			element("w:ilvl", { "w:val": level }),
			element("w:numId", { "w:val": id }),
		]),
	);
}

function setMargins(section: XmlNode, margin: number): void {
	const existing = child(section, "w:pgMar");
	const width = Number(attr(child(section, "w:pgSz"), "w:w") ?? 0);
	// Small pages, such as cards, get smaller margins.
	const size = Math.min(margin * 20, width ? width / 6 : Infinity);
	const keep = (name: string, otherwise: number) =>
		attr(existing, `w:${name}`) ?? otherwise;
	const next = element("w:pgMar", {
		"w:top": Math.round(size),
		"w:right": Math.round(size),
		"w:bottom": Math.round(size),
		"w:left": Math.round(size),
		"w:header": keep("header", 708),
		"w:footer": keep("footer", 708),
		"w:gutter": keep("gutter", 0),
	});
	if (existing) {
		section.children[section.children.indexOf(existing)] = next;
		return;
	}
	const after = section.children.findLastIndex(
		(item) =>
			typeof item !== "string" &&
			/^w:(?:headerReference|footerReference|footnotePr|endnotePr|type|pgSz)$/.test(
				item.name,
			),
	);
	section.children.splice(after + 1, 0, next);
}

const OUTLINE: Partial<Record<Role, number>> = { heading: 0, subheading: 1 };

function describeStyle(
	style: { id: string; name: string },
	settings: XmlNode[],
	normal: string | undefined,
): XmlNode {
	const isNormal = normal === undefined;
	return element(
		"w:style",
		{
			"w:type": "paragraph",
			...(isNormal ? { "w:default": "1" } : {}),
			"w:styleId": style.id,
		},
		[
			element("w:name", { "w:val": style.name }),
			...(isNormal ? [] : [element("w:basedOn", { "w:val": normal })]),
			element("w:qFormat"),
			...settings,
		],
	);
}

/** Puts a style in the list, in place of the one with its id. */
function putStyle(root: XmlNode, id: string, node: XmlNode): void {
	const at = root.children.findIndex(
		(item) => typeof item !== "string" && attr(item, "w:styleId") === id,
	);
	if (at < 0) root.children.push(node);
	else root.children[at] = node;
}

function freeId(styles: Styles, role: Role): string {
	const { id } = ROLE_STYLES[role];
	return styles.byId.has(id) ? `${id}Nimble` : id;
}

/** Writes a design into the document's styles; returns the style of each role. */
function writeStyles(
	word: WordPackage,
	appearance: Appearance,
): Record<Role, string> {
	const root = word.ensure("styles");
	const styles = new Styles(root);
	const { text, subheading } = appearance.roles;

	const fonts = fragment(
		`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${encodeXml(text.font)}" w:hAnsi="${encodeXml(text.font)}" w:cs="${encodeXml(text.font)}"/><w:sz w:val="${text.size * 2}"/><w:szCs w:val="${text.size * 2}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`,
	);
	const language = [...descendants(child(root, "w:docDefaults"))].find(
		(node) => node.name === "w:lang",
	);
	if (language) {
		const run = [...descendants(fonts[0])].find(
			(node) => node.name === "w:rPr",
		);
		run?.children.push(language);
	}
	root.children = [
		...fonts,
		...root.children.filter(
			(item) => typeof item === "string" || item.name !== "w:docDefaults",
		),
	];

	// Other styles stop choosing their own fonts and colours.
	for (const style of styles.byId.values()) {
		const kind = attr(style.node, "w:type");
		if (kind !== "paragraph" && kind !== "character") continue;
		const settings = child(style.node, "w:rPr");
		if (settings && !usesSymbols(settings)) {
			removeProperty(settings, "rFonts", "color", "sz", "szCs");
		}
	}

	const normal =
		styles.fallback ?? styles.find("text")?.id ?? freeId(styles, "text");
	const ids = {} as Record<Role, string>;
	for (const role of ROLES) {
		ids[role] =
			role === "text"
				? normal
				: (styles.find(role)?.id ?? freeId(styles, role));
	}
	for (const role of [
		"text",
		...ROLES.filter((item) => item !== "text"),
	] as Role[]) {
		putStyle(
			root,
			ids[role],
			describeStyle(
				{ id: ids[role], name: ROLE_STYLES[role].name },
				styleSettings(appearance.roles[role], OUTLINE[role]),
				role === "text" ? undefined : normal,
			),
		);
	}
	for (const style of styles.byId.values()) {
		const level = /^heading ([3-9])$/.exec(style.name)?.[1];
		if (!level && style.name !== "subtitle") continue;
		const outline = level ? Number(level) - 1 : undefined;
		putStyle(
			root,
			style.id,
			describeStyle(
				{ id: style.id, name: level ? style.name : "Subtitle" },
				styleSettings(
					{
						...subheading,
						size: outline
							? Math.max(text.size, subheading.size - (outline - 1) * 0.5)
							: subheading.size,
					},
					outline,
				),
				normal,
			),
		);
	}
	return ids;
}

/** Uses another document's styles and theme for this one. */
/** Styles carried over from this file still need their prefixes declared. */
function keepDeclarations(root: XmlNode, own: string): void {
	for (const [, name, value] of own.matchAll(
		/\s(xmlns:[\w.-]+|mc:Ignorable)="([^"]*)"/g,
	)) {
		if (name === "mc:Ignorable") {
			const there = attr(root, name);
			if (there !== undefined) {
				const all = new Set(`${there} ${value}`.split(/\s+/).filter(Boolean));
				root.open = root.open.replace(
					/mc:Ignorable="[^"]*"/,
					`mc:Ignorable="${[...all].join(" ")}"`,
				);
				continue;
			}
		}
		if (!root.open.includes(` ${name}=`)) {
			root.open = root.open.replace(/>$/, ` ${name}="${value}">`);
		}
	}
}

function copyStyles(
	word: WordPackage,
	other: WordFile,
	appearance: Appearance,
): Record<Role, string> {
	const mine = new Styles(word.ensure("styles"));
	const theirs = other.word.ensure("styles");
	const root = word.root(word.find("styles") ?? "") as XmlNode;
	const own = root.open;
	root.open = theirs.open.replace(/\s*\/>$/, ">");
	keepDeclarations(root, own);
	root.selfClosing = false;
	root.children = clone(theirs).children;
	for (const node of elements(root)) {
		// Their lists are not in this document.
		const settings = child(node, "w:pPr");
		if (settings) removeProperty(settings, "numPr");
	}

	const theme = other.word.find("theme");
	const content = theme && other.word.bytes(theme);
	if (content) {
		let part = word.find("theme");
		if (!part) {
			part = "word/theme/theme1.xml";
			word.relate("theme", `/${part}`);
			word.declare(
				part,
				"application/vnd.openxmlformats-officedocument.theme+xml",
			);
		}
		word.put(part, content);
	}

	let styles = new Styles(root);
	const normal =
		styles.fallback ?? styles.find("text")?.id ?? freeId(styles, "text");
	const ids = {} as Record<Role, string>;
	for (const role of ROLES) {
		const found = role === "text" ? normal : styles.find(role)?.id;
		ids[role] = found ?? freeId(styles, role);
		const existing = styles.byId.get(ids[role]);
		const seen = appearance.roles[role];
		if (existing) {
			// Fonts and sizes set by hand are part of how that document looks.
			const settings =
				child(existing.node, "w:rPr") ??
				(() => {
					const created = element("w:rPr");
					existing.node.children.push(created);
					return created;
				})();
			for (const node of styleSettings(seen)[1]?.children ?? []) {
				if (
					typeof node !== "string" &&
					/^w:(?:rFonts|color|sz|szCs)$/.test(node.name)
				) {
					setProperty(settings, node);
				}
			}
			continue;
		}
		root.children.push(
			describeStyle(
				{ id: ids[role], name: ROLE_STYLES[role].name },
				[
					...fragment(BASIC_LOOK[role]).filter((node) => node.name === "w:pPr"),
					...styleSettings(seen).slice(1),
				],
				role === "text" ? undefined : normal,
			),
		);
	}

	// Styles only this document uses come along; the rest are matched by name.
	styles = new Styles(root);
	const byName = new Map(
		[...styles.byId.values()].map((style) => [style.name, style.id]),
	);
	const renamed = new Map<string, string>();
	const bring: Style[] = [];
	for (const style of mine.byId.values()) {
		const match = byName.get(style.name);
		if (match) renamed.set(style.id, match);
		else if (!styles.byId.has(style.id)) bring.push(style);
	}
	for (const { node } of bring) {
		const copy = clone(node);
		const settings = child(copy, "w:rPr");
		if (settings) removeProperty(settings, "rFonts", "color", "sz", "szCs");
		rename(copy, renamed);
		root.children.push(copy);
	}
	for (const part of word.names) {
		if (
			/^word\/(?:document|header|footer|footnotes|endnotes|comments|numbering)\d*\.xml$/.test(
				part,
			)
		) {
			const content = word.root(part);
			if (content) rename(content, renamed);
		}
	}
	return ids;
}

function rename(root: XmlNode, ids: Map<string, string>): void {
	for (const node of descendants(root)) {
		if (!/^w:(?:pStyle|rStyle|tblStyle|basedOn|next|link)$/.test(node.name)) {
			continue;
		}
		const next = ids.get(attr(node, "w:val") ?? "");
		if (next) {
			node.open = element(node.name, { "w:val": next }).open;
			node.selfClosing = true;
		}
	}
}

const THEME_COLORS = /^[0-9A-Fa-f]{6}$/;

/** How a document looks, from its styles and what was set by hand. */
export function appearanceOf(data: Buffer): Appearance {
	return seenAppearance(new WordFile(data));
}

function seenAppearance(file: WordFile): Appearance {
	const { word, styles } = file;
	const defaults = child(styles.root, "w:docDefaults");
	const base = {
		run: child(child(defaults, "w:rPrDefault"), "w:rPr"),
		paragraph: child(child(defaults, "w:pPrDefault"), "w:pPr"),
	};
	const theme = word.root(word.find("theme") ?? "");
	const themeFont = (kind: string) => {
		const group = [...descendants(theme)].find(
			(node) =>
				node.name === (/^major/.test(kind) ? "a:majorFont" : "a:minorFont"),
		);
		return attr(child(group, "a:latin"), "typeface");
	};

	const describe = (role: Role): RoleLook => {
		const id = role === "text" ? styles.fallback : styles.find(role)?.id;
		const chain = styles.chain(id ?? styles.fallback);
		const runs = [
			...chain.map((style) => child(style.node, "w:rPr")),
			base.run,
		];
		const paragraphs = [
			...chain.map((style) => child(style.node, "w:pPr")),
			base.paragraph,
		];
		// What the reader sees on the longest paragraph of this kind.
		const sample = file.places
			.filter(({ block }) => block.role === role && !block.cell)
			.map(({ paragraph }) => ({
				paragraph,
				length: paragraph.runs.reduce((sum, run) => sum + run.text.length, 0),
			}))
			.sort((a, b) => b.length - a.length)[0];
		if (sample?.length) {
			const longest = [...ownRuns(sample.paragraph.node)]
				.map(({ run, linked }) => ({
					settings: linked ? undefined : child(run, "w:rPr"),
					length: elements(run)
						.filter((node) => node.name === "w:t")
						.map(textOf)
						.join("").length,
				}))
				.sort((a, b) => b.length - a.length)[0];
			if (!usesSymbols(longest?.settings)) runs.unshift(longest?.settings);
		}
		const from = (
			list: (XmlNode | undefined)[],
			name: string,
			attribute = "w:val",
		) =>
			list
				.map((settings) => attr(child(settings, name), attribute))
				.find((value) => value !== undefined);
		const onOff = (name: string) =>
			runs
				.slice(sample?.length ? 1 : 0)
				.map((settings) => toggle(settings, name))
				.find((value) => value !== undefined);
		const font = runs
			.map((settings) => {
				const fonts = child(settings, "w:rFonts");
				const themed = attr(fonts, "w:asciiTheme");
				return (themed && themeFont(themed)) || attr(fonts, "w:ascii");
			})
			.find(Boolean);
		const points = (name: string, attribute: string) =>
			Number(from(paragraphs, name, attribute) ?? 0) / 20;
		const color = from(runs, "w:color") ?? "";
		const exact = /^(?:exact|atLeast)$/.test(
			from(paragraphs, "w:spacing", "w:lineRule") ?? "",
		);
		const align = from(paragraphs, "w:jc") ?? "left";
		const heading =
			role === "title" || role === "heading" || role === "subheading";
		const size = Number(from(runs, "w:sz") ?? 0) / 2;
		const edges = paragraphs
			.map((settings) => child(settings, "w:pBdr"))
			.find(Boolean);
		const edge = elements(edges).find((node) =>
			/^w:(?:top|bottom|left)$/.test(node.name),
		);
		return {
			font: (font ?? "Arial").replace(/[<>"';{}\\]/g, ""),
			size: size || (heading && !id ? 14 : 11),
			color: THEME_COLORS.test(color) ? color.toUpperCase() : INK,
			bold: onOff("w:b") ?? (heading && !id),
			italic: onOff("w:i") ?? false,
			before: points("w:spacing", "w:before"),
			after: points("w:spacing", "w:after"),
			line: exact
				? 1.2
				: Number(from(paragraphs, "w:spacing", "w:line") ?? 240) / 240,
			indent: points("w:ind", "w:left"),
			align:
				align === "center" || align === "right" || align === "both"
					? align
					: "left",
			...(edge
				? {
						rule: {
							side: edge.name.slice(2) as "top" | "bottom" | "left",
							width: Number(attr(edge, "w:sz") ?? 4) / 8,
							color: THEME_COLORS.test(attr(edge, "w:color") ?? "")
								? (attr(edge, "w:color") as string)
								: QUIET_RULE,
							space: Number(attr(edge, "w:space") ?? 0),
						},
					}
				: {}),
		};
	};

	const roles = Object.fromEntries(
		ROLES.map((role) => [role, describe(role)]),
	) as Record<Role, RoleLook>;
	// A kind the document never describes looks like its nearest heading.
	const headings: Role[] = ["title", "heading", "subheading"];
	for (const role of headings) {
		if (styles.find(role)) continue;
		const nearest = headings
			.filter((item) => styles.find(item))
			.sort(
				(a, b) =>
					Math.abs(headings.indexOf(a) - headings.indexOf(role)) -
					Math.abs(headings.indexOf(b) - headings.indexOf(role)),
			)[0];
		if (nearest) roles[role] = { ...roles[nearest] };
	}
	const section = [...descendants(word.body)].findLast(
		(node) => node.name === "w:sectPr",
	);
	const margin = Number(attr(child(section, "w:pgMar"), "w:left") ?? 1440);
	const paper = (name: string) =>
		Number(attr(child(section, "w:pgSz"), name) ?? 0) / 20;
	const fill = file.places
		.filter(({ block }) => block.cell?.row === 1)
		.map(({ parent }) =>
			attr(child(child(parent, "w:tcPr"), "w:shd"), "w:fill"),
		)
		.find((value) => THEME_COLORS.test(value ?? ""));
	return {
		roles,
		margin: Math.max(0, margin) / 20,
		page:
			paper("w:w") > 0 && paper("w:h") > 0
				? { width: paper("w:w"), height: paper("w:h") }
				: A4,
		table: {
			rule: QUIET_RULE,
			heading: roles.heading.color,
			...(fill ? { fill } : {}),
		},
	};
}

const PROPERTY = "NimbleDesign";
const CUSTOM_PART = "docProps/custom.xml";

function designProperty(root: XmlNode | undefined): XmlNode | undefined {
	return elements(root).find((node) => attr(node, "name") === PROPERTY);
}

/** Notes the design in the file itself, so it is known after a move or copy. */
function rememberLook(
	word: WordPackage,
	look: { design: DesignId; accent: number } | undefined,
): void {
	let root = word.root(CUSTOM_PART);
	const existing = designProperty(root);
	if (root && existing) {
		root.children = root.children.filter((item) => item !== existing);
	}
	if (!look) return;
	if (!root) {
		word.put(
			CUSTOM_PART,
			`${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>`,
		);
		word.declare(
			CUSTOM_PART,
			"application/vnd.openxmlformats-officedocument.custom-properties+xml",
		);
		word.root("_rels/.rels")?.children.push(
			element("Relationship", {
				Id: "rIdNimbleDesign",
				Type: `${RELATIONSHIPS}/custom-properties`,
				Target: CUSTOM_PART,
			}),
		);
		root = word.root(CUSTOM_PART) as XmlNode;
	}
	const taken = elements(root).map((node) => Number(attr(node, "pid")) || 1);
	root.children.push(
		element(
			"property",
			{
				fmtid: "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}",
				pid: Math.max(1, ...taken) + 1,
				name: PROPERTY,
			},
			[element("vt:lpwstr", {}, [encodeXml(`${look.design}:${look.accent}`)])],
		),
	);
}

export function lookOf(
	data: Buffer,
): { design: DesignId; accent: number } | undefined {
	const { word } = new WordFile(data);
	const value = child(designProperty(word.root(CUSTOM_PART)), "vt:lpwstr");
	const [design = "", accent = ""] = (value ? textOf(value) : "").split(":");
	return Object.hasOwn(DESIGNS, design) && /^[0-3]$/.test(accent)
		? { design: design as DesignId, accent: Number(accent) }
		: undefined;
}

/** Every word in the file, including parts the page view leaves out. */
export function documentWords(data: Buffer): string {
	const { word } = new WordFile(data);
	const lines: string[] = [];
	const parts = word.names.filter(
		(name) =>
			name === word.main ||
			/^word\/(?:header|footer|footnotes|endnotes|comments)\d*\.xml$/.test(
				name,
			),
	);
	for (const part of parts) {
		let line = "";
		const walk = (parent: XmlNode) => {
			for (const node of elements(parent)) {
				if (node.name === "w:t" || node.name === "w:delText") {
					line += textOf(node);
				} else if (node.name === "w:tab" && parent.name === "w:r") line += "\t";
				else if (/^w:(?:br|cr)$/.test(node.name)) line += "\n";
				else walk(node);
				if (node.name === "w:p") {
					lines.push(line);
					line = "";
				}
			}
		};
		const root = word.root(part);
		if (root) walk(root);
	}
	return lines.join("\n");
}
