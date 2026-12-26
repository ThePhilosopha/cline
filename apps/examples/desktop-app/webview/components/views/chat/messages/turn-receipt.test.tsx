// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JobUndo } from "@/hooks/use-job-undo";
import type { JobReceipt } from "@/lib/job-receipt";
import { TurnReceipt } from "./turn-receipt";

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

const receipt: JobReceipt = { read: 1, made: 1, changed: 1, deleted: 0 };
const changes = {
	files: [
		{
			path: "Photo.png",
			status: "A" as const,
			additions: null,
			deletions: null,
		},
		{ path: "Notes.txt", status: "M" as const, additions: 2, deletions: 1 },
	],
	omitted: 0,
};
const undo = (state: JobUndo["state"], extra = {}): JobUndo => ({
	state,
	pending: false,
	error: null,
	toggle: vi.fn(async () => {}),
	...extra,
});
const show = (props: Partial<Parameters<typeof TurnReceipt>[0]>) =>
	act(async () =>
		root.render(
			<TurnReceipt
				changes={changes}
				onReview={vi.fn()}
				receipt={receipt}
				{...props}
			/>,
		),
	);
const press = (label: string) =>
	act(async () => {
		const button = [...document.querySelectorAll("button")].findLast(
			(candidate) => candidate.textContent === label,
		);
		if (!button) throw new Error(`No button ${label}`);
		button.click();
	});

it("binary files show no line counts", async () => {
	await show({});
	const row = (name: string) =>
		container.querySelector(`[title="${name}"]`)?.textContent;
	expect(row("Photo.png")).toBe("Photo.pngMade");
	expect(row("Notes.txt")).toContain("+2");
	expect(container.textContent).toContain("Read 1 file, made 1, changed 1");
	expect(container.textContent).not.toContain("$");
});

it("shows the estimated cost when there is one", async () => {
	await show({ receipt: { ...receipt, costUsd: 0.034 } });
	expect(container.textContent).toContain("Estimated cost $0.03");
});

it("asks before undoing, and says other changes go too", async () => {
	const jobUndo = undo({ state: "can-undo", runCount: 1 });
	await show({ undo: jobUndo });
	await press("Undo changes");
	expect(jobUndo.toggle).not.toHaveBeenCalled();
	expect(document.body.textContent).toContain(
		"Undo the changes from this job? Everything in this folder goes back to how it was before the job, including changes you made since. You can bring them back.",
	);
	await press("Undo changes");
	expect(jobUndo.toggle).toHaveBeenCalledOnce();
});

it("Undo becomes Bring the changes back", async () => {
	const jobUndo = undo({ state: "undone", runCount: 1 });
	await show({ undo: jobUndo, changes: undefined });
	expect(container.textContent).toContain(
		"The changes from this job are undone",
	);
	expect(container.textContent).not.toContain("Undo changes");
	await press("Bring the changes back");
	expect(document.body.textContent).toContain(
		"Changes you made since then are removed",
	);
	await press("Bring the changes back");
	expect(jobUndo.toggle).toHaveBeenCalledOnce();
});

it.each([
	[
		"too-large",
		"This folder is too large to copy, so changes cannot be undone.",
	],
	[
		"no-copy",
		"Nimble has no copy from before this job, so changes cannot be undone.",
	],
	["tracked-elsewhere", "Go back to here"],
] as const)("explains why undo is unavailable: %s", async (reason, text) => {
	await show({ undo: undo({ state: "unavailable", reason }) });
	expect(container.textContent).toContain(text);
	expect(container.textContent).not.toContain("Undo changes");
	await show({
		undo: undo({ state: "unavailable", reason }),
		receipt: { read: 2, made: 0, changed: 0, deleted: 0 },
		changes: undefined,
	});
	expect(container.textContent).not.toContain(text);
});

it("shows why an undo failed", async () => {
	await show({
		undo: undo(
			{ state: "can-undo", runCount: 1 },
			{ error: "Another job is still working in this folder." },
		),
	});
	expect(container.querySelector('[role="alert"]')?.textContent).toBe(
		"Another job is still working in this folder.",
	);
});

it("opens a Word file as a document, and other files as before", async () => {
	const onOpenDocument = vi.fn();
	const onReview = vi.fn();
	const file = { status: "M" as const, additions: null, deletions: null };
	await show({
		onOpenDocument,
		onReview,
		changes: {
			files: [
				{ ...file, path: "Letters/Viewing letter.docx" },
				{ ...file, path: "Photo.png" },
				{ ...file, path: "Old.docx", status: "D" as const },
			],
			omitted: 0,
		},
	});
	for (const title of [
		"Letters/Viewing letter.docx",
		"Photo.png",
		"Old.docx",
	]) {
		await act(async () =>
			container.querySelector<HTMLElement>(`[title="${title}"]`)?.click(),
		);
	}
	expect(onOpenDocument.mock.calls).toEqual([["Letters/Viewing letter.docx"]]);
	expect(onReview.mock.calls).toEqual([["Photo.png"], ["Old.docx"]]);
});
