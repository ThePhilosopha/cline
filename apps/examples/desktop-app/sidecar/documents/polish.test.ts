import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSidecarContext } from "../context";
import { type PolishOffer, patchJobNote, readJobNote } from "../job-notes";
import { createProject, listProjectFiles } from "../projects";
import type { LiveSession, SidecarContext } from "../types";
import { appearanceOf, documentWords, lookOf } from "./designs";
import { FIXTURES } from "./fixtures";
import { fingerprintOf } from "./open-documents";
import {
	choosePolish,
	getPolishOffer,
	handlePolishCommand,
	wordDifferences,
} from "./polish";
import { readWord } from "./word-document";

let root: string;
let folder: string;
let id: string;
let ctx: SidecarContext;
const NAME = "Messy.docx";
const file = (name: string) => join(folder, name);
const offer = (extra: Partial<PolishOffer> = {}) =>
	patchJobNote("s1", {
		polish: {
			path: NAME,
			fingerprint: fingerprintOf(readFileSync(file(NAME))),
			roles: { 1: "title" },
			designs: ["report", "letter", "studio"],
			suggested: "letter",
			reason: "A calm page suits a letter.",
			...extra,
		},
	});
const report = { design: "report", accent: 0 };

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-polish-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	mkdirSync(join(root, "home"));
	({ id, folder } = createProject({ name: "Harbour", goal: "" }));
	writeFileSync(file(NAME), FIXTURES.messy?.() as Buffer);
	writeFileSync(file("Listing.docx"), FIXTURES.listing?.() as Buffer);
	ctx = createSidecarContext(root);
	ctx.liveSessions.set("s1", {
		config: { cwd: folder, workspaceRoot: folder },
	} as unknown as LiveSession);
	offer();
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

it("the original file is byte-identical after choosing", async () => {
	const before = readFileSync(file(NAME));
	const { path } = await choosePolish(ctx, "s1", report);
	expect(path).toBe("Messy (polished).docx");
	expect(readFileSync(file(NAME))).toEqual(before);
	const made = readFileSync(file(path));
	expect(documentWords(made)).toBe(documentWords(before));
	expect(lookOf(made)).toEqual(report);
	expect(readWord(made).blocks[0]?.role).toBe("title");
	expect(
		listProjectFiles(id).files.find((entry) => entry.path === path),
	).toMatchObject({ madeByNimble: true });
});

it("choosing a design is remembered for the assistant", async () => {
	const { path } = await choosePolish(ctx, "s1", report);
	expect(readJobNote("s1").picked).toEqual({ file: path, from: NAME });
});

it("all three previews have the same words", async () => {
	const shown = await getPolishOffer(ctx, "s1");
	expect(shown?.previews?.map(({ design }) => design)).toEqual([
		"report",
		"letter",
		"studio",
	]);
	const words = shown?.previews?.map(({ html }) =>
		html
			.replace(/<style[\s\S]*?<\/style>/g, "")
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " "),
	);
	expect(words?.[0]).toContain(
		readWord(readFileSync(file(NAME))).blocks[0]?.runs[0]?.text,
	);
	expect(new Set(words).size).toBe(1);
	expect(new Set(shown?.previews?.map(({ html }) => html)).size).toBe(3);
});

it("choosing twice makes two files, and the offer stays", async () => {
	await choosePolish(ctx, "s1", report);
	const second = await choosePolish(ctx, "s1", { design: "studio", accent: 0 });
	expect(second.path).toBe("Messy (polished) 2.docx");
	expect(readdirSync(folder)).toContain("Messy (polished).docx");
	expect(readJobNote("s1").polish?.chosen).toBe(second.path);
	// Closed and opened again: a new sidecar, the same folder.
	const later = createSidecarContext(root);
	later.liveSessions = ctx.liveSessions;
	expect(await getPolishOffer(later, "s1")).toMatchObject({
		name: NAME,
		projectId: id,
		suggested: "letter",
		reason: "A calm page suits a letter.",
		chosen: second.path,
	});
});

