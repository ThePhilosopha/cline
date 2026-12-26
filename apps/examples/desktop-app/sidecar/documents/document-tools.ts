import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { type AgentTool, createTool } from "@cline/shared";
import { z } from "zod/v4";
import { sessionAttachmentsDir } from "../attachments";
import { patchJobNote } from "../job-notes";
import { findProjectByFolder } from "../projects";
import { readWorkspacePath } from "../session-config";
import { realTarget } from "../tool-permission";
import type { SidecarContext } from "../types";
import { applyLook, DESIGNS, type DesignId } from "./designs";
import {
	fingerprintOf,
	isOpenElsewhere,
	oneAtATime,
	READ_ONLY,
	readWordFile,
	saveOver,
} from "./open-documents";
import {
	type Block,
	type Change,
	changeWord,
	createWord,
	keepLooks,
	plainRuns,
	ROLES,
	type Role,
	type Run,
	readWord,
} from "./word-document";

const MAX_READ = 200_000;
const OUTSIDE = "That file is outside this folder.";

const role = z.enum(ROLES as [Role, ...Role[]]);
const design = z.enum(Object.keys(DESIGNS) as [DesignId, ...DesignId[]]);
const id = z.number().int().min(1);
const path = z.string().min(1);

const readInput = z.object({ path, from: id.optional(), to: id.optional() });
const editInput = z.object({
	path,
	fingerprint: z.string().min(1).describe("The version read_document gave"),
	changes: z
		.array(
			z.object({
				do: z.enum(["text", "role", "insert", "delete"]),
				id: id.optional().describe("Paragraph number, except for insert"),
				after: z
					.number()
					.int()
					.min(0)
					.optional()
					.describe("For insert: the paragraph it follows, 0 for the start"),
				role: role.optional(),
				text: z.string().optional(),
			}),
		)
		.min(1)
		.max(2_000),
});
const createInput = z.object({
	path: path.describe("Ends in .docx; must not exist yet"),
	blocks: z
		.array(
			z.union([
				z.object({ role, text: z.string() }),
				z.object({
					rows: z
						.array(z.array(z.string()).min(1).max(30))
						.min(1)
						.describe("A table; the first row is its heading"),
				}),
			]),
		)
		.min(1)
		.max(5_000),
	design,
	accent: z.number().int().min(0).max(3).optional(),
});
const offerInput = z.object({
	path,
	fingerprint: z.string().min(1),
	roles: z
		.array(
			z.object({
				id,
				role: role.describe(
					"The kind it should become, not the kind it is now",
				),
			}),
		)
		.describe("Only paragraphs whose kind is wrong now"),
	designs: z.array(design).length(3).describe("Three different designs"),
	suggested: design,
	reason: z.string().min(1).describe("One short sentence for the person"),
	rebuilt_from: z
		.string()
		.optional()
		.describe("The PDF this Word file was rebuilt from"),
});

/** Plain JSON, as the engine bundles another version of the schema library. */
const described = (input: z.ZodType) =>
	z.toJSONSchema(input) as Record<string, unknown>;

/** The words of a paragraph, in the marks that plainRuns understands. */
function marked(runs: Run[]): string {
	return runs
		.map(({ text, bold, italic, link }) => {
			const [, before = "", words = "", after = ""] =
				/^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
			if (!words) return text;
			const mark = `${bold ? "**" : ""}${italic ? "*" : ""}`;
			const shown = `${mark}${words.replace(/[\\*[\]]/g, "\\$&")}${mark}`;
			return `${before}${/^(?:https?:\/\/|mailto:)/.test(link ?? "") ? `[${shown}](${link})` : shown}${after}`;
		})
		.join("");
}

function line(block: Block): string {
	const place = block.cell
		? ` (table ${block.cell.table}, row ${block.cell.row}, column ${block.cell.column})`
		: "";
	const picture = block.image
		? `[picture${block.image.description ? `: ${block.image.description}` : ""}] `
		: "";
	const marker = block.marker ? `${block.marker} ` : "";
	return `${block.id} ${block.role}${place}${block.locked ? " (locked)" : ""}: ${picture}${marker}${marked(block.runs)}`;
}

