// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilePanel } from "./file-panel";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

let container: HTMLDivElement;
let view: Root;
let readable = true;
const onOpen = vi.fn();
const show = async (path: string) =>
	await act(async () =>
		view.render(
			<FilePanel
				onClose={vi.fn()}
				onOpen={onOpen}
				path={path}
				projectId="p1"
			/>,
		),
	);
const button = (name: string) =>
	[...container.querySelectorAll("button")].find(
		({ textContent }) => textContent === name,
	);
const press = async (name: string) =>
	await act(async () => button(name)?.click());

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("matchMedia", () => ({
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
	readable = true;
	onOpen.mockReset();
	invoke.mockReset();
	invoke.mockImplementation(
		async (command: string, { from }: { from: number }) =>
			command === "document_pages"
				? {
						total: 7,
						images: Array.from(
							{ length: Math.min(5, 7 - from) },
							(_, index) => `data:image/jpeg;base64,${from + index}`,
						),
						...(from === 0 ? { readable } : {}),
					}
				: { path: "Old.docx" },
	);
	container = document.createElement("div");
	document.body.append(container);
	view = createRoot(container);
});

afterEach(async () => {
	await act(async () => view.unmount());
	container.remove();
	vi.unstubAllGlobals();
});

it("a PDF shows its pages, five at a time", async () => {
	await show("Plan.pdf");
	expect(container.querySelectorAll("img")).toHaveLength(5);
	expect(container.querySelector("img")?.alt).toBe("Page 1 of 7");
	await press("Show 2 more pages");
	expect(container.querySelectorAll("img")).toHaveLength(7);
	expect(button("Show 2 more pages")).toBeUndefined();
	expect(container.textContent).not.toContain("readable words");
});

it("a scanned PDF says it has no readable words", async () => {
	readable = false;
	await show("Scan.pdf");
	expect(container.textContent).toContain("This PDF has no readable words.");
	expect(container.querySelectorAll("img")).toHaveLength(5);
});

it("an old .doc offers a Word copy and leaves the original", async () => {
	await show("Old.doc");
	expect(invoke).not.toHaveBeenCalled();
	expect(container.textContent).toContain("The original stays as it is.");
	expect(container.textContent).toContain("may not carry over");
	await press("Make a Word copy");
	expect(invoke.mock.calls.map(([command]) => command)).toEqual([
		"copy_as_word",
	]);
	expect(onOpen).toHaveBeenCalledWith("Old.docx");
});

it("says plainly when a PDF cannot be shown", async () => {
	invoke.mockRejectedValue(
		new Error("This PDF has a password. Open it in your usual app."),
	);
	await show("Locked.pdf");
	expect(container.querySelector('[role="alert"]')?.textContent).toBe(
		"This PDF has a password. Open it in your usual app.",
	);
	expect(button("Open in your app")).toBeDefined();
});
