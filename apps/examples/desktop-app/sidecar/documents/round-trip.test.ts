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
import { extractDocumentText } from "@cline/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleCommand } from "../commands";
import { createSidecarContext } from "../context";
import { createProject } from "../projects";
import type { SidecarContext } from "../types";
import { documentWords } from "./designs";
import { FIXTURES, numbered, p, r, table, wordFile } from "./fixtures";
import type { OpenDocument } from "./open-documents";
import { wordDifferences } from "./polish";
import { readWord } from "./word-document";

/** Every word accounted for: open, change one word, three designs, PDF. */

const MARK = "Zebrawood";
const DESIGN_SETS = ["letter", "report", "studio"] as const;
const SAMPLES: Record<string, () => Buffer> = {
	letter: () =>
		wordFile(
			[
				p(r("12 Marine Road")),
				p(r("Dear Mrs Dlamini,")),
				p(r("Thank you for viewing the house on Tuesday morning.")),
				p(r("The owner will consider offers until Friday at noon.")),
				p(r("Kind regards,")),
				p(r("Thandi")),
			].join(""),
		),
	report: () =>
		wordFile(
			[
				p(r("Quarterly market report"), "Titel"),
				...Array.from({ length: 30 }, (_, index) =>
					[
						p(r(`Street ${index + 1}`), "berschrift1"),
						p(
							r(
								`Sales in street ${index + 1} rose while stock stayed low, so buyers decided within ${index + 8} days.`,
							),
						),
						p(r(`Median price R${index + 2} million`), undefined, numbered(1)),
						table([
							[p(r("Month")), p(r("Sales"))],
							[p(r("May")), p(r(String(index + 3)))],
						]),
					].join(""),
				),
			].join(""),
		),
	listing: () => FIXTURES.listing?.() as Buffer,
	contract: () => FIXTURES.contract?.() as Buffer,
	boxes: () => FIXTURES.boxes?.() as Buffer,
	messy: () => FIXTURES.messy?.() as Buffer,
};

let root: string;
let folder: string;
let id: string;
let ctx: SidecarContext;

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-round-trip-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	mkdirSync(join(root, "home"));
	({ id, folder } = createProject({ name: "Round trip", goal: "" }));
	ctx = createSidecarContext(root);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const call = <T = OpenDocument>(
	command: string,
	path: string,
	args: Record<string, unknown> = {},
) =>
	handleCommand(ctx, command, { id, path, ...args }, {
		connection: { data: { canApproveTools: true }, send: vi.fn() },
	} as never) as Promise<T>;
const read = (path: string) => readFileSync(join(folder, path));
/** Word for word, whatever the line breaks. */
const words = (text: string) => text.split(/\s+/).filter(Boolean);

describe.each(Object.keys(SAMPLES))("round trip: %s", (name) => {
	const path = `${name}.docx`;

	it("keeps every word through an edit, three designs and a PDF", async () => {
		writeFileSync(join(folder, path), SAMPLES[name]?.() as Buffer);
		let open = await call("open_document", path);
		const block = readWord(read(path)).blocks.find(
			(candidate) =>
				!candidate.locked && /^\p{L}{3,}/u.test(candidate.runs[0]?.text ?? ""),
		);
		if (!block) throw new Error("no editable paragraph");
		const [first, ...rest] = block.runs;
		const oldWord = /^\p{L}+/u.exec(first?.text ?? "")?.[0] ?? "";
		const before = words(documentWords(read(path)));

		open = await call("change_document", path, {
			fingerprint: open.fingerprint,
			changes: [
				{
					do: "text",
					id: block.id,
					runs: [
						{ ...first, text: first?.text.replace(oldWord, MARK) },
						...rest,
					],
				},
			],
		});
		const edited = words(documentWords(read(path)));
		expect(edited).toHaveLength(before.length);
		expect(edited.filter((word, index) => word !== before[index])).toEqual([
			expect.stringContaining(MARK),
		]);

		for (const design of DESIGN_SETS) {
			open = await call("set_document_look", path, {
				fingerprint: open.fingerprint,
				look: { design, accent: 0 },
			});
			expect(words(documentWords(read(path))), design).toEqual(edited);
			if (process.platform !== "darwin") continue;
			const { path: pdf } = await call<{ path: string }>(
				"save_document_pdf",
				path,
				{ leaveOutHidden: true },
			);
			// The reader heads each PDF page "[Page 1]"; the PDF does not say that.
			const printed = (
				(await extractDocumentText(join(folder, pdf))) ?? ""
			).replace(/^\[Page \d+\]$/gm, "");
			const shown = readWord(read(path))
				.blocks.flatMap((shownBlock) => [
					shownBlock.marker ?? "",
					shownBlock.runs.map(({ text }) => text).join(""),
				])
				.join("\n");
			expect(wordDifferences(shown, printed), `${design} PDF`).toEqual({
				missing: [],
				added: [],
			});
		}
	}, 120_000);
});

describe("files that cannot be opened", () => {
	it.each([
		["Damaged.docx", Buffer.from("PK\u0003\u0004 cut short")],
		["Secret.docx", Buffer.from("d0cf11e0a1b11ae1", "hex")],
	])("%s is refused and left as it was", async (path, data) => {
		writeFileSync(join(folder, path), data);
		await expect(call("open_document", path)).rejects.toThrow(
			/damaged|password|could not|Word/i,
		);
		expect(read(path)).toEqual(data);
	});
});
