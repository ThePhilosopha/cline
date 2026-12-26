// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProjectSummary } from "@/hooks/use-projects";
import { Board } from "./board";

let container: HTMLDivElement;
let root: Root;

const project = (tasks: ProjectSummary["tasks"]): ProjectSummary => ({
	id: "p1",
	name: "14 Harbour Lane",
	goal: "Listed and ready for viewings",
	folder: "/work/harbour",
	remembers: [],
	askBeforeChanges: false,
	made: [],
	tasks,
	createdAt: "2026-12-01T00:00:00.000Z",
	folderFound: true,
});
const tasks = [
	{ id: "1", title: "Book viewings", done: false },
	{
		id: "2",
		title: "Check totals",
		done: false,
		sessionId: "s2",
		running: true,
	},
	{ id: "3", title: "Write listing", done: false, sessionId: "s3" },
	{ id: "4", title: "Viewing plan", done: true },
];

const actions = () => ({
	onAdd: vi.fn(async () => {}),
	onMove: vi.fn(async () => {}),
	onRemove: vi.fn(async () => {}),
	onStart: vi.fn(),
	onOpen: vi.fn(),
});

const render = (props: Partial<ComponentProps<typeof Board>>) =>
	act(async () =>
		root.render(
			<Board
				projects={[project(tasks)]}
				waiting={new Set(["s3"])}
				{...actions()}
				{...props}
			/>,
		),
	);
const click = (label: string) =>
	act(async () => {
		const found = [...container.querySelectorAll("button")].find(
			(button) =>
				(button.getAttribute("aria-label") ?? button.textContent) === label,
		);
		if (!found) throw new Error(`No button "${label}"`);
		found.click();
	});
const column = (name: string) =>
	container.querySelector(`section[aria-label="${name}"]`)?.textContent ?? "";

beforeEach(() => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	container = document.body.appendChild(document.createElement("div"));
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

it("puts each card in the column its job is in", async () => {
	await render({});
	expect(column("To do")).toContain("Book viewings");
	expect(column("Working")).toContain("Check totals");
	expect(column("Needs you")).toContain("Write listing");
	expect(column("Done")).toContain("Viewing plan");
});

it("starts, moves, opens and removes a card", async () => {
	const done = actions();
	await render(done);
	await click("Start: Book viewings");
	expect(done.onStart).toHaveBeenCalledWith(
		expect.objectContaining({ id: "p1" }),
		"Book viewings",
	);
	await click("Mark done: Book viewings");
	expect(done.onMove).toHaveBeenCalledWith("p1", "1", true);
	await click("Move to To do: Viewing plan");
	expect(done.onMove).toHaveBeenCalledWith("p1", "4", false);
	await click("Check totals");
	expect(done.onOpen).toHaveBeenCalledWith("s2");
	await click("Remove: Book viewings");
	expect(done.onRemove).toHaveBeenCalledWith("p1", "1");
});

it("adds a typed card", async () => {
	const done = actions();
	await render(done);
	const field = container.querySelector<HTMLInputElement>(
		'input[aria-label="Add a card"]',
	) as HTMLInputElement;
	await act(async () => {
		Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		)?.set?.call(field, " Order sign ");
		field.dispatchEvent(new Event("input", { bubbles: true }));
	});
	await click("Add");
	expect(done.onAdd).toHaveBeenCalledWith("p1", "Order sign");
});

it("says to make a project first when there is none", async () => {
	await render({ projects: [] });
	expect(container.textContent).toContain("Create a project");
	expect(container.querySelector("input")).toBeNull();
});

it("says when a card was stopped by Not now", async () => {
	await render({
		projects: [
			project([
				{ id: "9", title: "Send offer", done: false, declined: true },
			] as never),
		],
		waiting: new Set(),
	});
	expect(column("To do")).toContain("You chose Not now");
});
