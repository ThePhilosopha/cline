// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NeedsYouItem } from "@/hooks/use-needs-you";
import type { ProjectSummary } from "@/hooks/use-projects";
import { JOBS, StartPanelTop } from "../views/chat/job-tiles";
import { ContinueList } from "./continue-list";
import { NeedsYou } from "./needs-you";
import { ProjectPicker } from "./project-picker";
import { TodayHeading, TodayPanels, waitingStatement } from "./today";

let container: HTMLDivElement;
let root: Root;
const render = (node: ReactNode) => act(async () => root.render(node));
const button = (text: string) => {
	const found = [...container.querySelectorAll("button")].find((candidate) =>
		candidate.textContent?.includes(text),
	);
	if (!found) throw new Error(`No button "${text}"`);
	return found;
};
const click = (text: string) => act(async () => button(text).click());

beforeEach(() => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
	container = document.body.appendChild(document.createElement("div"));
	root = createRoot(container);
});
afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

const project = (id: string, folder: string): ProjectSummary => ({
	id,
	name: `Project ${id}`,
	goal: "",
	folder,
	remembers: [],
	askBeforeChanges: false,
	made: [],
	tasks: [],
	createdAt: "2026-12-01T00:00:00.000Z",
	folderFound: true,
});
const thread = (
	sessionId: string,
	status: "running" | "completed",
	workspacePath = "",
) => ({
	id: JSON.stringify(["local", sessionId]),
	title: `Job ${sessionId}`,
	status,
	time: "3h",
	workspacePath,
});
const question = (id: string): NeedsYouItem => ({
	kind: "question",
	environmentId: "local",
	sessionId: id,
	requestId: id,
	createdAt: "2026-12-24T10:00:00.000Z",
	question: `Question ${id}?`,
	options: ["Warm", "Formal"],
});

describe("Today", () => {
	it("the heading counts waiting items", () => {
		expect([0, 1, 2, 3, 11].map(waitingStatement)).toEqual([
			"Nothing is waiting on you.",
			"One thing needs you.",
			"Two things need you.",
			"Three things need you.",
			"11 things need you.",
		]);
	});

	it("first day shows Create a project and the orb", async () => {
		const onCreateProject = vi.fn();
		await render(
			<>
				<TodayHeading firstDay waiting={0} />
				<TodayPanels
					continueList={null}
					firstDay
					needsYou={null}
					onCreateProject={onCreateProject}
				/>
			</>,
		);
		expect(container.querySelector("[data-nimble-orb-state]")).not.toBeNull();
		expect(container.querySelector("h1")?.textContent).toContain(
			"What needs doing?",
		);
		await click("Create a project");
		expect(onCreateProject).toHaveBeenCalledOnce();
	});

	it("picking a job never sends", async () => {
		const onSelect = vi.fn();
		const onExample = vi.fn();
		const panel = (job: number | null, hasFiles = false) => (
			<StartPanelTop
				hasFiles={hasFiles}
				job={job}
				onExample={onExample}
				onSelectJob={onSelect}
				showJobs
			/>
		);
		await render(panel(null));
		expect(JOBS.map(({ label }) => label)).toEqual([
			"Research",
			"Plan",
			"Create",
			"Analyse",
			"Polish",
		]);
		await click("Plan");
		expect(onSelect).toHaveBeenCalledWith(1);
		expect(onExample).not.toHaveBeenCalled();
		await render(panel(1));
		await click("Plan my week");
		expect(onExample).toHaveBeenCalledExactlyOnceWith("Plan my week");
		await click("Turn a goal into steps");
		expect(onSelect).toHaveBeenLastCalledWith(null);
		await render(panel(1, true));
		expect(container.textContent).toContain("Summarise it");
		expect(container.textContent).not.toContain("Plan my week");
	});

	it("offers each project, No project and another folder", async () => {
		const onChange = vi.fn();
		const onChooseFolder = vi.fn();
		await render(
			<ProjectPicker
				folder="/Users/me/Letters"
				onChange={onChange}
				onChooseFolder={onChooseFolder}
				projects={[project("a", "/work/a")]}
			/>,
		);
		const select = container.querySelector("select") as HTMLSelectElement;
		expect([...select.options].map(({ text }) => text)).toEqual([
			"No project",
			"Project a",
			"Letters",
			"Choose a folder…",
		]);
		expect(select.selectedOptions[0]?.text).toBe("Letters");
		const pick = (index: number) =>
			act(async () => {
				select.selectedIndex = index;
				select.dispatchEvent(new Event("change", { bubbles: true }));
			});
		await pick(1);
		expect(onChange).toHaveBeenLastCalledWith("/work/a");
		await pick(0);
		expect(onChange).toHaveBeenLastCalledWith("");
		await pick(3);
		expect(onChooseFolder).toHaveBeenCalledOnce();
	});
});