it("another document's look can be chosen", async () => {
	const { path } = await choosePolish(ctx, "s1", { fromPath: "Listing.docx" });
	expect(appearanceOf(readFileSync(file(path))).roles.text.font).toBe(
		appearanceOf(readFileSync(file("Listing.docx"))).roles.text.font,
	);
});

it("a changed original asks to start again", async () => {
	writeFileSync(file(NAME), FIXTURES.plain?.() as Buffer);
	const shown = await getPolishOffer(ctx, "s1");
	expect(shown).toMatchObject({ name: NAME });
	expect(shown?.previews).toBeUndefined();
	expect(shown?.problem).toBe(
		"Messy.docx has changed since these designs were made.",
	);
	await expect(choosePolish(ctx, "s1", report)).rejects.toThrow(
		"has changed since",
	);
	expect(readdirSync(folder)).not.toContain("Messy (polished).docx");
});

it("a missing original is said plainly, and no offer shows nothing", async () => {
	rmSync(file(NAME));
	expect((await getPolishOffer(ctx, "s1"))?.problem).toBe(
		"Nimble could not find that file.",
	);
	expect(await getPolishOffer(ctx, "s2")).toBeNull();
});

it("a design that does not exist and a path outside are refused", async () => {
	writeFileSync(join(root, "Outside.docx"), FIXTURES.plain?.() as Buffer);
	for (const look of [
		{ design: "fancy", accent: 0 },
		{ design: "report", accent: 9 },
		{ fromPath: "../../../../Outside.docx" },
		{},
	]) {
		await expect(choosePolish(ctx, "s1", look)).rejects.toThrow();
	}
	expect(readdirSync(folder).sort()).toEqual(["Listing.docx", NAME]);
});

it("nothing is made while a job works in the project", async () => {
	ctx.liveSessions.set("s1", {
		config: { cwd: folder, workspaceRoot: folder },
		busy: true,
		status: "running",
	} as unknown as LiveSession);
	await expect(choosePolish(ctx, "s1", report)).rejects.toThrow(
		"Nimble is working in this project",
	);
});

it("a rebuilt PDF lists the words that differ", async () => {
	writeFileSync(file("Old.txt"), "stand-in");
	const words = documentWords(readFileSync(file(NAME)));
	const shown = await getPolishOffer(ctx, "s1", async () => `${words} surplus`);
	expect(shown?.differences).toBeUndefined();
	offer({ original: "Old.txt" });
	expect(
		(await getPolishOffer(ctx, "s1", async () => `${words} surplus`))
			?.differences,
	).toEqual({ missing: ["surplus"], added: [], more: 0 });
});

it("the page headings added when reading a PDF are not its words", async () => {
	writeFileSync(file("Old.txt"), "stand-in");
	const words = documentWords(readFileSync(file(NAME)));
	offer({ original: "Old.txt" });
	const shown = await getPolishOffer(
		ctx,
		"s1",
		async () => `[Page 1]\n${words}\n\n[Page 2]\nsurplus`,
	);
	expect(shown?.differences).toEqual({
		missing: ["surplus"],
		added: [],
		more: 0,
	});
});

it("commands reach the offer by conversation", async () => {
	expect(
		await handlePolishCommand(ctx, "get_polish_offer", { sessionId: "s1" }),
	).toMatchObject({ name: NAME });
	expect(
		await handlePolishCommand(ctx, "choose_polish", {
			sessionId: "s1",
			look: report,
		}),
	).toEqual({ path: "Messy (polished).docx" });
});

it("word differences ignore line breaks and hyphens at line ends", () => {
	expect(
		wordDifferences(
			"The agree-\nment is well-\nknown.\nRent:  950 a “month”",
			'The agreement is\nwell-known. Rent: 950 a "month"',
		),
	).toEqual({ missing: [], added: [] });
});

it("word differences notice figures, repeats and signs", () => {
	expect(
		wordDifferences(
			"Pay £1,250.50 by 10-20 May. Pay again. Loss -5%",
			"Pay £1,250.60 by 1020 May. again. Loss 5%",
		),
	).toEqual({
		missing: ["£1,250.50", "10-20", "Pay", "-5%"],
		added: ["£1,250.60", "1020", "5%"],
	});
});
