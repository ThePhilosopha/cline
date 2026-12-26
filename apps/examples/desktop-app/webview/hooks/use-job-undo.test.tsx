// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type JobUndo, useJobUndo } from "./use-job-undo";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

let undo: JobUndo;
let root: Root;
function Harness(props: { sessionId: string | null; refreshKey: string }) {
	undo = useJobUndo({ enabled: true, environmentId: "local", ...props });
	return null;
}
const render = (sessionId: string | null, refreshKey = "1") =>
	act(async () =>
		root.render(<Harness refreshKey={refreshKey} sessionId={sessionId} />),
	);
beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	root = createRoot(document.createElement("div"));
	invoke
		.mockReset()
		.mockImplementation(async (command: string) =>
			command === "undo_job"
				? { state: "undone", runCount: 1 }
				: { state: "can-undo", runCount: 1 },
		);
});
afterEach(async () => {
	await act(async () => root.unmount());
});

it("undoes, then brings back", async () => {
	await render("s1");
	expect(undo.state).toEqual({ state: "can-undo", runCount: 1 });
	await act(async () => undo.toggle());
	expect(invoke).toHaveBeenLastCalledWith(
		"undo_job",
		{ environmentId: "local", sessionId: "s1" },
		{ timeoutMs: null },
	);
	expect(undo.state).toEqual({ state: "undone", runCount: 1 });
	await act(async () => undo.toggle());
	expect(invoke).toHaveBeenLastCalledWith(
		"bring_back_job",
		{ environmentId: "local", sessionId: "s1" },
		{ timeoutMs: null },
	);
});

it("shows why it failed and never carries over to another conversation", async () => {
	await render("s1");
	invoke.mockRejectedValueOnce(
		new Error("Another job is still working in this folder."),
	);
	await act(async () => undo.toggle());
	expect(undo.error).toBe("Another job is still working in this folder.");
	expect(undo.state).toEqual({ state: "can-undo", runCount: 1 });
	invoke.mockImplementation(() => new Promise(() => {}));
	await render("s2");
	expect(undo.state).toBeNull();
	expect(undo.error).toBeNull();
});

it("never shows a raw system error", async () => {
	await render("s1");
	invoke.mockRejectedValueOnce(new Error("Command failed: git -C /x add"));
	await act(async () => undo.toggle());
	expect(undo.error).toBe("Nimble could not put the files back. Try again.");
});
