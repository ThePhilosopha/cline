import type {
	Block,
	Change,
	Role,
	Run,
} from "../../../sidecar/documents/word-document";

const SAVE_AFTER_MS = 800;

/** Text inside one paragraph, by letters from its start. */
type Range = { id: number; start: number; end: number };
export type Shown = { html: string; blocks: Block[] };
export type Selected = {
	text: string;
	/** Missing while the words chosen span several paragraphs. */
	role?: Role;
	bold: boolean;
	italic: boolean;
	/** Why this paragraph cannot be typed in. */
	why?: string;
};
export type EditorHandlers = {
	/** Resolves with the saved document, once it has been saved. */
	change(changes: Change[]): Promise<Shown | undefined>;
	undo(): Promise<Shown | undefined>;
	redo(): Promise<Shown | undefined>;
	select(selected: Selected | null): void;
	leave(): void;
};

const WHY: Record<NonNullable<Block["locked"]>, string> = {
	"tracked-changes": "Edit this part in Word. It has tracked changes.",
	field: "Edit this part in Word. Word fills it in.",
	special: "Edit this part in Word.",
};
const WHY_PICTURE = "Edit this part in Word. It holds a picture.";

const FRAME_CSS = `
html{background:transparent;height:100%}
body{margin:0;padding:24px;box-sizing:border-box;min-height:100%;display:flex;justify-content:center;align-items:flex-start}
article{flex:0 1 auto;width:100%;box-shadow:0 1px 3px rgba(0,0,0,.35),0 12px 32px rgba(0,0,0,.28);cursor:text}
[contenteditable]{outline:none}
[contenteditable]:focus-visible{outline:1px solid #b9c6da;outline-offset:3px}
[data-changed]{position:relative}
[data-changed]::after{content:"";position:absolute;left:-10px;top:0;bottom:0;width:3px;background:#1d4ed8}
[data-locked]{cursor:default}
[data-locked]::after{content:"Edit this part in Word";display:block;font:italic 8pt/1.4 Arial,sans-serif;color:#5b6470;text-align:left}
@media (max-width:640px){body{padding:12px}article{padding:28px 24px!important}}
`;

const sameLook = (a: Run, b: Run) =>
	a.bold === b.bold && a.italic === b.italic && a.link === b.link;

function merged(runs: Run[]): Run[] {
	const out: Run[] = [];
	for (const run of runs) {
		const last = out.at(-1);
		if (!run.text) continue;
		if (last && sameLook(last, run)) last.text += run.text;
		else out.push({ ...run });
	}
	return out;
}

function cut(runs: Run[], start: number, end = Infinity): Run[] {
	let at = 0;
	return merged(
		runs.map((run) => {
			const from = at;
			at += run.text.length;
			return {
				...run,
				text: run.text.slice(
					Math.max(0, start - from),
					Math.max(0, end - from),
				),
			};
		}),
	);
}

const wordsOf = (runs: Run[]) => runs.map(({ text }) => text).join("");

/** Words, bold, italic and links, however the browser happened to write them. */
function readRuns(block: Element): Run[] {
	const runs: Run[] = [];
	const visit = (node: Node, look: Omit<Run, "text">) => {
		if (node.nodeType === 3) {
			runs.push({ text: node.nodeValue ?? "", ...look });
			return;
		}
		if (node.nodeType !== 1) return;
		const element = node as HTMLElement;
		if (element.tagName === "BR") {
			// The last one only gives an empty line its height.
			if (!isLast(element, block)) runs.push({ text: "\n", ...look });
			return;
		}
		const weight = element.style.fontWeight;
		const link = element.dataset.link ?? look.link;
		const inside: Omit<Run, "text"> = {
			bold:
				look.bold ||
				element.classList.contains("b") ||
				/^(?:B|STRONG)$/.test(element.tagName) ||
				weight === "bold" ||
				Number(weight) >= 600,
			italic:
				look.italic ||
				element.classList.contains("i") ||
				/^(?:I|EM)$/.test(element.tagName) ||
				element.style.fontStyle === "italic",
			...(link ? { link } : {}),
		};
		for (const child of element.childNodes) visit(child, inside);
	};
	for (const child of block.childNodes) {
		visit(child, { bold: false, italic: false });
	}
	return merged(runs);
}