function toChange(
	change: z.infer<typeof editInput>["changes"][number],
	blocks: Block[],
): Change {
	const need = <T>(value: T | undefined, name: string): T => {
		if (value === undefined)
			throw new Error(`A "${change.do}" change needs "${name}".`);
		return value;
	};
	if (change.do === "insert") {
		return {
			do: "insert",
			after: need(change.after, "after"),
			role: need(change.role, "role"),
			runs: plainRuns(need(change.text, "text")),
		};
	}
	const id = need(change.id, "id");
	if (change.do === "delete") return { do: "delete", id };
	if (change.do === "role") {
		return { do: "role", id, role: need(change.role, "role") };
	}
	return {
		do: "text",
		id,
		runs: keepLooks(
			blocks[id - 1]?.runs ?? [],
			plainRuns(need(change.text, "text")),
		),
	};
}

function isInside(folder: string, target: string): boolean {
	const local = relative(folder, target);
	return (
		local !== "" &&
		local !== ".." &&
		!local.startsWith(`..${sep}`) &&
		!isAbsolute(local)
	);
}

/**
 * A file the assistant named, held to the conversation's own folder. When only
 * reading, files the person attached count too.
 */
export async function locateFile(
	ctx: SidecarContext,
	sessionId: string,
	cwd: string,
	given: string,
	reading = false,
) {
	// A conversation without a folder of its own is only given one at its start.
	const folder = realpathSync(
		readWorkspacePath(ctx.liveSessions.get(sessionId)?.config) || cwd,
	);
	const target = await realTarget(resolve(folder, given)).catch(() => {
		throw new Error(OUTSIDE);
	});
	const added = sessionAttachmentsDir(sessionId);
	if (
		!isInside(folder, target) &&
		!(reading && existsSync(added) && isInside(realpathSync(added), target))
	) {
		throw new Error(OUTSIDE);
	}
	return { folder, target };
}

