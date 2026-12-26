import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractDocumentText, openOfficeZip } from "@cline/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCommand } from "../commands";
import { createSidecarContext } from "../context";
import { createProject, listProjects } from "../projects";
import type { LiveSession, SidecarContext } from "../types";
import { FIXTURES } from "./fixtures";
import {
	checkOpenDocuments,
	type OpenDocument,
	saveOver,
} from "./open-documents";
import { type Change, changeWord, readWord } from "./word-document";

let root: string;
let folder: string;
let id: string;
let ctx: SidecarContext;
let sent: { name: string; payload: unknown }[];
const file = (name: string) => join(folder, name);
const PATH = "Listing.docx";

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-documents-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	mkdirSync(join(root, "home"));
	({ id, folder } = createProject({ name: "Harbour", goal: "" }));
	writeFileSync(file(PATH), FIXTURES.listing?.() as Buffer);
	writeFileSync(file("Contract.docx"), FIXTURES.contract?.() as Buffer);
	ctx = createSidecarContext(root);
	sent = [];
	ctx.wsClients.add({
		data: { canApproveTools: true },
		send: (message: string) => {
			sent.push(JSON.parse(message).event ?? JSON.parse(message));
		},
	} as never);
});

afterEach(async () => {
	await call("close_document").catch(() => {});
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const call = <T = OpenDocument>(
	command: string,
	args: Record<string, unknown> = {},
	trusted = true,
) =>
	handleCommand(ctx, command, { id, path: PATH, ...args }, {
		connection: { data: { canApproveTools: trusted }, send: vi.fn() },
	} as never) as Promise<T>;
const title = (text: string): Change[] => [
	{ do: "text", id: 1, runs: [{ text, bold: false, italic: false }] },
];
const readTitle = () =>
	readWord(readFileSync(file(PATH))).blocks[0]?.runs[0]?.text;
const startJob = () =>
	ctx.liveSessions.set("s1", {
		config: { cwd: folder, workspaceRoot: folder },
		messages: [],
		promptsInQueue: [],
		busy: true,
		startedAt: 0,
		status: "running",
	} as unknown as LiveSession);

describe("open documents", () => {
	it("opens, changes and saves", async () => {
		const open = await call("open_document");
		expect(open).toMatchObject({
			path: PATH,
			name: PATH,
			hidden: [],
			canUndo: false,
			canRedo: false,
		});
		expect(open.html).toContain("14 Harbour Lane");
		const next = await call("change_document", {
			fingerprint: open.fingerprint,
			changes: title("16 Harbour Lane"),
		});
		expect(next.canUndo).toBe(true);
		expect(next.fingerprint).not.toBe(open.fingerprint);
		expect(readTitle()).toBe("16 Harbour Lane");
	});

	it("a save is refused when the file changed", async () => {
		const open = await call("open_document");
		const other = changeWord(readFileSync(file(PATH)), title("From Word"));
		writeFileSync(file(PATH), other);
		await expect(
			call("change_document", {
				fingerprint: open.fingerprint,
				changes: title("Mine"),
			}),
		).rejects.toThrow("This file has changed since you opened it.");
		expect(readFileSync(file(PATH))).toEqual(other);
	});

	it("a failed write leaves the original whole", async () => {
		const before = readFileSync(file(PATH));
		const { fingerprint } = readWord(before);
		chmodSync(folder, 0o500);
		await expect(
			saveOver(file(PATH), fingerprint, Buffer.from("new")),
		).rejects.toThrow("Nimble could not save this file.");
		chmodSync(folder, 0o700);
		expect(readFileSync(file(PATH))).toEqual(before);
		expect(readdirSync(folder).sort()).toEqual(["Contract.docx", PATH]);
	});

	it("saving keeps the permissions of the file", async () => {
		chmodSync(file(PATH), 0o640);
		const { fingerprint } = readWord(readFileSync(file(PATH)));
		await saveOver(file(PATH), fingerprint, Buffer.from("new"));
		expect(statSync(file(PATH)).mode & 0o777).toBe(0o640);
		expect(readFileSync(file(PATH), "utf8")).toBe("new");
		expect(readdirSync(folder)).toHaveLength(2);
	});

	it("a running job makes it read-only", async () => {
		const open = await call("open_document");
		sent.length = 0;
		startJob();
		await checkOpenDocuments(ctx);
		expect(JSON.stringify(sent)).toContain("document_changed");
		expect((await call("open_document")).readOnly).toBe("job-running");
		await expect(
			call("change_document", {
				fingerprint: open.fingerprint,
				changes: title("x"),
			}),
		).rejects.toThrow(/Nimble is working in this project/);
		sent.length = 0;
		ctx.liveSessions.clear();
		await checkOpenDocuments(ctx);
		expect(JSON.stringify(sent)).toContain("document_changed");
		expect((await call("open_document")).readOnly).toBeUndefined();
	});

	it("an owner file makes it read-only", async () => {
		for (const name of ["~$sting.docx", "~$Listing.docx"]) {
			writeFileSync(file(name), "");
			expect((await call("open_document")).readOnly).toBe("open-elsewhere");
			rmSync(file(name));
		}
		expect((await call("open_document")).readOnly).toBeUndefined();
	});

	it("a locked file is read-only", async () => {
		chmodSync(file(PATH), 0o400);
		expect((await call("open_document")).readOnly).toBe("file-locked");
	});

	it("undo then redo returns the same bytes, and a new change clears redo", async () => {
		const original = readFileSync(file(PATH));
		let open = await call("open_document");
		open = await call("change_document", {
			fingerprint: open.fingerprint,
			changes: title("One"),
		});
		const changed = readFileSync(file(PATH));
		open = await call("undo_document", { fingerprint: open.fingerprint });
		expect(readFileSync(file(PATH))).toEqual(original);
		expect(open).toMatchObject({ canUndo: false, canRedo: true });
		open = await call("redo_document", { fingerprint: open.fingerprint });
		expect(readFileSync(file(PATH))).toEqual(changed);
		open = await call("undo_document", { fingerprint: open.fingerprint });
		open = await call("change_document", {
			fingerprint: open.fingerprint,
			changes: title("Two"),
		});
		expect(open).toMatchObject({ canUndo: true, canRedo: false });
	});

	it("an outside change drops the earlier versions and sends document_changed", async () => {
		const open = await call("open_document");
		await call("change_document", {
			fingerprint: open.fingerprint,
			changes: title("One"),
		});
		sent.length = 0;
		await checkOpenDocuments(ctx);
		expect(JSON.stringify(sent)).not.toContain("document_changed");
		writeFileSync(
			file(PATH),
			changeWord(readFileSync(file(PATH)), title("From somewhere else")),
		);
		await checkOpenDocuments(ctx);
		expect(JSON.stringify(sent)).toContain("document_changed");
		expect(await call("open_document")).toMatchObject({
			canUndo: false,
			canRedo: false,
		});
	});

	it("a design is applied, remembered and can be undone", async () => {
		let open = await call("open_document");
		open = await call("set_document_look", {
			fingerprint: open.fingerprint,
			look: { design: "studio", accent: 2 },
		});
		expect(open.look).toEqual({ design: "studio", accent: 2 });
		open = await call("set_document_look", {
			fingerprint: open.fingerprint,
			look: { fromPath: "Contract.docx" },
		});
		expect(open.look).toBeUndefined();
		open = await call("undo_document", { fingerprint: open.fingerprint });
		expect(open.look).toEqual({ design: "studio", accent: 2 });
	});

	it("fromPath outside the project is refused", async () => {
		writeFileSync(join(root, "Outside.docx"), FIXTURES.plain?.() as Buffer);
		const { fingerprint } = await call("open_document");
		await expect(
			call("set_document_look", {
				fingerprint,
				look: { fromPath: "../../../../Outside.docx" },
			}),
		).rejects.toThrow("That file is outside this project.");
	});

	it("a link leading outside the project is refused", async () => {
		writeFileSync(join(root, "Outside.docx"), FIXTURES.plain?.() as Buffer);
		symlinkSync(join(root, "Outside.docx"), file("Link.docx"));
		await expect(call("open_document", { path: "Link.docx" })).rejects.toThrow(
			"That file is outside this project.",
		);
	});

	it("an untrusted connection can neither read nor write", async () => {
		for (const command of [
			"open_document",
			"change_document",
			"undo_document",
			"redo_document",
			"set_document_look",
			"save_document_pdf",
			"copy_as_word",
			"document_picture",
			"document_pages",
			"close_document",
		]) {
			await expect(call(command, {}, false)).rejects.toThrow(
				/trusted desktop connection/,
			);
		}
	});

	it.runIf(process.platform === "darwin")(
		"a PDF shows its pages and says whether its words can be read",
		async () => {
			const { path } = (await call("save_document_pdf")) as { path: string };
			expect(await call("document_pages", { path, from: 0 })).toMatchObject({
				total: 1,
				images: [expect.stringMatching(/^data:image\/jpeg;base64,/)],
				readable: true,
			});
			// A page with nothing on it stands in for a scan.
			writeFileSync(
				file("Scan.pdf"),
				"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF",
			);
			expect(
				await call("document_pages", { path: "Scan.pdf", from: 0 }),
			).toMatchObject({ total: 1, readable: false });
		},
		60_000,
	);

	it("explains a password, a wrong type and a file that is too large", async () => {
		writeFileSync(file("Secret.docx"), Buffer.from("d0cf11e0a1b11ae1", "hex"));
		await expect(
			call("open_document", { path: "Secret.docx" }),
		).rejects.toThrow("This document has a password. Open it in Word.");
		writeFileSync(file("a.txt"), "a");
		await expect(call("open_document", { path: "a.txt" })).rejects.toThrow(
			"Nimble can only show Word files here.",
		);
		writeFileSync(file("Big.docx"), Buffer.alloc(24 * 1024 * 1024 + 1));
		await expect(call("open_document", { path: "Big.docx" })).rejects.toThrow(
			"That file is larger than 24 MB.",
		);
	});

	it("a Word copy is made beside the original", async () => {
		mkdirSync(file("Old"));
		writeFileSync(file("Old/Notes.md"), "# Plan\n\nWords");
		const copy = () =>
			call<{ path: string }>("copy_as_word", { path: "Old/Notes.md" });
		expect(await copy()).toEqual({ path: "Old/Notes.docx" });
		expect(await copy()).toEqual({ path: "Old/Notes 2.docx" });
		expect(readFileSync(file("Old/Notes.md"), "utf8")).toBe("# Plan\n\nWords");
		expect(listProjects()[0]?.made).toEqual([
			"Old/Notes.docx",
			"Old/Notes 2.docx",
		]);
	});

	it.runIf(process.platform === "darwin")(
		"a PDF never replaces an existing one",
		async () => {
			writeFileSync(file("Listing.pdf"), "mine");
			expect(await call("save_document_pdf")).toEqual({
				path: "Listing 2.pdf",
			});
			expect(readFileSync(file("Listing.pdf"), "utf8")).toBe("mine");
			expect(await extractDocumentText(file("Listing 2.pdf"))).toContain(
				"14 Harbour Lane",
			);
		},
		60_000,
	);

	it.runIf(process.platform === "darwin")(
		"a PDF of a file with hidden parts is refused until leaveOutHidden is true",
		async () => {
			await expect(
				call("save_document_pdf", { path: "Contract.docx" }),
			).rejects.toThrow("The PDF will not include a header or footnotes.");
			expect(existsSync(file("Contract.pdf"))).toBe(false);
			expect(
				await call("save_document_pdf", {
					path: "Contract.docx",
					leaveOutHidden: true,
				}),
			).toEqual({ path: "Contract.pdf" });
		},
		60_000,
	);
});

it("keeps links and colours when a page sends only words, bold and italic", async () => {
	const opened = await call("open_document");
	const block = opened.blocks.find(({ runs }) => runs.some(({ link }) => link));
	if (!block) throw new Error("No link in the listing");
	expect(opened.html).toContain("data-link=");
	const plain = block.runs.map(({ text, bold, italic }) => ({
		text,
		bold,
		italic,
	}));
	const saved = await call("change_document", {
		fingerprint: opened.fingerprint,
		changes: [
			{
				do: "text",
				id: block.id,
				runs: [{ text: "Also: ", bold: false, italic: false }, ...plain],
			},
		],
	});
	const links = (document: OpenDocument) =>
		document.blocks[block.id - 1]?.runs
			.filter(({ link }) => link)
			.map(({ text, link }) => [text, link]);
	expect(links(saved)).toEqual(links(opened));
	const colours = (html: Buffer) =>
		openOfficeZip(html).read("word/document.xml").split('w:val="0000FF"')
			.length;
	expect(colours(readFileSync(file(PATH)))).toBe(
		colours(FIXTURES.listing?.() as Buffer),
	);
});