function isLast(node: Node, block: Element): boolean {
	for (let at: Node = node; at !== block; at = at.parentNode as Node) {
		if (at.nextSibling) return false;
	}
	return true;
}

function writeRuns(block: HTMLElement, runs: Run[]): void {
	const { ownerDocument } = block;
	const spans = runs.map((run, index) => {
		const span = ownerDocument.createElement("span");
		span.dataset.run = String(index);
		span.className = [
			run.bold ? "b" : "",
			run.italic ? "i" : "",
			run.link ? "link" : "",
		]
			.filter(Boolean)
			.join(" ");
		if (run.link) span.dataset.link = run.link;
		span.textContent = run.text;
		return span;
	});
	const words = wordsOf(runs);
	block.replaceChildren(
		...spans,
		...(words && !words.endsWith("\n")
			? []
			: [ownerDocument.createElement("br")]),
	);
}

/**
 * The white page people type on. It shows what the sidecar drew, turns typing
 * into changes to numbered paragraphs, and never redraws unsaved words.
 */
export class PaperEditor {
	private readonly doc: Document;
	private html = "";
	private blocks: Block[] = [];
	private editable = false;
	private changed = new Set<string>();
	/** Paragraphs whose words are not in the file yet. */
	private readonly dirty = new Set<number>();
	private readonly saving = new Map<number, number>();
	private timer: ReturnType<typeof setTimeout> | undefined;
	/** Paragraph numbers are about to move, so typing waits its turn. */
	private busy = false;
	private waiting = "";
	private last: Range | undefined;
	private readonly stops: (() => void)[] = [];

	constructor(
		frame: HTMLIFrameElement,
		private readonly handlers: EditorHandlers,
	) {
		this.doc = frame.contentDocument as Document;
		const { doc } = this;
		doc.documentElement.lang = "en-GB";
		const base = doc.createElement("style");
		base.dataset.base = "";
		base.textContent = FRAME_CSS;
		doc.head.replaceChildren(doc.createElement("style"), base);
		doc.body.replaceChildren(doc.createElement("article"));
		const listen = <K extends keyof DocumentEventMap>(
			name: K,
			handler: (event: DocumentEventMap[K]) => void,
		) => {
			doc.addEventListener(name, handler);
			this.stops.push(() => doc.removeEventListener(name, handler));
		};
		listen("beforeinput", this.onBeforeInput);
		listen("input", this.onInput);
		listen("keydown", this.onKeyDown);
		listen("paste", this.onPaste);
		listen("focusin", this.onFocus);
		listen("focusout", this.flush);
		listen("click", this.onClick);
		listen("selectionchange", this.report);
		// A dropped file must never replace the page.
		listen("dragover", prevent);
		listen("drop", prevent);
	}

	/** Saves the last words and lets go of the page. */
	close(): void {
		this.flush();
		for (const stop of this.stops) stop();
	}

	private block(id: number): HTMLElement | null {
		return this.doc.querySelector<HTMLElement>(`[data-block="${id}"]`);
	}

	private canType(id: number): boolean {
		return this.block(id)?.getAttribute("contenteditable") === "true";
	}

	show(
		{ html, blocks }: Shown,
		editable = this.editable,
		changed = this.changed,
	): void {
		const flags = editable !== this.editable || changed !== this.changed;
		if (html === this.html && !flags) return;
		this.editable = editable;
		this.changed = changed;
		const back = this.doc.activeElement?.hasAttribute("data-block")
			? this.selection()
			: undefined;
		if (html !== this.html) {
			this.html = html;
			this.blocks = blocks;
			this.draw(html);
		}
		this.prepare();
		if (back && this.canType(back.id)) this.place(back);
	}