/** The assistant's tools for Word files, for conversations on this computer. */
export function documentTools(
	ctx: SidecarContext,
	sessionId: () => string,
	cwd: string,
): AgentTool[] {
	const locate = (given: string, reading = false) =>
		locateFile(ctx, sessionId(), cwd, given, reading);
	const load = (target: string, expected?: string): Buffer => {
		if (!existsSync(target))
			throw new Error("There is no file with that name.");
		const data = readWordFile(target);
		if (expected !== undefined && fingerprintOf(data) !== expected) {
			throw new Error("This file has changed. Read it again, then retry.");
		}
		return data;
	};

	const tools = [
		createTool({
			name: "read_document",
			description: `Read a Word file (.docx) as numbered paragraphs, each with its kind: ${ROLES.join(", ")}. **bold**, *italic* and [links](https://...) are shown as marks. Locked paragraphs cannot be changed. Also gives the version needed by edit_document and offer_designs.`,
			inputSchema: described(readInput),
			executionMode: "parallel",
			execute: async (input: unknown) => {
				const { path, from = 1, to } = readInput.parse(input);
				const data = load((await locate(path, true)).target);
				const { blocks, hidden, fingerprint } = readWord(data);
				const lines: string[] = [];
				let size = 0;
				for (const block of blocks.slice(from - 1, to)) {
					const text = line(block);
					size += text.length + 1;
					if (size > MAX_READ && lines.length > 0) break;
					lines.push(text.slice(0, MAX_READ));
				}
				const next = from + lines.length;
				return [
					`Version: ${fingerprint}`,
					...(hidden.length > 0
						? [`Also in the file, not shown here: ${hidden.join(", ")}.`]
						: []),
					...lines,
					...(next <= blocks.length
						? [`Paragraphs ${next} to ${blocks.length} were not read.`]
						: []),
				].join("\n");
			},
		}),
		createTool({
			name: "edit_document",
			description:
				"Change numbered paragraphs of a Word file, leaving everything else exactly as it is. do: text (new words for paragraph id), role (new kind for paragraph id), insert (new paragraph after a number), delete. Numbers are those of read_document, even with several changes in one call. In text, keep the marks of words that stay, and leave out list numbers.",
			inputSchema: described(editInput),
			executionMode: "sequential",
			retryable: false,
			maxRetries: 0,
			execute: async (input: unknown) => {
				const { path, fingerprint, changes } = editInput.parse(input);
				const { target } = await locate(path);
				return await oneAtATime(target, async () => {
					const data = load(target, fingerprint);
					if (isOpenElsewhere(target)) {
						throw new Error(READ_ONLY["open-elsewhere"]);
					}
					const before = readWord(data).blocks;
					const next = changeWord(
						data,
						changes.map((change) => toChange(change, before)),
					);
					await saveOver(target, fingerprint, next);
					const after = readWord(next);
					const known = new Set(before.map(plain));
					const changed = after.blocks
						.filter((block) => !known.has(plain(block)))
						.map(line);
					return [
						...(after.blocks.length === before.length
							? [`Version: ${after.fingerprint}`]
							: [
									"Saved. Paragraph numbers have moved. Read the document again before changing more.",
								]),
						...changed,
					].join("\n");
				});
			},
		}),
		createTool({
			name: "create_document",
			description: `Make a new, designed Word file. Text may use **bold**, *italic* and [links](https://...). Designs: ${Object.entries(
				DESIGNS,
			)
				.map(([name, { hint }]) => `${name} (${hint})`)
				.join(", ")}.`,
			inputSchema: described(createInput),
			executionMode: "sequential",
			retryable: false,
			maxRetries: 0,
			execute: async (input: unknown) => {
				const { path, blocks, design, accent = 0 } = createInput.parse(input);
				if (!/\.docx$/i.test(path)) {
					throw new Error("The file name must end in .docx.");
				}
				const { target } = await locate(path);
				const data = applyLook(
					createWord(
						blocks.map((block) =>
							"rows" in block
								? block
								: { role: block.role, runs: plainRuns(block.text) },
						),
					),
					{ design, accent },
				);
				mkdirSync(dirname(target), { recursive: true });
				try {
					writeFileSync(target, data, { flag: "wx" });
				} catch (error) {
					if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
					throw new Error(
						"A file with that name already exists. Choose another name.",
					);
				}
				return `Saved.\nVersion: ${fingerprintOf(data)}`;
			},
		}),
		createTool({
			name: "offer_designs",
			description:
				"For Polish: show the person three designs of a Word file to choose from. Give the right kind for paragraphs that have the wrong one, such as a heading typed as plain text. The words are never changed. Nimble shows the pages and saves the chosen one as a new file.",
			inputSchema: described(offerInput),
			executionMode: "sequential",
			retryable: false,
			maxRetries: 0,
			execute: async (input: unknown) => {
				const { path, fingerprint, roles, designs, suggested, ...offer } =
					offerInput.parse(input);
				if (new Set(designs).size !== 3) {
					throw new Error("Choose three different designs.");
				}
				if (!designs.includes(suggested)) {
					throw new Error("Suggest one of the three designs.");
				}
				// Read first: an attached file sits outside the folder, and the
				// person needs to hear about Polish rather than about folders.
				if (!findProjectByFolder((await locate(path, true)).folder)) {
					throw new Error(
						"Designs are kept in a project. Do not change this file here. Ask the person to press Polish on the Today page and add the file there.",
					);
				}
				const { folder, target } = await locate(path);
				const { blocks } = readWord(load(target, fingerprint));
				const missing = roles.find(({ id }) => id > blocks.length);
				if (missing) {
					throw new Error(`Paragraph ${missing.id} is not in this document.`);
				}
				// Otherwise three plain pages are shown as if they had been sorted out.
				if (
					roles.length > 0 &&
					roles.every(({ id, role }) => blocks[id - 1]?.role === role)
				) {
					throw new Error(
						"Every paragraph in roles is already that kind, so nothing would change. Give the kind each should become, such as title, heading or bullets, or send an empty list if all are right.",
					);
				}
				const local = (file: string) =>
					relative(folder, file).split(sep).join("/");
				const original =
					offer.rebuilt_from && (await locate(offer.rebuilt_from)).target;
				patchJobNote(sessionId(), {
					polish: {
						path: local(target),
						fingerprint,
						roles: Object.fromEntries(roles.map(({ id, role }) => [id, role])),
						designs,
						suggested,
						reason: offer.reason.replace(/\s+/g, " ").trim().slice(0, 140),
						...(original ? { original: local(original) } : {}),
					},
				});
				return "The three designs are shown. Stop here and let the person choose.";
			},
		}),
	] as AgentTool[];
	return tools;
}

/** A paragraph without its number, to tell which ones changed. */
function plain(block: Block): string {
	return line({ ...block, id: 0 });
}
