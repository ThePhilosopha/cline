// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { PermissionCard } from "./permission-card";

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	container = document.body.appendChild(document.createElement("div"));
	root = createRoot(container);
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});
const show = (toolName: string, input: unknown) =>
	act(async () =>
		root.render(
			<PermissionCard
				input={input}
				onAllow={() => {}}
				onDecline={() => {}}
				toolName={toolName}
			/>,
		),
	);
const description = () =>
	container.querySelector(
		`[id="${container.querySelector("article")?.getAttribute("aria-describedby")}"]`,
	)?.textContent;
const summary = () => container.querySelector("summary")?.textContent;

it("describes a program and offers its code, closed", async () => {
	await show("editor", { path: "/a/Listings/go.py", new_text: "print(1)" });
	expect(description()).toContain("asks again before running it");
	expect(description()).toContain("Saves in: Listings folder");
	expect(summary()).toBe("Show the code");
	expect(container.querySelector("details")?.open).toBe(false);
	expect(container.querySelector("pre")?.textContent).toContain("print(1)");
});

it("opens an install that also deletes, with both warnings", async () => {
	await show("run_commands", { commands: ["pip install x", "rm -r old"] });
	expect(container.querySelector("h4")?.textContent).toBe(
		"Install extra software?",
	);
	expect(description()).toContain("adds software");
	expect(description()).toContain("This can delete or move files.");
	expect(summary()).toBe("Show the code");
	expect(container.querySelector("details")?.open).toBe(true);
});

it("says details for anything that is not code, and adds no empty description", async () => {
	await show("search_codebase", { queries: ["x"] });
	expect(summary()).toBe("Show details");
	expect(
		container.querySelector("article")?.hasAttribute("aria-describedby"),
	).toBe(false);
});
