// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
	addFilesToProject,
	useProjectAttachments,
	useProjects,
	plainError,
} from "./use-projects";

const { invoke, listeners, toast } = vi.hoisted(() => ({
	invoke: vi.fn(),
	toast: vi.fn(),
	listeners: new Map<string, (payload: unknown) => void>(),
}));
vi.mock("@/hooks/use-toast", () => ({ toast }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: {
		invoke,
		subscribe: (event: string, listener: (payload: unknown) => void) => {
			listeners.set(event, listener);
			return () => listeners.delete(event);
		},
		subscribeTransportState: (listener: (state: unknown) => void) => {
			listener("connected");
			return () => {};
		},
	},
}));

const attach = vi.fn();
let add: (files: File[]) => void;
let hook: ReturnType<typeof useProjects>;
let root: Root;
let listed: unknown[];
let failure: Error | null;
function Harness() {
	hook = useProjects();
	add = useProjectAttachments("p1", attach);
	return null;
}

beforeEach(async () => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	listed = [{ id: "p1", name: "Harbour Lane" }];
	failure = null;
	invoke.mockReset().mockImplementation(async (command: string) => {
		if (failure) throw failure;
		return command === "list_projects" ? listed : { id: "p2" };
	});
	root = createRoot(document.createElement("div"));
	await act(async () => root.render(<Harness />));
});
afterEach(() => act(async () => root.unmount()));

it("lists projects and follows changes made elsewhere", async () => {
	expect(hook.isLoading).toBe(false);
	expect(hook.projects.map(({ id }) => id)).toEqual(["p1"]);
	listed = [];
	await act(async () => listeners.get("projects_changed")?.({}));
	expect(hook.projects).toEqual([]);
});

it("has the new project in the list before creating finishes", async () => {
	listed = [{ id: "p1" }, { id: "p2" }];
	await act(async () => {
		await hook.create({ name: "EP", goal: "" });
	});
	expect(invoke).toHaveBeenCalledWith("create_project", {
		name: "EP",
		goal: "",
	});
	expect(hook.projects).toHaveLength(2);
});

it("says when projects cannot be read, and keeps the last list", async () => {
	failure = new Error("Nimble could not read your projects.");
	await act(async () => hook.refresh());
	expect(hook.error).toBe("Nimble could not read your projects.");
	expect(hook.projects).toHaveLength(1);
});

it("names each file that could not be added to the project", async () => {
	invoke.mockImplementation(
		async (_command: string, args: { name: string }) => {
			if (args.name === "b.pdf") throw new Error("disk full");
		},
	);
	const failed = await addFilesToProject("p1", [
		new File(["hi"], "a.txt"),
		new File(["x"], "b.pdf"),
	]);
	expect(invoke).toHaveBeenCalledWith("add_project_file", {
		id: "p1",
		name: "a.txt",
		dataBase64: "aGk=",
	});
	expect(failed).toEqual(["b.pdf"]);
});

const copies = () =>
	invoke.mock.calls.filter(([command]) => command === "add_project_file");

it("dropping a file copies it and attaches it once", async () => {
	const file = new File(["hi"], "a.txt", { lastModified: 1 });
	// The window and the drop zone both report the same drop.
	await act(async () => {
		add([file]);
		add([new File(["hi"], "a.txt", { lastModified: 1 })]);
	});
	expect(attach).toHaveBeenCalledWith([file]);
	await vi.waitFor(() => expect(copies()).toHaveLength(1));
});

it("a failed copy keeps the attachment and says the file was not added to the project", async () => {
	invoke.mockImplementation(async (command: string) => {
		if (command === "add_project_file") throw new Error("disk full");
		return listed;
	});
	const file = new File(["x"], "b.pdf", { lastModified: 1 });
	await act(async () => add([file]));
	expect(attach).toHaveBeenLastCalledWith([file]);
	await vi.waitFor(() =>
		expect(toast).toHaveBeenCalledWith(
			expect.objectContaining({
				description: expect.stringContaining(
					"b.pdf is attached to your request, but was not added to the project",
				),
			}),
		),
	);
	await act(async () => add([file]));
	await vi.waitFor(() => expect(copies()).toHaveLength(2));
});

it.each([
	"Command failed: git add",
	"EPERM: operation not permitted, mkdir '/x'",
	"fatal: bad object",
])("replaces %s with plain words", (message) => {
	expect(plainError(new Error(message), "Plain words.")).toBe("Plain words.");
});

it("keeps Nimble's own messages", () => {
	expect(plainError(new Error("The project needs a name."), "Other")).toBe(
		"The project needs a name.",
	);
});
