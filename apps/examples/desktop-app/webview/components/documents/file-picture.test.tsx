// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilePicture } from "./file-picture";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

let container: HTMLDivElement;
let view: Root;
let seen: ((visible: boolean) => void)[];
let waiting: ((picture: string | null) => void)[];
const settle = async (action: () => void) =>
	await act(async () => {
		action();
		await new Promise((done) => setTimeout(done));
	});

beforeEach(async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	seen = [];
	waiting = [];
	vi.stubGlobal(
		"IntersectionObserver",
		class {
			constructor(tell: (entries: { isIntersecting: boolean }[]) => void) {
				seen.push((visible) => tell([{ isIntersecting: visible }]));
			}
			observe() {}
			disconnect() {}
		},
	);
	invoke.mockReset();
	invoke.mockImplementation(
		() => new Promise((resolve) => waiting.push(resolve)),
	);
	container = document.createElement("div");
	document.body.append(container);
	view = createRoot(container);
	await act(async () =>
		view.render(
			["a.docx", "b.pdf", "c.xlsx"].map((path) => (
				<FilePicture key={path} modifiedAt="1" path={path} projectId="p1" />
			)),
		),
	);
});

afterEach(async () => {
	await settle(() => {
		for (const done of waiting) done(null);
	});
	await act(async () => view.unmount());
	container.remove();
	vi.unstubAllGlobals();
});

it("asks for a picture only once the card is on screen, two at a time", async () => {
	expect(invoke).not.toHaveBeenCalled();
	await settle(() => {
		for (const tell of seen) tell(true);
	});
	expect(invoke).toHaveBeenCalledTimes(2);
	await settle(() => waiting[0]?.("data:image/png;base64,AA=="));
	expect(invoke).toHaveBeenCalledTimes(3);
	expect(container.querySelectorAll("img")).toHaveLength(1);
});

it("a card without a picture shows the file symbol", async () => {
	expect(container.querySelectorAll("svg")).toHaveLength(3);
	await settle(() => seen[0]?.(true));
	await settle(() => waiting[0]?.(null));
	expect(container.querySelector("img")).toBeNull();
	expect(container.querySelectorAll("svg")).toHaveLength(3);
});
