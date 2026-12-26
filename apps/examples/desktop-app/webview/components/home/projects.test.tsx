// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectFile, ProjectSummary } from "@/hooks/use-projects";
import { WorkspaceTrustGate } from "../views/chat/workspace-trust-gate";
import { ProjectDialog } from "./project-dialog";
import { forProject } from "./project-folders";
import { ProjectHeading, ProjectPanels } from "./project-page";
import { ProjectsView } from "./projects-view";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke, subscribe: () => () => {} },
}));

let container: HTMLDivElement;
let root: Root;
let files: ProjectFile[];
const render = (node: ReactNode) => act(async () => root.render(node));
// Dialogs render outside the container.
const button = (text: string) => {
	const found = [...document.querySelectorAll("button")].find(
		(candidate) =>
			candidate.textContent?.trim() === text ||
			candidate.getAttribute("aria-label") === text,
	);
	if (!found) throw new Error(`No button "${text}"`);
	return found;
};
const click = (text: string) => act(async () => button(text).click());
const type = (label: string, value: string) =>
	act(async () => {
		const field = [
			...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
				"input, textarea",
			),
		].find(
			(candidate) =>
				candidate.getAttribute("aria-label") === label ||
				candidate.labels?.[0]?.textContent?.includes(label),
		);
		if (!field) throw new Error(`No field "${label}"`);
		Object.getOwnPropertyDescriptor(
			Object.getPrototypeOf(field),
			"value",
		)?.set?.call(field, value);
		field.dispatchEvent(new Event("input", { bubbles: true }));
	});

const project: ProjectSummary = {
	id: "p1",
	name: "14 Harbour Lane",
	goal: "Listed and ready for viewings",
	folder: "/work/harbour",
	remembers: [{ id: "r1", text: "Prices in pounds" }],
	askBeforeChanges: false,
	made: [],
	tasks: [],
	createdAt: "2026-12-01T00:00:00.000Z",
	folderFound: true,
};
const thread = (sessionId: string, workspacePath: string) => ({
	id: JSON.stringify(["local", sessionId]),
	title: `Job ${sessionId}`,
	status: "completed" as const,
	time: "2d",
	workspacePath,
});
const question = (sessionId: string) => ({
	kind: "question" as const,
	environmentId: "local",
	sessionId,
	requestId: sessionId,
	createdAt: "2026-12-24T10:00:00.000Z",
	question: `Question ${sessionId}?`,
	options: ["Yes"],
});
const panels = (props: Partial<React.ComponentProps<typeof ProjectPanels>>) => (
	<ProjectPanels
		mayHaveOlder={false}
		onLoadOlder={() => {}}
		onOpenThread={() => {}}
		onRemove={async () => {}}
		onUpdate={async () => {}}
		project={project}
		threads={[]}
		{...props}
	/>
);

beforeEach(() => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	files = [];
	invoke
		.mockReset()
		.mockImplementation(async (command: string) =>
			command === "list_project_files"
				? { files, truncated: false }
				: undefined,
		);
	container = document.body.appendChild(document.createElement("div"));
	root = createRoot(container);
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

it("creating a project opens it", async () => {
	const onSave = vi.fn(async () => {});
	const onClose = vi.fn();
	await render(
		<ProjectDialog
			onClose={onClose}
			onPickFolder={async () => "/work/old"}
			onSave={onSave}
		/>,
	);
	await type("Name", " EP ");
	await type("What does finished look like?", "Four songs mixed");
	await click("Use a folder you already have");
	expect(document.body.textContent).toContain("/work/old");
	await click("Create project");
	expect(onSave).toHaveBeenCalledExactlyOnceWith({
		name: "EP",
		goal: "Four songs mixed",
		folder: "/work/old",
	});
	expect(onClose).toHaveBeenCalledOnce();
});

it("keeps the form open and says why when creating fails", async () => {
	const onClose = vi.fn();
	await render(
		<ProjectDialog
			onClose={onClose}
			onPickFolder={async () => null}
			onSave={async () => {
				throw new Error("Another project already uses that folder.");
			}}
		/>,
	);
	expect(button("Create project").disabled).toBe(true);
	await type("Name", "EP");
	await click("Create project");
	expect(document.querySelector('[role="alert"]')?.textContent).toBe(
		"Another project already uses that folder.",
	);
	expect(onClose).not.toHaveBeenCalled();
});

it("an existing folder still shows the folder permission question", async () => {
	const onDecline = vi.fn();
	await render(
		<WorkspaceTrustGate
			onDecline={onDecline}
			onTrust={() => {}}
			path="/work/old"
		/>,
	);
	expect(container.textContent).toContain(
		"Allow Nimble to work in this folder?",
	);
	expect(container.textContent).not.toMatch(/hooks|plugins|trust/i);
	await click("Not now");
	expect(onDecline).toHaveBeenCalledOnce();
});

it("a missing folder offers Find the folder", async () => {
	const onUpdate = vi.fn(async () => {});
	const heading = (folderFound: boolean) => (
		<ProjectHeading
			onBack={() => {}}
			onPickFolder={async () => "/moved/harbour"}
			onUpdate={onUpdate}
			project={{ ...project, folderFound }}
		/>
	);
	await render(heading(true));
	expect(container.textContent).not.toContain("Find the folder");
	await render(heading(false));
	await click("Find the folder");
	expect(onUpdate).toHaveBeenCalledWith({ folder: "/moved/harbour" });
});

it("Remove from Nimble says the files stay", async () => {
	const onRemove = vi.fn(async () => {});
	await render(panels({ onRemove }));
	await click("Remove from Nimble");
	expect(onRemove).not.toHaveBeenCalled();
	expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
		"The folder and every file in it stay where they are.",
	);
	await click("Remove project");
	expect(onRemove).toHaveBeenCalledOnce();
});

