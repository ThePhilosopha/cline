// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SheetPanel } from "./sheet-panel";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({ desktopClient: { invoke } }));

let container: HTMLDivElement;
let view: Root;
const show = async () =>
	await act(async () =>
		view.render(
			<SheetPanel onClose={vi.fn()} path="Fees.xlsx" projectId="p1" />,
		),
	);
const button = (name: string) =>
	[...container.querySelectorAll("button")].find(
		({ textContent }) => textContent === name,
	);
const press = async (name: string) =>
	await act(async () => button(name)?.click());
const rows = () =>
	[...container.querySelectorAll("tbody tr")].map((row) =>
		[...row.children].map(({ textContent }) => textContent),
	);

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	vi.stubGlobal("matchMedia", () => ({
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
	invoke.mockReset();
	invoke.mockResolvedValue({
		truncated: false,
		sheets: [
			{
				name: "Fees",
				columns: 2,
				hidden: 3,
				rows: [
					{ row: 1, cells: [{ shown: "Fee" }, { shown: "Tax" }] },
					{ row: 3, cells: [null, { shown: "£2.00", formula: "A3*0.2" }] },
				],
			},
			{
				name: "Notes",
				columns: 1,
				hidden: 0,
				rows: [{ row: 1, cells: [{ shown: "Draft" }] }],
			},
		],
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

it("shows cells under column letters and row numbers, one sheet at a time", async () => {
	await show();
	expect(invoke).toHaveBeenCalledWith(
		"open_sheet",
		{ id: "p1", path: "Fees.xlsx" },
		{ timeoutMs: null },
	);
	expect(
		[...container.querySelectorAll("thead th")].map((h) => h.textContent),
	).toEqual(["Row", "A", "B"]);
	expect(rows()).toEqual([
		["1", "Fee", "Tax"],
		["3", "", "£2.00"],
	]);
	expect(container.textContent).toContain("3 more rows are not shown here");
	await press("Notes");
	expect(rows()).toEqual([["1", "Draft"]]);
});

it("shows the formula behind a cell that is pressed", async () => {
	await show();
	await press("£2.00");
	expect(container.textContent).toContain("B3 =A3*0.2");
});

it("says what to do for a formula with no result", async () => {
	invoke.mockResolvedValue({
		truncated: false,
		sheets: [
			{
				name: "Fees",
				columns: 1,
				hidden: 0,
				rows: [{ row: 1, cells: [{ shown: "", formula: "IF(1,2)" }] }],
			},
		],
	});
	await show();
	expect(container.querySelector("td")?.title).toBe(
		"Open in Excel to calculate",
	);
	expect(button("Open in Excel to calculate")).toBeDefined();
});

it("says why a file could not be shown", async () => {
	invoke.mockRejectedValue(new Error("That file is larger than 24 MB."));
	await show();
	expect(container.querySelector('[role="alert"]')?.textContent).toContain(
		"larger than 24 MB",
	);
});
