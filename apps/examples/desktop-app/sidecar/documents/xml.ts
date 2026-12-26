/**
 * A lossless XML tree. Everything Nimble does not understand is written back
 * exactly as it was read.
 */
export type XmlNode = {
	name: string;
	/** The opening tag as written, including its brackets. */
	open: string;
	/** Text, comments and CDATA stay as raw strings. */
	children: (XmlNode | string)[];
	selfClosing: boolean;
};

export const DAMAGED =
	"This document could not be opened. It may be damaged or password protected.";
const MAX_DEPTH = 1_000;

const TOKEN =
	/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)(?:"[^"]*"|'[^']*'|[^"'<>])*>|[^<]+/y;

/** The returned node has no tag of its own; it holds the prolog and the root. */
export function parseXml(xml: string): XmlNode {
	const top: XmlNode = { name: "", open: "", children: [], selfClosing: false };
	const stack = [top];
	TOKEN.lastIndex = 0;
	while (TOKEN.lastIndex < xml.length) {
		const match = TOKEN.exec(xml);
		if (!match) throw new Error(DAMAGED);
		const [raw, close, name] = match;
		const parent = stack.at(-1) as XmlNode;
		if (close !== undefined) {
			if (stack.length === 1 || parent.name !== close) throw new Error(DAMAGED);
			stack.pop();
		} else if (name !== undefined) {
			const node: XmlNode = {
				name,
				open: raw,
				children: [],
				selfClosing: raw.endsWith("/>"),
			};
			parent.children.push(node);
			if (!node.selfClosing) stack.push(node);
			if (stack.length > MAX_DEPTH) throw new Error(DAMAGED);
		} else {
			parent.children.push(raw);
		}
	}
	if (stack.length !== 1) throw new Error(DAMAGED);
	return top;
}

export function writeXml(node: XmlNode): string {
	const parts: string[] = [];
	const write = (item: XmlNode | string) => {
		if (typeof item === "string") {
			parts.push(item);
			return;
		}
		parts.push(
			item.selfClosing && item.children.length
				? item.open.replace(/\s*\/>$/, ">")
				: item.open,
		);
		for (const child of item.children) write(child);
		if (item.name && !(item.selfClosing && !item.children.length)) {
			parts.push(`</${item.name}>`);
		}
	};
	write(node);
	return parts.join("");
}

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
};

export function decodeXml(value: string): string {
	return value.replace(/&(#x?[\da-f]+|\w+);/gi, (match, entity: string) => {
		if (!entity.startsWith("#")) return ENTITIES[entity] ?? match;
		const code = /^#x/i.test(entity)
			? Number.parseInt(entity.slice(2), 16)
			: Number(entity.slice(1));
		return code <= 0x10ffff ? String.fromCodePoint(code) : match;
	});
}

/** Also drops characters XML cannot hold, which would make Word refuse the file. */
export function encodeXml(value: string): string {
	return (
		value
			.toWellFormed()
			// biome-ignore lint/suspicious/noControlCharactersInRegex: these are what must go
			.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd-\uffff]/g, "")
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
	);
}

export function element(
	name: string,
	attributes: Record<string, string | number> = {},
	children: (XmlNode | string)[] = [],
): XmlNode {
	const list = Object.entries(attributes)
		.map(([key, value]) => ` ${key}="${encodeXml(String(value))}"`)
		.join("");
	const selfClosing = children.length === 0;
	return {
		name,
		open: `<${name}${list}${selfClosing ? "/>" : ">"}`,
		children,
		selfClosing,
	};
}

/** Parses a fragment written in this app's own code. */
export function fragment(xml: string): XmlNode[] {
	return elements(parseXml(xml));
}

export function attr(
	node: XmlNode | undefined,
	name: string,
): string | undefined {
	if (!node) return undefined;
	for (const [, key, double, single] of node.open.matchAll(
		/\s([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
	)) {
		if (key === name) return decodeXml(double ?? single ?? "");
	}
	return undefined;
}

export function elements(node: XmlNode | undefined): XmlNode[] {
	return (node?.children ?? []).filter(
		(item): item is XmlNode => typeof item !== "string",
	);
}

export function child(
	node: XmlNode | undefined,
	name: string,
): XmlNode | undefined {
	return elements(node).find((item) => item.name === name);
}

export function* descendants(node: XmlNode | undefined): Generator<XmlNode> {
	for (const item of elements(node)) {
		yield item;
		yield* descendants(item);
	}
}

export function textOf(node: XmlNode): string {
	return node.children
		.map((item) => {
			if (typeof item !== "string") return "";
			if (item.startsWith("<![CDATA[")) return item.slice(9, -3);
			return item.startsWith("<") ? "" : decodeXml(item);
		})
		.join("");
}

export function clone(node: XmlNode): XmlNode {
	return {
		...node,
		children: node.children.map((item) =>
			typeof item === "string" ? item : clone(item),
		),
	};
}