it("documents and your files are separate", async () => {
	const file = (path: string, madeByNimble: boolean) => ({
		path,
		name: path,
		modifiedAt: "2026-12-23T10:00:00.000Z",
		madeByNimble,
	});
	files = [file("Listing.docx", true), file("Survey.pdf", false)];
	await render(panels({}));
	const section = (title: string) =>
		[...container.querySelectorAll("section")].find(
			(node) => node.querySelector("h2")?.textContent === title,
		)?.textContent;
	expect(section("Documents")).toContain("Listing.docx");
	expect(section("Documents")).not.toContain("Survey.pdf");
	expect(section("Your files")).toContain("Survey.pdf");
	await act(async () =>
		[...container.querySelectorAll("button")]
			.find((node) => node.textContent?.includes("Survey.pdf"))
			?.click(),
	);
	expect(invoke).toHaveBeenCalledWith("open_project_file", {
		id: "p1",
		path: "Survey.pdf",
	});
});

it("adding a remembered line says it applies to new conversations", async () => {
	const onUpdate = vi.fn(async () => {});
	await render(panels({ onUpdate }));
	expect(container.textContent).toContain("apply to new conversations");
	await type("Something to remember", " Use the survey's floor area ");
	await click("Add");
	expect(onUpdate).toHaveBeenLastCalledWith({
		remembers: [
			project.remembers[0],
			{ id: expect.any(String), text: "Use the survey's floor area" },
		],
	});
	await click("Remove: Prices in pounds");
	expect(onUpdate).toHaveBeenLastCalledWith({ remembers: [] });
});

it("keeps a remembered line that could not be saved", async () => {
	const onUpdate = vi.fn(async () => {
		throw new Error("no");
	});
	await render(panels({ onUpdate }));
	await type("Something to remember", "Keep me");
	await click("Add");
	expect(
		container.querySelector<HTMLInputElement>(
			"[aria-label='Something to remember']",
		)?.value,
	).toBe("Keep me");
});

it("Ask before every change saves", async () => {
	const onUpdate = vi.fn(async () => {});
	await render(panels({ onUpdate }));
	await act(async () =>
		(container.querySelector('[role="switch"]') as HTMLElement).click(),
	);
	expect(onUpdate).toHaveBeenCalledWith({ askBeforeChanges: true });
});

it("shows only this project's questions and conversations", () => {
	const threads = [thread("a", "/work/harbour/"), thread("b", "/work/other")];
	const own = forProject(project, threads, [question("a"), question("b")]);
	expect(own.threads.map(({ title }) => title)).toEqual(["Job a"]);
	expect(own.items.map(({ sessionId }) => sessionId)).toEqual(["a"]);
});

it("project cards say what needs you and when each was last used", async () => {
	const onOpen = vi.fn();
	const view = (historyComplete: boolean) => (
		<ProjectsView
			error={null}
			historyComplete={historyComplete}
			isLoading={false}
			items={[question("a")]}
			onCreate={() => {}}
			onOpen={onOpen}
			projects={[project, { ...project, id: "p2", name: "EP", folder: "/ep" }]}
			threads={[thread("a", "/work/harbour")]}
		/>
	);
	await render(view(true));
	const cards = [...container.querySelectorAll("li")].map(
		(card) => card.textContent,
	);
	expect(cards[0]).toContain("Needs you");
	expect(cards[0]).toContain("Used 2 days ago");
	expect(cards[1]).toContain("Not used yet");
	await render(view(false));
	expect(container.textContent).not.toContain("Not used yet");
	await act(async () =>
		container
			.querySelector("li button")
			?.dispatchEvent(new MouseEvent("click", { bubbles: true })),
	);
	expect(onOpen).toHaveBeenCalledWith("p1");
});

it("opens a Word file as a page in Nimble, and other files in their app", async () => {
	const onOpenDocument = vi.fn();
	files = [
		{
			path: "Letter.docx",
			name: "Letter.docx",
			modifiedAt: "2026-12-20T10:00:00.000Z",
			madeByNimble: true,
		},
		{
			path: "Costs.xlsx",
			name: "Costs.xlsx",
			modifiedAt: "2026-12-20T10:00:00.000Z",
			madeByNimble: false,
		},
		{
			path: "Pitch.pptx",
			name: "Pitch.pptx",
			modifiedAt: "2026-12-20T10:00:00.000Z",
			madeByNimble: false,
		},
	];
	await render(panels({ onOpenDocument }));
	const row = (title: string) =>
		container.querySelector<HTMLElement>(`[title="${title}"]`);
	await act(async () => row("Letter.docx")?.click());
	expect(onOpenDocument).toHaveBeenCalledWith("Letter.docx");
	expect(invoke).not.toHaveBeenCalledWith(
		"open_project_file",
		expect.anything(),
	);
	await act(async () => row("Costs.xlsx")?.click());
	expect(onOpenDocument).toHaveBeenCalledWith("Costs.xlsx");
	await act(async () => row("Pitch.pptx")?.click());
	expect(invoke).toHaveBeenCalledWith("open_project_file", {
		id: "p1",
		path: "Pitch.pptx",
	});
});

it("a PDF and an older document open in Nimble too", async () => {
	const onOpenDocument = vi.fn();
	files = ["Plan.pdf", "Old.doc"].map((name) => ({
		path: name,
		name,
		modifiedAt: "2026-12-20T10:00:00.000Z",
		madeByNimble: false,
	}));
	await render(panels({ onOpenDocument }));
	for (const { path } of files) {
		await act(async () =>
			container.querySelector<HTMLElement>(`[title="${path}"]`)?.click(),
		);
		expect(onOpenDocument).toHaveBeenLastCalledWith(path);
	}
});
