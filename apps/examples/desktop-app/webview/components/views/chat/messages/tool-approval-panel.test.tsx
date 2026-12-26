// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToolApprovalPanel } from "./tool-approval-panel";

let container: HTMLDivElement;
let root: Root;
const onApprove = vi.fn();
const onReject = vi.fn();
beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	vi.clearAllMocks();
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
			<ToolApprovalPanel
				items={[
					{
						requestId: "r",
						sessionId: "s",
						createdAt: "2026-12-24T10:00:00Z",
						toolCallId: "t",
						toolName,
						input,
					},
				]}
				onApprove={onApprove}
				onReject={onReject}
				pendingActions={{}}
				requestErrors={{}}
			/>,
		),
	);
const press = (label: string) =>
	act(async () =>
		[...container.querySelectorAll("button")]
			.find((button) => button.textContent === label)
			?.click(),
	);
const labels = () =>
	[...container.querySelectorAll("button")].map((button) => button.textContent);

it("shows a deleting command openly, with only Allow and Not now", async () => {
	await show("run_commands", { commands: ["rm -r old"] });
	expect(container.textContent).toContain("Run a task on this computer?");
	expect(container.querySelector("details")?.open).toBe(true);
	expect(container.querySelector("pre")?.textContent).toBe("rm -r old");
	expect(labels()).toEqual(["Allow", "Not now"]);
	await press("Allow");
	expect(onApprove).toHaveBeenCalledWith("r", false);
	await press("Not now");
	expect(onReject).toHaveBeenCalledWith("r");
});

it("offers web pages for the whole conversation, details closed", async () => {
	await show("fetch_web_content", {
		requests: [{ url: "https://example.com/a", prompt: "x" }],
	});
	expect(container.textContent).toContain("Open a page on example.com?");
	expect(container.querySelector("details")?.open).toBe(false);
	await press("Allow for this conversation");
	expect(onApprove).toHaveBeenCalledWith("r", true);
});

it("never shows a raw name as the question", async () => {
	await show("editor", { path: "Listing.docx", new_text: "x" });
	expect(container.querySelector("h4")?.textContent).toBe("Make Listing.docx?");
	expect(labels()).toEqual(["Allow", "Not now"]);
});

it("tucks an ordinary command away and warns plainly", async () => {
	await show("run_commands", { commands: ["sips -s format png a.jpg"] });
	expect(container.textContent).toContain(
		"This can change files on this computer.",
	);
	expect(container.querySelector("details")?.open).toBe(false);
});

it("opens a command that looks able to delete files", async () => {
	await show("run_commands", { commands: ["rm -r old"] });
	expect(container.textContent).toContain("This can delete or move files.");
	expect(container.querySelector("details")?.open).toBe(true);
});
