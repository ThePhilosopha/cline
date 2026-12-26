// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@/hooks/use-projects";
import {
	analyseNote,
	fileToAnalyse,
	polishNote,
	prepareAnalyse,
	preparePolish,
} from "./start-polish";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

const file = (name: string) => new File(["words"], name);
const project = (name: string, folder: string) =>
	({ id: name, name, folder, folderFound: true }) as ProjectSummary;
const create = vi.fn(
	async ({ name, folder }: { name: string; folder?: string }) =>
		project(name, folder ?? `/made/${name}`),
);

beforeEach(() => {
	create.mockClear();
	invoke.mockReset();
	invoke.mockImplementation(async (command: string, args: { name: string }) =>
		command === "copy_as_word"
			? { path: "Old letter.docx" }
			: { path: args.name },
	);
});

it("with no project the line names the project before anything is made", () => {
	expect(polishNote([file("Smith contract.docx")], undefined, "")).toBe(
		"Nimble will keep this in a new project called Smith contract.",
	);
	expect(polishNote([file("a.docx")], undefined, "/Users/me/Letters")).toBe(
		"Nimble will keep this in a new project called Letters.",
	);
	expect(polishNote([file("a.docx")], project("Harbour", "/h"), "/h")).toBe(
		undefined,
	);
	expect(polishNote([], undefined, "")).toBeUndefined();
	expect(invoke).not.toHaveBeenCalled();
	expect(create).not.toHaveBeenCalled();
});

it("keeps a spreadsheet in a project and names it in the question", async () => {
	expect(fileToAnalyse([file("a.docx")])).toBeUndefined();
	expect(analyseNote([file("Fees.xlsx")], undefined, "")).toBe(
		"Nimble will keep this in a new project called Fees.",
	);
	expect(
		await prepareAnalyse({
			files: [file("Fees.xlsx")],
			folder: "",
			words: "Which agent earned most?",
			create,
		}),
	).toEqual({
		folder: "/made/Fees",
		projectId: "Fees",
		path: "Fees.xlsx",
		prompt: 'Which agent earned most?\nSpreadsheet: "Fees.xlsx".',
	});
});

it("says which files Polish takes", () => {
	expect(polishNote([file("Figures.xlsx")], undefined, "")).toBe(
		"Polish works with Word, PDF and text files.",
	);
});

it("makes the project, adds every file and asks for the first to be polished", async () => {
	expect(
		await preparePolish({
			files: [file("Smith contract.docx"), file("Brand.docx")],
			folder: "",
			words: "For a client.",
			create,
		}),
	).toEqual({
		folder: "/made/Smith contract",
		prompt:
			'Polish "Smith contract.docx". Also added: "Brand.docx".\nFor a client.',
	});
	expect(create).toHaveBeenCalledExactlyOnceWith({
		name: "Smith contract",
		goal: "",
	});
	expect(
		invoke.mock.calls.filter(([command]) => command === "add_project_file"),
	).toHaveLength(2);
});

it("uses the chosen project, and a chosen folder becomes one", async () => {
	const harbour = project("Harbour", "/h");
	await preparePolish({
		files: [file("a.docx")],
		project: harbour,
		folder: "/h",
		words: "",
		create,
	});
	expect(create).not.toHaveBeenCalled();
	await preparePolish({
		files: [file("a.docx")],
		folder: "/Users/me/Letters",
		words: "",
		create,
	});
	expect(create).toHaveBeenCalledWith({
		name: "Letters",
		goal: "",
		folder: "/Users/me/Letters",
	});
});

it("an older format is copied as Word first", async () => {
	const { prompt } = await preparePolish({
		files: [file("Old letter.doc")],
		folder: "",
		words: "",
		create,
	});
	expect(prompt).toBe('Polish "Old letter.docx".');
	expect(invoke).toHaveBeenCalledWith(
		"copy_as_word",
		{ id: "Old letter", path: "Old letter.doc" },
		expect.anything(),
	);
});

it("says an older file may lose pictures and notes in its Word copy", () => {
	expect(polishNote([new File(["x"], "Old.doc")], undefined, "")).toContain(
		"Pictures, headers and footnotes may not carry over.",
	);
});
