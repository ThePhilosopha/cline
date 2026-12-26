// @vitest-environment jsdom

import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSidecarContext } from "../../../sidecar/context";
import { FIXTURES } from "../../../sidecar/documents/fixtures";
import {
	checkOpenDocuments,
	handleDocumentCommand,
} from "../../../sidecar/documents/open-documents";
import {
	type Change,
	changeWord,
	readWord,
} from "../../../sidecar/documents/word-document";
import { createProject } from "../../../sidecar/projects";
import type { LiveSession, SidecarContext } from "../../../sidecar/types";
import { DocumentPanel } from "./document-panel";

// The real document engine on real files; only the wire is replaced.
const wire = vi.hoisted(() => ({
	invoke: vi.fn(),
	handlers: new Set<(payload: unknown) => void>(),
}));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: {
		invoke: wire.invoke,
		subscribe: (name: string, handler: (payload: unknown) => void) => {
			if (name === "document_changed") wire.handlers.add(handler);
			return () => wire.handlers.delete(handler);
		},
		subscribeTransportState: () => () => {},
	},
}));

const PATH = "Listing.docx";
let root: string;
let folder: string;
let id: string;
let ctx: SidecarContext;
let container: HTMLDivElement;
let view: Root;
let width = 1280;
let failNext: string | undefined;
const onClose = vi.fn();
const onAsk = vi.fn();
const target = () => join(folder, PATH);

beforeEach(async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
	Object.defineProperty(window, "innerWidth", {
		configurable: true,
		get: () => width,
	});
	width = 1280;
	failNext = undefined;
	onClose.mockReset();
	onAsk.mockReset();
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-page-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	mkdirSync(join(root, "home"));
	({ id, folder } = createProject({ name: "Harbour", goal: "" }));
	writeFileSync(target(), FIXTURES.listing?.() as Buffer);
	ctx = createSidecarContext(root);
	ctx.wsClients.add({
		data: { canApproveTools: true },
		send: (message: string) => {
			const { event } = JSON.parse(message);
			if (event?.name === "document_changed") {
				for (const handler of wire.handlers) handler(event.payload);
			}
		},
	} as never);
	wire.invoke.mockReset();
	wire.invoke.mockImplementation(async (command: string, args: never) => {
		if (command === "open_project_file") return true;
		if (command === "list_project_files")
			return { files: [], truncated: false };
		if (failNext && command !== "open_document") {
			const message = failNext;
			failNext = undefined;
			throw new Error(message);
		}
		return await handleDocumentCommand(ctx, command, args);
	});
	container = document.createElement("div");
	document.body.append(container);
	view = createRoot(container);
	await show();
	await until(() => expect(block(1)).toBeTruthy());
});

afterEach(async () => {
	await act(async () => view.unmount());
	await new Promise((resolve) => setTimeout(resolve, 5));
	container.remove();
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	rmSync(root, { recursive: true, force: true });
});

const show = (working = false) =>
	act(async () =>
		view.render(
			<DocumentPanel
				onAsk={onAsk}
				onClose={onClose}
				path={PATH}
				projectId={id}
				working={working}
			/>,
		),
	);
/** Lets React draw between looks, which one long act would hold back. */
const until = async (check: () => void) => {
	for (let tries = 150; ; tries -= 1) {
		await act(async () => await new Promise((done) => setTimeout(done, 10)));
		try {
			return check();
		} catch (error) {
			if (tries === 0) throw error;
		}
	}
};
const page = () =>
	(container.querySelector("iframe") as HTMLIFrameElement)
		?.contentDocument as Document;
const block = (number: number) =>
	page()?.querySelector<HTMLElement>(`[data-block="${number}"]`) as HTMLElement;
const words = (number: number) => block(number)?.textContent;
const saved = () => readWord(readFileSync(target())).blocks;
const savedWords = (number: number) =>
	saved()
		[number - 1]?.runs.map(({ text }) => text)
		.join("");
const text = () => document.body.textContent ?? "";
const button = (name: string) => {
	const found = [...document.querySelectorAll("button")].find(
		(item) =>
			item.textContent?.trim() === name ||
			item.getAttribute("aria-label") === name,
	);
	if (!found) throw new Error(`No button "${name}"`);
	return found;
};
const click = (name: string) => act(async () => button(name).click());
const sent = () =>
	wire.invoke.mock.calls
		.filter(([command]) => command === "change_document")
		.map(([, args]) => (args as { changes: Change[] }).changes);
