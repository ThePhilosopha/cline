import type { Appearance, RoleLook } from "./designs";
import {
	type Block,
	ROLES,
	type Role,
	type Run,
	type WordDocument,
} from "./word-document";
import { encodeXml } from "./xml";

const MAX_BLOCKS = 5_000;
const TAGS: Partial<Record<Role, string>> = {
	title: "h1",
	heading: "h2",
	subheading: "h3",
	quote: "blockquote",
};

/** Only pictures a page can show, judged by their content and not their name. */
function pictureType(data: Buffer): string | undefined {
	if (data.subarray(0, 4).equals(Buffer.from("89504e47", "hex"))) return "png";
	if (data.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "jpeg";
	if (/^GIF8[79]a/.test(data.toString("latin1", 0, 6))) return "gif";
	if (
		data.toString("latin1", 0, 4) === "RIFF" &&
		data.toString("latin1", 8, 12) === "WEBP"
	) {
		return "webp";
	}
	return undefined;
}

function roleCss(role: Role, look: RoleLook): string {
	const { rule } = look;
	return `.${role}{font:${look.italic ? "italic" : "normal"} ${look.bold ? 700 : 400} ${look.size}pt/${look.line} "${look.font}",sans-serif;color:#${look.color};margin:${look.before}pt 0 ${look.after}pt ${look.indent}pt;text-align:${look.align === "both" ? "justify" : look.align}${
		rule
			? `;border-${rule.side}:${rule.width}pt solid #${rule.color};padding-${rule.side}:${rule.space}pt`
			: ""
	}}`;
}

function css({ roles, margin, page, table }: Appearance, print: boolean) {
	return [
		`article{box-sizing:border-box;background:#fff;color:#${roles.text.color};overflow-wrap:break-word;${print ? "" : `max-width:${page.width}pt;padding:${margin}pt;`}}`,
		"[data-block]{white-space:pre-wrap;min-height:1em}",
		...ROLES.map((role) => roleCss(role, roles[role])),
		`.end{margin-bottom:${roles.text.after}pt}`,
		"[data-marker]{position:relative;padding-left:var(--step)}",
		"[data-marker]::before{content:attr(data-marker);position:absolute;left:0;font-weight:inherit}",
		`table{width:100%;border-collapse:collapse;margin:6pt 0 10pt}td{vertical-align:top;padding:3pt 5pt;border-bottom:.5pt solid #${table.rule}}tr{break-inside:avoid}td>[data-block]{margin-top:0;margin-bottom:0}`,
		`tr.first>td{border-bottom:1.5pt solid #${table.heading}${table.fill ? `;background:#${table.fill}` : ""}}`,
		"h1,h2,h3{break-after:avoid}img{max-width:100%;height:auto;display:block}",
		`.b{font-weight:700}.i{font-style:italic}.link{color:#${table.heading};text-decoration:underline}`,
		".missing{color:#5b6470;font-style:italic}",
		".u{text-decoration:underline}.s{text-decoration:line-through}.u.s{text-decoration:underline line-through}",
		".sup,.sub{font-size:.7em;line-height:0}.sup{vertical-align:super}.sub{vertical-align:sub}",
	].join("");
}

/**
 * A white page as a complete fragment. Blocks carry `data-block` and runs
 * carry `data-run`, so what is typed can be matched to the file.
 */
