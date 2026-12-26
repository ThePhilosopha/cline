// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ShownOffer } from "../../../sidecar/documents/polish";
import { PolishOffer } from "./polish-offer";

const wire = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke: wire.invoke, subscribe: () => () => {} },
}));

const OFFER: ShownOffer = {
	projectId: "p1",
	path: "Contract.docx",
	name: "Contract.docx",
	suggested: "letter",
	reason: "<b>Calm</b> suits a contract.",
	previews: (["report", "letter", "studio"] as const).map((design) => ({
		design,
		html: `<article>${design} page</article>`,
	})),
};
let container: HTMLDivElement;
let view: Root;
let offer: ShownOffer | null;
const onOpenDocument = vi.fn();
const onAgain = vi.fn();

const render = async (working = false) => {
	await act(async () =>
		view.render(
			<PolishOffer
				onAgain={onAgain}
				onOpenDocument={onOpenDocument}
				sessionId="s1"
				working={working}
			/>,
		),
	);
};
const button = (name: string, within: ParentNode = document) =>
	[...within.querySelectorAll("button")].find(
		(item) => (item.getAttribute("aria-label") ?? item.textContent) === name,
	) as HTMLButtonElement;
const press = async (item: HTMLButtonElement) =>
	await act(async () => item.click());

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal(
		"ResizeObserver",
		class {
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	offer = structuredClone(OFFER);
	onOpenDocument.mockReset();
	onAgain.mockReset();
	wire.invoke.mockReset();
	wire.invoke.mockImplementation(async (command: string) => {
		if (command === "get_polish_offer") return offer;
		if (command === "list_project_files")
			return {
				files: [
					{ path: "Contract.docx", name: "Contract.docx" },
					{ path: "Brand.docx", name: "Brand.docx" },
				],
			};
		return { path: "Contract (polished).docx" };
	});
	container = document.createElement("div");
	document.body.append(container);
	view = createRoot(container);
});

afterEach(async () => {
	await act(async () => view.unmount());
	container.remove();
	vi.unstubAllGlobals();
});

it("shows three pages, marks the suggested one and gives the reason as text", async () => {
	await render();
	expect(container.querySelectorAll("iframe")).toHaveLength(3);
	const [, letter] = container.querySelectorAll("li");
	expect(letter?.textContent).toContain("Suggested");
	expect(letter?.textContent).toContain("<b>Calm</b> suits a contract.");
	expect(container.textContent?.match(/Suggested/g)).toHaveLength(1);
});

it("choosing makes no request to the assistant, and opens the new file", async () => {
	await render();
	await press(button("Use the Studio design"));
	expect(wire.invoke.mock.calls.map(([command]) => command)).not.toContain(
		"chat_session_command",
	);
	expect(wire.invoke).toHaveBeenCalledWith(
		"choose_polish",
		{ sessionId: "s1", look: { design: "studio", accent: 0 } },
		expect.anything(),
	);
	expect(onOpenDocument).toHaveBeenCalledWith("p1", "Contract (polished).docx");
	expect(container.textContent).toContain(
		"Saved as Contract (polished).docx. The original is untouched.",
	);
	// Another can still be chosen.
	expect(button("Use the Report design").disabled).toBe(false);
});

it("a larger view opens on a page, and can be chosen there", async () => {
	await render();
	await press(button("See Letter larger"));
	await press(
		button("Close", document.querySelector('[role="dialog"]') as HTMLElement),
	);
	await act(async () => await new Promise((done) => setTimeout(done, 20)));
	expect(document.activeElement).toBe(button("See Letter larger"));
	await press(button("See Letter larger"));
	const dialog = document.querySelector('[role="dialog"]') as HTMLElement;
	expect(dialog.querySelector("iframe")?.getAttribute("srcdoc")).toContain(
		"letter page",
	);
	const note = [...dialog.querySelectorAll("p")].find((p) =>
		/^First pages of .+ only$/.test(p.textContent ?? ""),
	);
	expect(note?.className).not.toContain("sr-only");
	await press(button("Use this design", dialog));
	expect(onOpenDocument).toHaveBeenCalled();
	expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("another document's look can be used", async () => {
	await render();
	await press(button("Match another document"));
	expect(button("Contract.docx")).toBeUndefined();
	await press(button("Brand.docx"));
	expect(wire.invoke).toHaveBeenCalledWith(
		"choose_polish",
		{ sessionId: "s1", look: { fromPath: "Brand.docx" } },
		expect.anything(),
	);
	expect(button("Brand.docx")).toBeUndefined();
});

it("says which words differ from a PDF, or that all match", async () => {
	offer = {
		...OFFER,
		original: "Contract.pdf",
		differences: { missing: ["950"], added: ["960"], more: 3 },
	};
	await render();
	expect(container.textContent).toContain(
		"These words differ from the original:",
	);
	expect(container.textContent).toContain("Only in Contract.pdf: 950");
	expect(container.textContent).toContain("Only in the new version: 960");
	expect(container.textContent).toContain("And 3 more.");
	await act(async () => view.unmount());
	view = createRoot(container);
	offer.differences = { missing: [], added: [], more: 0 };
	await render();
	expect(container.textContent).toContain("Every word matches the original.");
	await act(async () => view.unmount());
	view = createRoot(container);
	offer.differences = undefined;
	await render();
	expect(container.textContent).toContain(
		"Nimble could not compare the words with Contract.pdf. Please check them yourself.",
	);
});

it("a changed original offers a fresh start", async () => {
	offer = {
		...OFFER,
		previews: undefined,
		problem: "Contract.docx has changed since these designs were made.",
	};
	await render();
	expect(container.querySelector("iframe")).toBeNull();
	await press(button("Make new designs"));
	expect(onAgain).toHaveBeenCalledWith("Contract.docx");
});

it("waits for the job to finish, and shows nothing without an offer", async () => {
	await render(true);
	expect(container.textContent).toBe("");
	offer = null;
	await render(false);
	expect(container.textContent).toBe("");
});

it("a failed save is said plainly", async () => {
	await render();
	wire.invoke.mockRejectedValueOnce(new Error("ENOSPC: no space left"));
	await press(button("Use the Report design"));
	expect(container.querySelector('[role="alert"]')?.textContent).toBe(
		"Nimble could not save this design.",
	);
	expect(onOpenDocument).not.toHaveBeenCalled();
});