const plain = (value: string) => [{ text: value, bold: false, italic: false }];

/** Puts the caret, or a selection, at letters of one paragraph. */
const select = (number: number, start: number, end = start) =>
	act(async () => {
		const element = block(number);
		element.focus();
		const at = (offset: number): [Node, number] => {
			const walker = page().createTreeWalker(element, 4);
			let left = offset;
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const { length } = node as Text;
				if (left <= length) return [node, left];
				left -= length;
			}
			return [element, 0];
		};
		const range = page().createRange();
		range.setStart(...at(start));
		range.setEnd(...at(end));
		const selection = page().getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		page().dispatchEvent(new Event("selectionchange"));
	});
const typeAt = async (number: number, offset: number, added: string) => {
	await select(number, offset);
	await act(async () => {
		const range = page().getSelection()?.getRangeAt(0) as Range;
		const node = range.startContainer;
		if (node.nodeType === 3)
			(node as Text).insertData(range.startOffset, added);
		else node.appendChild(page().createTextNode(added));
		block(number).dispatchEvent(new Event("input", { bubbles: true }));
	});
};
const leave = (number: number) => act(async () => block(number).blur());
const press = (key: string, more: KeyboardEventInit = {}) =>
	act(async () => {
		(page().activeElement ?? page().body).dispatchEvent(
			new KeyboardEvent("keydown", {
				key,
				bubbles: true,
				cancelable: true,
				...more,
			}),
		);
	});
const fire = (inputType: string, data?: string) => {
	const event = new Event("beforeinput", { bubbles: true, cancelable: true });
	Object.assign(event, { inputType, data });
	page().activeElement?.dispatchEvent(event);
};
const startJob = () =>
	ctx.liveSessions.set("job", {
		busy: true,
		status: "running",
		config: { workspaceRoot: folder, cwd: folder },
	} as unknown as LiveSession);
const reopen = async (data: Buffer) => {
	await act(async () => view.render(null));
	writeFileSync(target(), data);
	await show();
};

it("typing sends one change for that block only", async () => {
	await typeAt(1, 2, "A");
	await typeAt(1, 3, "B");
	expect(sent()).toEqual([]);
	await until(() => expect(savedWords(1)).toBe("14AB Harbour Lane"));
	expect(sent()).toHaveLength(1);
	expect(sent()[0]).toMatchObject([{ do: "text", id: 1 }]);
	await until(() => expect(text()).toContain("Saved"));
});

it("bold on part of a paragraph keeps the other runs", async () => {
	const length = words(3)?.length ?? 0;
	await select(3, 0, 1);
	await press("b", { metaKey: true });
	await leave(3);
	await until(() => expect(saved()[2]?.runs[0]?.bold).toBe(true));
	const runs = saved()[2]?.runs ?? [];
	expect(runs.map((run) => run.text).join("")).toHaveLength(length);
	expect(runs.find(({ link }) => link)?.text).toBe("sea views");
	expect(runs.find((run) => run.text === "bright")?.bold).toBe(true);
});

it("bold is a step of its own to undo", async () => {
	await typeAt(2, 5, "!");
	await select(2, 0, 5);
	await press("b", { metaKey: true });
	await press("z", { metaKey: true });
	await until(() =>
		expect(saved()[1]?.runs.map((run) => [run.text, run.bold])).toEqual([
			["Rooms!", false],
		]),
	);
	await until(() => expect(words(2)).toBe("Rooms!"));
});

it("pasted web content arrives as plain text", async () => {
	await select(2, 5);
	await act(async () => {
		const event = new Event("paste", { bubbles: true, cancelable: true });
		Object.assign(event, {
			clipboardData: {
				getData: (type: string) =>
					type === "text/plain"
						? " and halls\n\nSecond line"
						: "<b onclick=alert(1)>and halls</b>",
			},
		});
		block(2).dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
	});
	await until(() => expect(savedWords(2)).toBe("Rooms and halls"));
	expect(savedWords(3)).toBe("Second line");
	await until(() => expect(words(3)).toBe("Second line"));
	expect(page().querySelector("[onclick]")).toBeNull();
});