describe("Continue", () => {
	it("a conversation that is waiting says so instead of working", async () => {
		await render(
			<ContinueList
				onOpen={vi.fn()}
				projects={[project("a", "/work/a")]}
				threads={[thread("1", "running"), thread("2", "running", "/work/a")]}
				waiting={[question("1"), question("2")]}
			/>,
		);
		const rows = [...container.querySelectorAll("li")].map(
			(row) => row.textContent,
		);
		expect(rows).toEqual([
			"Job 1Waiting for you",
			"Job 2Project a, waiting for you",
		]);
		expect(container.querySelector(".n-pulse")).toBeNull();
	});

	it("running jobs come first in Continue, five at most, with project names", async () => {
		const onOpen = vi.fn();
		await render(
			<ContinueList
				onOpen={onOpen}
				projects={[project("a", "/work/a")]}
				threads={[
					thread("1", "completed"),
					thread("2", "completed", "/work/a/"),
					thread("3", "running", "/work/a"),
					thread("4", "completed"),
					thread("5", "completed"),
					thread("6", "completed"),
				]}
			/>,
		);
		const rows = [...container.querySelectorAll("li")].map(
			(row) => row.textContent,
		);
		expect(rows).toHaveLength(5);
		expect(rows[0]).toContain("Job 3");
		expect(rows[0]).toContain("Working in Project a");
		expect(rows[2]).toContain("Project a, 3 hours ago");
		await click("Job 3");
		expect(onOpen).toHaveBeenCalledWith(thread("3", "running").id);
	});
});

describe("Needs you", () => {
	const actions = {
		onAllow: vi.fn(async () => {}),
		onAnswer: vi.fn(async () => {}),
		onDismiss: vi.fn(async () => {}),
		onOpen: vi.fn(),
	};
	const list = (items: NeedsYouItem[]) => (
		<NeedsYou
			{...actions}
			error={null}
			items={items}
			projects={[project("a", "/work/a")]}
			threads={[thread("q1", "running", "/work/a")]}
		/>
	);
	beforeEach(() => vi.clearAllMocks());

	it("answering a question on Today does not open the conversation", async () => {
		await render(list([question("q1"), question("q2")]));
		expect(container.textContent).toContain("Project a");
		await click("Warm");
		expect(actions.onAnswer).toHaveBeenCalledExactlyOnceWith(
			question("q1"),
			"Warm",
		);
		expect(actions.onOpen).not.toHaveBeenCalled();
		await render(list([question("q2")]));
		expect(document.activeElement?.textContent).toContain("Question q2?");
		await click("Formal");
		await render(list([]));
		expect(document.activeElement?.textContent).toBe("Needs you");
	});

	it("takes an answer that is not one of the choices", async () => {
		await render(list([question("q1")]));
		const input = container.querySelector("input") as HTMLInputElement;
		await act(async () => {
			Object.getOwnPropertyDescriptor(
				HTMLInputElement.prototype,
				"value",
			)?.set?.call(input, "  Neither ");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		await act(async () =>
			input.form?.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			),
		);
		expect(actions.onAnswer).toHaveBeenCalledWith(question("q1"), "Neither");
	});

	it('an earlier question says "Asked before Nimble closed"', async () => {
		const earlier: NeedsYouItem = {
			kind: "earlier-question",
			environmentId: "local",
			sessionId: "q1",
			createdAt: "2026-12-24T10:00:00.000Z",
			question: "Which tone?",
			options: ["Warm"],
		};
		await render(list([earlier]));
		expect(container.textContent).toContain("Asked before Nimble closed");
		await click("No longer needed");
		expect(actions.onDismiss).toHaveBeenCalledWith(earlier);
	});

	it("allows or declines a permission in place", async () => {
		const permission: NeedsYouItem = {
			kind: "permission",
			environmentId: "local",
			sessionId: "q1",
			requestId: "p1",
			createdAt: "2026-12-24T10:00:00.000Z",
			toolName: "fetch_web_content",
			input: { url: "https://example.com" },
		};
		await render(list([permission]));
		await click("Not now");
		expect(actions.onAllow).toHaveBeenCalledWith(permission, false, false);
	});
});