	private draw(html: string): void {
		const { doc } = this;
		const next = new DOMParser().parseFromString(html, "text/html");
		const style = doc.head.querySelector("style:not([data-base])");
		if (style)
			style.textContent = next.querySelector("style")?.textContent ?? "";
		const old = doc.querySelectorAll<HTMLElement>("[data-block]");
		const fresh = next.querySelectorAll<HTMLElement>("[data-block]");
		if (old.length !== fresh.length || old.length === 0) {
			this.dirty.clear();
			const article = next.querySelector("article");
			if (article) {
				doc.querySelector("article")?.replaceWith(doc.adoptNode(article));
			}
			return;
		}
		const signature = (element: HTMLElement) =>
			JSON.stringify([
				element.tagName,
				element.className,
				element.dataset.marker,
				element.style.cssText,
				element.dataset.locked,
				readRuns(element),
			]);
		fresh.forEach((element, index) => {
			const current = old[index] as HTMLElement;
			const id = index + 1;
			if (this.dirty.has(id) || this.saving.has(id)) return;
			if (signature(element) !== signature(current)) {
				current.replaceWith(doc.adoptNode(element));
			}
		});
	}

	private prepare(): void {
		let stop = false;
		for (const element of this.doc.querySelectorAll<HTMLElement>(
			"[data-block]",
		)) {
			const block = this.blocks[Number(element.dataset.block) - 1];
			const why = block?.locked
				? WHY[block.locked]
				: block?.image
					? WHY_PICTURE
					: undefined;
			if (why) element.dataset.why = why;
			if (this.editable && !why) {
				element.setAttribute("contenteditable", "true");
				element.tabIndex = stop ? -1 : 0;
				stop = true;
			} else {
				element.removeAttribute("contenteditable");
				element.removeAttribute("tabindex");
			}
			const words = element.textContent ?? "";
			element.toggleAttribute(
				"data-changed",
				words !== "" && this.changed.has(words),
			);
		}
		// Reading by keyboard needs one stop too.
		const article = this.doc.querySelector("article");
		if (stop) article?.removeAttribute("tabindex");
		else article?.setAttribute("tabindex", "0");
	}

	/** Saves what has been typed so far. */
	readonly flush = (): void => {
		clearTimeout(this.timer);
		const changes = [...this.dirty].flatMap((id): Change[] => {
			const element = this.block(id);
			return element ? [{ do: "text", id, runs: readRuns(element) }] : [];
		});
		this.dirty.clear();
		if (changes.length) void this.save(changes);
	};

	private async save(changes: Change[]): Promise<Shown | undefined> {
		const ids = changes.flatMap((change) =>
			change.do === "text" ? [change.id] : [],
		);
		for (const id of ids) this.saving.set(id, (this.saving.get(id) ?? 0) + 1);
		const shown = await this.handlers.change(changes);
		for (const id of ids) {
			const left = (this.saving.get(id) ?? 1) - 1;
			if (left) this.saving.set(id, left);
			else this.saving.delete(id);
		}
		return shown;
	}

	private markDirty(id: number): void {
		this.dirty.add(id);
		this.block(id)?.removeAttribute("data-changed");
		clearTimeout(this.timer);
		this.timer = setTimeout(this.flush, SAVE_AFTER_MS);
	}