it("a failed save keeps the typed text and offers Try again", async () => {
	failNext = "Nimble could not save this file.";
	await typeAt(2, 5, " upstairs");
	await leave(2);
	await until(() =>
		expect(text()).toContain("Nimble could not save this file."),
	);
	expect(words(2)).toBe("Rooms upstairs");
	expect(savedWords(2)).toBe("Rooms");
	await click("Try again");
	await until(() => expect(savedWords(2)).toBe("Rooms upstairs"));
	expect(words(2)).toBe("Rooms upstairs");
});

it("no PDF is made while typed words are not saved", async () => {
	failNext = "Nimble could not save this file.";
	await typeAt(2, 5, " upstairs");
	await leave(2);
	await until(() =>
		expect(text()).toContain("Nimble could not save this file."),
	);
	await click("Save as PDF");
	await until(() =>
		expect(text()).toContain("Your last changes are not saved yet."),
	);
	expect(text()).not.toContain("beside this document");
});

it("a file changed elsewhere reloads and says so", async () => {
	const changed = changeWord(readFileSync(target()), [
		{ do: "insert", after: 1, role: "text", runs: plain("From Word") },
	]);
	await typeAt(2, 5, " typed");
	writeFileSync(target(), changed);
	await leave(2);
	await until(() => expect(words(2)).toBe("From Word"));
	expect(text()).toContain("This document has changed");
	// Nothing typed vanishes silently, and nothing lands in the wrong paragraph.
	expect(text()).toContain("Rooms typed");
	expect(readFileSync(target()).equals(changed)).toBe(true);
});

it("read-only shows the reason", async () => {
	startJob();
	await act(async () => await checkOpenDocuments(ctx));
	await until(() =>
		expect(text()).toContain("Nimble is working in this project."),
	);
	expect(page().querySelector('[contenteditable="true"]')).toBeNull();
	expect(button("Bold").disabled).toBe(true);
	ctx.liveSessions.clear();
	await act(async () => await checkOpenDocuments(ctx));
	await until(() =>
		expect(page().querySelector('[contenteditable="true"]')).toBeTruthy(),
	);
});

it("closing waits for the last save", async () => {
	onClose.mockImplementation(() =>
		expect(savedWords(1)).toBe("New 14 Harbour Lane"),
	);
	await typeAt(1, 0, "New ");
	await click("Close");
	await until(() => expect(onClose).toHaveBeenCalledTimes(1));
	expect(savedWords(1)).toBe("New 14 Harbour Lane");
});

it("a page that is taken away still saves what was typed", async () => {
	await typeAt(1, 0, "New ");
	await act(async () => view.render(null));
	await until(() => expect(savedWords(1)).toBe("New 14 Harbour Lane"));
});

it("locked blocks cannot be typed in and say why", async () => {
	await reopen(FIXTURES.boxes?.() as Buffer);
	await until(() => expect(page().querySelector("[data-locked]")).toBeTruthy());
	const locked = page().querySelector<HTMLElement>("[data-locked]");
	expect(locked?.getAttribute("contenteditable")).not.toBe("true");
	expect(locked?.dataset.why).toContain("Word");
});

it("Ask about this fills the request box without sending", async () => {
	expect(button("Ask about this").disabled).toBe(true);
	await select(3, 2, 16);
	await click("Ask about this");
	expect(onAsk).toHaveBeenCalledWith(
		'About this passage in Listing.docx: "bright kitchen"',
	);
	expect(wire.invoke.mock.calls.map(([command]) => command)).toEqual([
		"open_document",
	]);
});

it("hidden parts are listed in words, and saving a PDF names what it leaves out", async () => {
	await reopen(FIXTURES.boxes?.() as Buffer);
	await until(() => expect(text()).toContain("This document also has"));
	expect(text()).toContain("not shown here");
	await click("Save as PDF");
	expect(text()).toContain("The PDF will not include");
	wire.invoke.mockImplementation(async () => ({ path: "Listing.pdf" }));
	await click("Save anyway");
	await until(() => expect(text()).toContain("Listing.pdf"));
	expect(wire.invoke).toHaveBeenLastCalledWith(
		"save_document_pdf",
		{ id, path: PATH, leaveOutHidden: true },
		expect.anything(),
	);
});

it("at 375 pixels the page fills the window and Back returns", async () => {
	width = 375;
	await reopen(readFileSync(target()));
	await until(() => expect(block(1)).toBeTruthy());
	expect(container.querySelector("aside")?.className).toContain("fixed");
	await click("Back");
	await until(() => expect(onClose).toHaveBeenCalled());
});

