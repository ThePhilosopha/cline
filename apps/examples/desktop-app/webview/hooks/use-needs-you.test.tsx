// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type NeedsYouItem, useNeedsYou } from "./use-needs-you";

const { invoke, listeners } = vi.hoisted(() => ({
	invoke: vi.fn(),
	listeners: new Map<string, (payload: unknown) => void>(),
}));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: {
		invoke,
		subscribe: (event: string, listener: (payload: unknown) => void) => {
			listeners.set(event, listener);
			return () => listeners.delete(event);
		},
		subscribeTransportState: (listener: (state: unknown) => void) => {
			listeners.set("transport", listener);
			listener("connected");
			return () => listeners.delete("transport");
		},
	},
}));

const base = {
	environmentId: "local",
	sessionId: "s1",
	createdAt: "2026-12-24T10:00:00.000Z",
};
const question: NeedsYouItem = {
	...base,
	kind: "question",
	requestId: "q1",
	question: "Which tone?",
	options: ["Warm", "Formal"],
};
const earlier: NeedsYouItem = {
	...base,
	kind: "earlier-question",
	question: "Which tone?",
	options: ["Warm", "Formal"],
};
const permission: NeedsYouItem = {
	...base,
	kind: "permission",
	requestId: "p1",
	toolName: "fetch_web_content",
	input: {},
};

let hook: ReturnType<typeof useNeedsYou>;
let root: Root;
let listed: NeedsYouItem[];
let failure: Error | null;
const onContinue = vi.fn(async () => {});

function Harness() {
	hook = useNeedsYou({ onContinue });
	return null;
}
const lists = () =>
	invoke.mock.calls.filter(([command]) => command === "list_needs_you").length;

beforeEach(async () => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	listed = [question];
	failure = null;
	onContinue.mockClear();
	invoke.mockReset().mockImplementation(async (command: string) => {
		if (command === "list_needs_you") return listed;
		if (failure) throw failure;
		return true;
	});
	root = createRoot(document.createElement("div"));
	await act(async () => root.render(<Harness />));
});
afterEach(async () => {
	await act(async () => root.unmount());
});

it.each([
	["ask_question_requested", {}],
	["ask_question_answered", {}],
	["ask_question_cancelled", {}],
	["tool_approval_state", {}],
	["session_deleted", {}],
	["transport", "connected"],
])("refreshes on %s", async (event, payload) => {
	expect(hook.items).toEqual([question]);
	const before = lists();
	listed = [];
	await act(async () => listeners.get(event)?.(payload));
	expect(lists()).toBe(before + 1);
	expect(hook.items).toEqual([]);
});

it("answers a question in its own environment", async () => {
	listed = [];
	await act(async () => hook.answer(question, "Warm"));
	expect(invoke).toHaveBeenCalledWith("respond_ask_question", {
		environmentId: "local",
		requestId: "q1",
		answer: "Warm",
	});
	expect(hook.items).toEqual([]);
});

it.each([
	"unknown ask question request: q1",
	"tool approval does not belong to this connection",
])("treats '%s' as already answered", async (text) => {
	failure = new Error(text);
	listed = [];
	await act(async () => hook.answer(question, "Warm"));
	await act(async () => hook.allow(permission, true));
	expect(hook.error).toBeNull();
	expect(hook.items).toEqual([]);
});

it("shows other failures and keeps the question", async () => {
	failure = new Error("socket closed");
	await act(async () => hook.answer(question, "Warm"));
	expect(hook.error).toBe("Nimble could not send your answer. Try again.");
	expect(hook.items).toEqual([question]);
});

it("continues the conversation when an earlier question is answered", async () => {
	await act(async () => hook.answer(earlier, "Formal"));
	expect(onContinue).toHaveBeenCalledWith(
		earlier,
		"Which tone?\nMy answer: Formal",
	);
	expect(invoke).not.toHaveBeenCalledWith(
		"respond_ask_question",
		expect.anything(),
	);
});

it("passes on a permission for the whole conversation", async () => {
	await act(async () => hook.allow(permission, true, true));
	expect(invoke).toHaveBeenCalledWith(
		"respond_tool_approval",
		expect.objectContaining({
			environmentId: "local",
			sessionId: "s1",
			requestId: "p1",
			approved: true,
			forConversation: true,
		}),
	);
});
