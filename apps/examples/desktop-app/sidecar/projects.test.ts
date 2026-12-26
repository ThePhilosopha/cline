import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { isWorkspaceTrusted } from "@cline/shared/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveSystemPrompt } from "./chat-session";
import { handleCommand } from "./commands";
import { createSidecarContext } from "./context";
import {
	addProjectFile,
	createProject,
	findProjectByFolder,
	listProjectFiles,
	listProjects,
	recordMadeFiles,
	removeProject,
	resolveOpenTarget,
	updateProject,
} from "./projects";

let root: string;
const store = () => join(root, "data", "projects.json");

beforeEach(() => {
	root = realpathSync(mkdtempSync(join(tmpdir(), "nimble-projects-")));
	vi.stubEnv("CLINE_DATA_DIR", join(root, "data"));
	vi.stubEnv("HOME", join(root, "home"));
	vi.stubEnv("USERPROFILE", join(root, "home"));
	mkdirSync(join(root, "home"));
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(root, { recursive: true, force: true });
});

const make = (name = "14 Harbour Lane", folder?: string) =>
	createProject({ name, goal: "Listing ready", folder });

describe("project folders", () => {
	it("creates a project folder without touching an existing one", () => {
		const first = make();
		writeFileSync(join(first.folder, "mine.txt"), "keep");
		const second = make();
		expect(first.folder).toBe(
			join(root, "home", "Documents", "Nimble", "14 Harbour Lane"),
		);
		expect(basename(second.folder)).toBe("14 Harbour Lane 2");
		expect(readdirSync(first.folder)).toEqual(["mine.txt"]);
		expect(isWorkspaceTrusted(first.folder)).toBe(true);
	});

	it.each([
		"../a/b:c",
		"...",
		"\u0000",
		"CON<>|",
	])("cleans unsafe names: %j", (name) => {
		const { folder } = make(name);
		expect(dirname(folder)).toBe(join(root, "home", "Documents", "Nimble"));
		expect(basename(folder)).not.toMatch(/^\.|[:<>|]/);
	});

	it("refuses a folder that already belongs to a project", () => {
		const { folder } = make();
		symlinkSync(folder, join(root, "link"));
		expect(() => make("Other", join(root, "link"))).toThrow(
			"That folder already belongs to 14 Harbour Lane.",
		);
	});

	it("does not trust a folder the user chose", () => {
		const chosen = join(root, "chosen");
		mkdirSync(chosen);
		make("Chosen", chosen);
		expect(isWorkspaceTrusted(chosen)).toBe(false);
	});

	it("keeps the project when its folder is missing", () => {
		const { id, folder } = make();
		renameSync(folder, join(root, "moved"));
		expect(listProjects()).toMatchObject([{ id, folderFound: false }]);
		expect(existsSync(folder)).toBe(false);
		expect(listProjectFiles(id)).toEqual({ files: [], truncated: false });
		updateProject(id, { folder: join(root, "moved") });
		expect(listProjects()).toMatchObject([{ id, folderFound: true }]);
	});

	it("finds a project by its exact folder only", () => {
		const { id, folder } = make();
		mkdirSync(join(folder, "sub"));
		expect(findProjectByFolder(folder)?.id).toBe(id);
		expect(findProjectByFolder(join(folder, "sub"))).toBeUndefined();
	});
});

describe("project records", () => {
	it("keeps a damaged file and keeps saying so", () => {
		mkdirSync(join(root, "data"));
		writeFileSync(store(), "{oops");
		expect(() => listProjects()).toThrow(
			"Nimble could not read your projects.",
		);
		expect(readFileSync(`${store()}.damaged`, "utf8")).toBe("{oops");
		expect(() => listProjects()).toThrow(
			"Nimble could not read your projects.",
		);
		make();
		expect(listProjects()).toHaveLength(1);
	});

	it("removing a project keeps its files", () => {
		const { id, folder } = make();
		writeFileSync(join(folder, "a.txt"), "a");
		removeProject(id);
		expect(listProjects()).toEqual([]);
		expect(readFileSync(join(folder, "a.txt"), "utf8")).toBe("a");
	});

	it("limits what it remembers", () => {
		const { id } = make();
		const remembers = Array.from({ length: 40 }, (_, i) => ({
			id: String(i),
			text: "x".repeat(200),
		}));
		const saved = updateProject(id, { remembers, askBeforeChanges: true });
		expect(saved.remembers).toHaveLength(30);
		expect(saved.remembers[0]?.text).toHaveLength(140);
		expect(saved.askBeforeChanges).toBe(true);
		expect(() => updateProject(id, { name: " " })).toThrow("needs a name");
	});
});