	/** For work that can move paragraphs: typing waits until it is drawn. */
	private async redraw(
		work: () => Promise<Shown | undefined>,
		caret?: Range,
	): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		const back = caret ?? this.last;
		try {
			const shown = await work();
			if (shown) this.show(shown);
		} finally {
			this.busy = false;
		}
		if (back && this.canType(back.id)) this.place(back);
		const typed = this.waiting;
		this.waiting = "";
		if (!typed) return;
		const [line = "", ...rest] = typed.split("\n");
		if (line) this.insert(line);
		if (rest.length) {
			this.split();
			this.waiting = rest.join("\n");
		}
	}

	/** Changes that add, remove or restyle paragraphs, with any words typed. */
	private restructure(changes: Change[], caret: Range): void {
		if (this.busy) return;
		for (const change of changes) {
			if (change.do !== "insert") this.dirty.delete(change.id);
		}
		this.flush();
		void this.redraw(() => this.save(changes), caret);
	}

	readonly undo = (): void => {
		this.flush();
		void this.redraw(this.handlers.undo);
	};

	readonly redo = (): void => {
		this.flush();
		void this.redraw(this.handlers.redo);
	};

	private selection(): Range | undefined {
		const selection = this.doc.getSelection();
		if (!selection?.rangeCount) return undefined;
		const range = selection.getRangeAt(0);
		const { startContainer: node } = range;
		const element = (
			node.nodeType === 1 ? (node as Element) : node.parentElement
		)?.closest<HTMLElement>("[data-block]");
		if (!element) return undefined;
		const until = (container: Node, offset: number) => {
			if (!element.contains(container)) return element.textContent?.length ?? 0;
			const before = this.doc.createRange();
			before.selectNodeContents(element);
			before.setEnd(container, offset);
			return before.toString().length;
		};
		return {
			id: Number(element.dataset.block),
			start: until(node, range.startOffset),
			end: until(range.endContainer, range.endOffset),
		};
	}

	private place({ id, start, end }: Range): void {
		const element = this.block(id);
		if (!element) return;
		if (this.doc.activeElement !== element) element.focus();
		const at = (offset: number): [Node, number] => {
			const walker = this.doc.createTreeWalker(element, 4);
			let left = offset;
			let found: [Node, number] = [element, 0];
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const { length } = node as Text;
				found = [node, Math.min(left, length)];
				if (left <= length) break;
				left -= length;
			}
			return found;
		};
		const range = this.doc.createRange();
		range.setStart(...at(start));
		range.setEnd(...at(end));
		const selection = this.doc.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		this.last = { id, start, end };
	}

	/** The selection if it is in a paragraph that can be changed. */
	private current():
		| (Range & { element: HTMLElement; runs: Run[] })
		| undefined {
		const range = this.selection() ?? this.last;
		const element = range && this.block(range.id);
		return range && element && this.canType(range.id)
			? { ...range, element, runs: readRuns(element) }
			: undefined;
	}

	private insert(text: string): void {
		const at = this.current();
		if (!at) return;
		const before = cut(at.runs, 0, at.start);
		const look = before.at(-1) ??
			at.runs[0] ?? { bold: false, italic: false, text: "" };
		writeRuns(
			at.element,
			merged([...before, { ...look, text }, ...cut(at.runs, at.end)]),
		);
		const caret = at.start + text.length;
		this.place({ id: at.id, start: caret, end: caret });
		this.markDirty(at.id);
	}

	/** Several lines become several paragraphs. */
	private insertLines(lines: string[]): void {
		const at = this.current();
		const [first = "", ...rest] = lines;
		const last = rest.pop();
		if (!at || last === undefined) {
			this.insert(first);
			return;
		}
		const role = this.blocks[at.id - 1]?.role ?? "text";
		const next = /^(?:title|heading|subheading)$/.test(role) ? "text" : role;
		const line = (text: string): Run => ({ text, bold: false, italic: false });
		this.restructure(
			[
				{
					do: "text",
					id: at.id,
					runs: merged([...cut(at.runs, 0, at.start), line(first)]),
				},
				...rest.map((text) => ({
					do: "insert" as const,
					after: at.id,
					role: next,
					runs: [line(text)],
				})),
				{
					do: "insert",
					after: at.id,
					role: next,
					runs: merged([line(last), ...cut(at.runs, at.end)]),
				},
			],
			{ id: at.id + rest.length + 1, start: last.length, end: last.length },
		);
	}

	private split(): void {
		const at = this.current();
		if (!at) return;
		const role = this.blocks[at.id - 1]?.role ?? "text";
		const start = { start: 0, end: 0 };
		// Enter on an empty list line ends the list.
		if (!at.runs.length && /^(?:bullets|numbers)$/.test(role)) {
			this.restructure([{ do: "role", id: at.id, role: "text" }], {
				id: at.id,
				...start,
			});
			return;
		}
		const tail = cut(at.runs, at.end);
		this.restructure(
			[
				{ do: "text", id: at.id, runs: cut(at.runs, 0, at.start) },
				{
					do: "insert",
					after: at.id,
					role:
						!tail.length && /^(?:title|heading|subheading|quote)$/.test(role)
							? "text"
							: role,
					runs: tail,
				},
			],
			{ id: at.id + 1, ...start },
		);
	}

	private join(first: number, second: number): void {
		const a = this.block(first);
		const b = this.block(second);
		const cell = (id: number) => JSON.stringify(this.blocks[id - 1]?.cell);
		if (
			!a ||
			!b ||
			!this.canType(first) ||
			!this.canType(second) ||
			cell(first) !== cell(second)
		) {
			return;
		}
		const runs = readRuns(a);
		const { length } = wordsOf(runs);
		this.restructure(
			[
				{ do: "text", id: first, runs: merged([...runs, ...readRuns(b)]) },
				{ do: "delete", id: second },
			],
			{ id: first, start: length, end: length },
		);
	}

	/** Bold or italic for the words chosen, or for the word at the caret. */
	format(kind: "bold" | "italic"): void {
		const at = this.current();
		if (!at || this.busy) return;
		let { start, end } = at;
		if (start === end) {
			const words = wordsOf(at.runs);
			while (start > 0 && /\S/.test(words[start - 1] ?? "")) start -= 1;
			while (end < words.length && /\S/.test(words[end] ?? "")) end += 1;
			if (start === end) return;
		}
		// Words typed before are a step of their own to undo.
		this.flush();
		const chosen = cut(at.runs, start, end);
		const on = !chosen.every((run) => run[kind]);
		writeRuns(
			at.element,
			merged([
				...cut(at.runs, 0, start),
				...chosen.map((run) => ({ ...run, [kind]: on })),
				...cut(at.runs, end),
			]),
		);
		this.place(at);
		this.markDirty(at.id);
		this.report();
	}

	setRole(role: Role): void {
		const at = this.current();
		if (!at || this.blocks[at.id - 1]?.role === role) return;
		this.flush();
		this.restructure([{ do: "role", id: at.id, role }], at);
	}

	private readonly report = (): void => {
		const range = this.selection();
		if (range) this.last = range;
		const selection = this.doc.getSelection();
		if (!range || !selection) {
			this.handlers.select(null);
			return;
		}
		const element = this.block(range.id);
		const runs = element ? readRuns(element) : [];
		const chosen =
			range.start === range.end
				? cut(runs, Math.max(0, range.start - 1), Math.max(1, range.start))
				: cut(runs, range.start, range.end);
		this.handlers.select({
			text: selection.toString(),
			...(this.canType(range.id)
				? { role: this.blocks[range.id - 1]?.role }
				: {}),
			bold: chosen.length > 0 && chosen.every(({ bold }) => bold),
			italic: chosen.length > 0 && chosen.every(({ italic }) => italic),
			...(this.editable && element?.dataset.why
				? { why: element.dataset.why }
				: {}),
		});
	};

	private readonly onFocus = (event: Event): void => {
		const element = event.target as HTMLElement;
		if (element.getAttribute("contenteditable") !== "true") return;
		for (const other of this.doc.querySelectorAll<HTMLElement>(
			'[contenteditable="true"][tabindex="0"]',
		)) {
			other.tabIndex = -1;
		}
		element.tabIndex = 0;
	};

	private readonly onClick = (event: Event): void => {
		const why = (event.target as Element).closest<HTMLElement>("[data-why]");
		if (why && this.editable) {
			this.handlers.select({
				text: "",
				bold: false,
				italic: false,
				why: why.dataset.why,
			});
		}
	};

	private readonly onInput = (event: Event): void => {
		const element = (event.target as Element).closest<HTMLElement>(
			"[data-block]",
		);
		if (element) this.markDirty(Number(element.dataset.block));
	};

	private readonly onBeforeInput = (event: InputEvent): void => {
		const { inputType } = event;
		if (this.busy) {
			event.preventDefault();
			if (inputType === "insertText") this.waiting += event.data ?? "";
			if (inputType === "insertParagraph") this.waiting += "\n";
			return;
		}
		const actions: Record<string, () => void> = {
			insertParagraph: () => this.split(),
			insertLineBreak: () => this.insert("\n"),
			formatBold: () => this.format("bold"),
			formatItalic: () => this.format("italic"),
			historyUndo: this.undo,
			historyRedo: this.redo,
		};
		const action = actions[inputType];
		if (action || /^format|^insertFrom(?!Composition)/.test(inputType)) {
			event.preventDefault();
			action?.();
		}
	};

	private readonly onPaste = (event: ClipboardEvent): void => {
		event.preventDefault();
		if (this.busy) return;
		const text = event.clipboardData?.getData("text/plain") ?? "";
		const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split(/\n+/);
		if (text) this.insertLines(lines);
	};

	private readonly onKeyDown = (event: KeyboardEvent): void => {
		if (event.isComposing) return;
		const key = event.key.toLowerCase();
		const act = (work: () => void) => {
			event.preventDefault();
			work();
		};
		if (key === "escape") {
			act(this.handlers.leave);
			return;
		}
		if ((event.metaKey || event.ctrlKey) && !event.altKey && this.editable) {
			if (key === "b") act(() => this.format("bold"));
			if (key === "i") act(() => this.format("italic"));
			if (key === "z") act(event.shiftKey ? this.redo : this.undo);
			return;
		}
		if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
			return;
		const at = this.current();
		if (!at || at.start !== at.end) return;
		if (this.busy) {
			if (key === "backspace" || key === "delete") event.preventDefault();
			return;
		}
		const { length } = wordsOf(at.runs);
		const first = at.start === 0;
		const last = at.start >= length;
		if (key === "backspace" && first) act(() => this.join(at.id - 1, at.id));
		else if (key === "delete" && last) act(() => this.join(at.id, at.id + 1));
		else if (
			(key === "arrowup" && this.atEdge("top", first)) ||
			(key === "arrowleft" && first)
		)
			this.move(event, at.element, -1);
		else if (
			(key === "arrowdown" && this.atEdge("bottom", last)) ||
			(key === "arrowright" && last)
		)
			this.move(event, at.element, 1);
	};

	/** Whether the caret is on the first or last line of its paragraph. */
	private atEdge(side: "top" | "bottom", atEnd: boolean): boolean {
		if (atEnd) return true;
		const range = this.doc.getSelection()?.getRangeAt(0);
		const caret = range?.getClientRects?.()[0];
		const node = range?.startContainer;
		const box = (node?.nodeType === 1 ? (node as Element) : node?.parentElement)
			?.closest("[data-block]")
			?.getBoundingClientRect();
		return Boolean(
			caret && box && Math.abs(caret[side] - box[side]) < caret.height * 0.75,
		);
	}

	private move(event: Event, from: HTMLElement, step: 1 | -1): void {
		const all = [
			...this.doc.querySelectorAll<HTMLElement>('[contenteditable="true"]'),
		];
		const next = all[all.indexOf(from) + step];
		if (!next) return;
		event.preventDefault();
		const offset = step === 1 ? 0 : (next.textContent?.length ?? 0);
		this.place({
			id: Number(next.dataset.block),
			start: offset,
			end: offset,
		});
		next.scrollIntoView?.({ block: "nearest" });
	}

	focus(): void {
		(
			this.doc.querySelector<HTMLElement>('[tabindex="0"]') ?? this.doc.body
		).focus();
	}
}

function prevent(event: Event): void {
	event.preventDefault();
}