it("blocks changed by a job stay marked until the next request", async () => {
	const marked = () =>
		[...page().querySelectorAll("[data-changed]")].map(
			({ textContent }) => textContent,
		);
	await show(true);
	writeFileSync(
		target(),
		changeWord(readFileSync(target()), [
			{ do: "text", id: 2, runs: plain("Bright rooms") },
		]),
	);
	await act(async () => await checkOpenDocuments(ctx));
	await show(false);
	await until(() => expect(marked()).toEqual(["Bright rooms"]));
	expect(text()).toContain("1 changed paragraph is marked");
	await typeAt(1, 0, "At ");
	await leave(1);
	await until(() => expect(savedWords(1)).toContain("At "));
	expect(marked()).toEqual(["Bright rooms"]);
	await show(true);
	expect(marked()).toEqual([]);
});

it("Escape leaves the page, and Tab reaches every control", async () => {
	await select(1, 0);
	await press("Escape");
	expect(document.activeElement).toBe(button("Close"));
	const stops = [
		...page().querySelectorAll<HTMLElement>('[contenteditable="true"]'),
	];
	expect(stops.filter(({ tabIndex }) => tabIndex === 0)).toHaveLength(1);
	for (const name of ["Design", "Save as PDF", "Open in your app", "Bold"]) {
		expect(button(name).tabIndex).toBe(0);
	}
	await select(1, words(1)?.length ?? 0);
	await press("ArrowDown");
	expect(page().activeElement).toBe(block(2));
});

it("Enter makes a paragraph, keeps fast typing, and Backspace joins it again", async () => {
	const count = saved().length;
	await select(5, 3);
	await act(async () => {
		fire("insertParagraph");
		// Typed before the new paragraph is back.
		fire("insertText", "X");
		fire("insertText", "Y");
	});
	await until(() => expect(words(6)).toBe("XY bathrooms"));
	await leave(6);
	await until(() => expect(savedWords(6)).toBe("XY bathrooms"));
	expect(savedWords(5)).toBe("Two");
	expect(saved()).toHaveLength(count + 1);
	expect(saved()[5]?.role).toBe("bullets");
	await select(6, 0);
	await press("Backspace");
	await until(() => expect(savedWords(5)).toBe("TwoXY bathrooms"));
	expect(saved()).toHaveLength(count);
});

it("Shift Enter starts a new line in the same paragraph", async () => {
	const count = saved().length;
	await select(2, 5);
	await act(async () => fire("insertLineBreak"));
	await leave(2);
	await until(() => expect(savedWords(2)).toBe("Rooms\n"));
	expect(saved()).toHaveLength(count);
});

it("undo and redo go through the file, and the kind of paragraph can change", async () => {
	await typeAt(2, 5, "!");
	await press("z", { metaKey: true });
	await until(() => expect(words(2)).toBe("Rooms"));
	expect(savedWords(2)).toBe("Rooms");
	await click("Redo");
	await until(() => expect(words(2)).toBe("Rooms!"));
	await select(2, 1);
	const kind = document.querySelector("select") as HTMLSelectElement;
	expect(kind.value).toBe("heading");
	await act(async () => {
		kind.value = "quote";
		kind.dispatchEvent(new Event("change", { bubbles: true }));
	});
	await until(() => expect(saved()[1]?.role).toBe("quote"));
	await until(() => expect(block(2).tagName).toBe("BLOCKQUOTE"));
});

it("a new design keeps every word", async () => {
	const was = saved().map(({ runs }) => runs.map((run) => run.text).join(""));
	await click("Design");
	await until(() => expect(text()).toContain("Match another document"));
	await click("Report, Teal");
	await until(() =>
		expect(page().querySelector("style")?.textContent).toMatch(/0F766E/i),
	);
	expect(
		saved().map(({ runs }) => runs.map((run) => run.text).join("")),
	).toEqual(was);
});

it("a file that is not a readable document says so in words", async () => {
	await reopen(readFileSync(target()).subarray(0, 100));
	await until(() =>
		expect(container.querySelector('[role="alert"]')?.textContent).toMatch(
			/damaged|password/,
		),
	);
});

it("a password-protected file says to open it in Word", async () => {
	writeFileSync(target(), Buffer.from("d0cf11e0a1b11ae1", "hex"));
	await act(async () => view.unmount());
	view = createRoot(container);
	await show();
	await until(() =>
		expect(container.textContent).toContain(
			"This document has a password. Open it in Word.",
		),
	);
});