export function pageHtml(
	document: WordDocument,
	options: {
		appearance: Appearance;
		image: (part: string) => Buffer | undefined;
		/** Links work only where the page is meant to leave Nimble, as in a PDF. */
		links?: boolean;
	},
): string {
	const print = options.links === true;
	// The screen is capped for speed; a printed page must be whole.
	const blocks = print ? document.blocks : document.blocks.slice(0, MAX_BLOCKS);

	const run = (item: Run, index: number) => {
		const names = [
			item.bold ? "b" : "",
			item.italic ? "i" : "",
			item.link ? "link" : "",
			...(item.marks ?? []),
		].filter(Boolean);
		const look = names.length ? ` class="${names.join(" ")}"` : "";
		const text = encodeXml(item.text);
		return print && item.link && /^(?:https?:|mailto:)/i.test(item.link)
			? `<a data-run="${index}"${look} href="${encodeXml(item.link)}">${text}</a>`
			: `<span data-run="${index}"${look}${item.link && /^(?:https?:|mailto:|#)/i.test(item.link) ? ` data-link="${encodeXml(item.link)}"` : ""}>${text}</span>`;
	};

	const picture = ({ image }: Block) => {
		if (!image) return "";
		const data = options.image(image.part);
		const type = data && pictureType(data);
		if (!type) {
			return `<span class="missing" contenteditable="false">[${encodeXml(image.description || "A picture Nimble cannot show")}]</span>`;
		}
		const size =
			image.width && image.height
				? ` width="${image.width}" height="${image.height}"`
				: "";
		return `<img src="data:image/${type};base64,${data.toString("base64")}"${size} alt="${encodeXml(image.description)}">`;
	};

	const paragraph = (block: Block) => {
		const tag = TAGS[block.role] ?? "p";
		const step = 16 + (block.marker ?? "").length * 5;
		const marker = block.marker
			? ` data-marker="${encodeXml(block.marker)}" style="--step:${step}pt;margin-left:${12 + (block.level ?? 0) * 18}pt"`
			: "";
		const locked = block.locked ? ` data-locked="${block.locked}"` : "";
		const words = block.runs.map(run).join("");
		const isList = (item: Block | undefined) =>
			item?.role === "bullets" || item?.role === "numbers";
		const end = isList(block) && !isList(blocks[block.id]) ? " end" : "";
		return `<${tag} class="${block.role}${end}" data-block="${block.id}"${marker}${locked}>${picture(block)}${words || (block.image ? "" : "<br>")}</${tag}>`;
	};

	// The last block of each table shows whether another table is inside it.
	const last = new Map<number, number>();
	for (const [index, { cell }] of blocks.entries()) {
		if (cell) last.set(cell.table, index);
	}

	const render = (from: number, to: number, inside?: number): string => {
		const parts: string[] = [];
		for (let index = from; index <= to; index += 1) {
			const block = blocks[index] as Block;
			const { cell } = block;
			if (!cell || cell.table === inside) {
				parts.push(paragraph(block));
				continue;
			}
			const end = last.get(cell.table) ?? index;
			parts.push(table(index, end, cell.table));
			index = end;
		}
		return parts.join("");
	};

	const table = (from: number, to: number, number: number): string => {
		const starts: { index: number; cell: NonNullable<Block["cell"]> }[] = [];
		for (let index = from; index <= to; index += 1) {
			const { cell } = blocks[index] as Block;
			const open = starts.at(-1)?.cell;
			if (
				cell?.table === number &&
				(cell.row !== open?.row || cell.column !== open.column)
			) {
				starts.push({ index, cell });
			}
		}
		let html = "<table>";
		let row = 0;
		for (const [position, { index, cell }] of starts.entries()) {
			if (cell.row !== row) {
				html += `${row ? "</tr>" : ""}<tr${cell.row === 1 ? ' class="first"' : ""}>`;
				row = cell.row;
			}
			const end = (starts[position + 1]?.index ?? to + 1) - 1;
			html += `<td${cell.span ? ` colspan="${cell.span}"` : ""}>${render(index, end, number)}</td>`;
		}
		return `${html}</tr></table>`;
	};

	const cut =
		document.blocks.length > MAX_BLOCKS
			? `<p class="missing" contenteditable="false">Only the first ${MAX_BLOCKS.toLocaleString("en-GB")} paragraphs are shown here.</p>`
			: "";
	return `<style>${css(options.appearance, print)}</style><article>${render(0, blocks.length - 1)}${cut}</article>`;
}