describe("project files", () => {
	it("never overwrites a dropped file", () => {
		const { id, folder } = make();
		const add = (name: string, text = name) =>
			addProjectFile(id, name, Buffer.from(text)).path;
		expect([
			add("Survey.pdf"),
			add("Survey.pdf", "newer"),
			add("../x.pdf"),
		]).toEqual(["Survey.pdf", "Survey 2.pdf", "x.pdf"]);
		// Dragged in from the project folder itself, or dropped twice.
		expect(add("Survey.pdf", "newer")).toBe("Survey 2.pdf");
		expect(readFileSync(join(folder, "Survey.pdf"), "utf8")).toBe("Survey.pdf");
		expect(existsSync(join(dirname(folder), "x.pdf"))).toBe(false);
	});

	it("separates made files from yours", () => {
		const { id, folder } = make();
		mkdirSync(join(folder, "Drafts"));
		mkdirSync(join(folder, "node_modules"));
		for (const name of [
			"Listing.docx",
			"Drafts/Note.txt",
			".hidden",
			"node_modules/x.js",
		])
			writeFileSync(join(folder, name), "x");
		symlinkSync(join(root, "home"), join(folder, "outside"));
		recordMadeFiles(folder, ["Listing.docx"]);
		const { files } = listProjectFiles(id);
		expect(files.map((f) => [f.path, f.madeByNimble]).sort()).toEqual([
			["Drafts/Note.txt", false],
			["Listing.docx", true],
		]);
	});

	it("reveals programs instead of opening them", () => {
		const { id, folder } = make();
		writeFileSync(join(folder, "run.command"), "x");
		writeFileSync(join(folder, "a.pdf"), "x");
		writeFileSync(join(root, "x.pdf"), "x");
		symlinkSync(join(root, "x.pdf"), join(folder, "link.pdf"));
		expect(resolveOpenTarget(id, "run.command").mode).toBe("reveal");
		expect(resolveOpenTarget(id, "a.pdf").mode).toBe("open");
		expect(() => resolveOpenTarget(id, "../../../../x.pdf")).toThrow();
		expect(() => resolveOpenTarget(id, "link.pdf")).toThrow();
	});
});

describe("project commands", () => {
	it("rejects changes from an untrusted connection", async () => {
		const ctx = createSidecarContext(root);
		await expect(
			handleCommand(ctx, "create_project", { name: "A", goal: "" }),
		).rejects.toThrow("trusted desktop connection");
		expect(listProjects()).toEqual([]);
	});

	it("creates, announces and lists a project", async () => {
		const send = vi.fn();
		const connection = { data: { canApproveTools: true }, send };
		const ctx = createSidecarContext(root);
		ctx.wsClients.add(connection);
		const run = (command: string, args = {}) =>
			handleCommand(ctx, command, args, { connection } as never);
		const project = (await run("create_project", {
			name: "A",
			goal: "Done",
		})) as { id: string };
		expect(send.mock.calls.join()).toContain("projects_changed");
		await run("add_project_file", {
			id: project.id,
			name: "n.txt",
			dataBase64: "aGk=",
		});
		expect(await run("list_project_files", { id: project.id })).toMatchObject({
			files: [{ path: "n.txt", madeByNimble: false }],
		});
		await run("remove_project", { id: project.id });
		expect(await run("list_projects")).toEqual([]);
	});
});

describe("what the assistant is told", () => {
	const prompt = (cwd: string, extra = {}) =>
		resolveSystemPrompt({ cwd, provider: "anthropic", ...extra });

	it("adds the goal and remembered lines for a project folder", async () => {
		const { id, folder } = make();
		updateProject(id, {
			remembers: [{ id: "1", text: "Fees are $& 1.5%" }],
		});
		const text = await prompt(folder);
		expect(text).toContain("The person you are helping is not a developer.");
		expect(text).toContain(
			"Project: 14 Harbour Lane\nGoal: Listing ready\nRemember:\n- Fees are $& 1.5%",
		);
	});

	it("adds only the general text elsewhere", async () => {
		make();
		const text = await prompt(root);
		expect(text).toContain("Use ask_question only for a decision");
		expect(text).not.toContain("Harbour");
	});

	it("keeps rules already in the config", async () => {
		const text = await prompt(root, { rules: "Existing rule." });
		expect(text.indexOf("Existing rule.")).toBeGreaterThan(-1);
		expect(text.indexOf("Existing rule.")).toBeLessThan(
			text.indexOf("The person you are helping"),
		);
	});

	it("still starts when projects.json is damaged", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		mkdirSync(join(root, "data"), { recursive: true });
		writeFileSync(store(), "{oops");
		expect(await prompt(root)).toContain("The person you are helping");
		expect(log).toHaveBeenCalled();
	});
});
