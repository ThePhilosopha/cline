// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSettingsVisibility } from "./use-settings-visibility";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke, subscribe: () => () => {} },
}));

let current: ReturnType<typeof useSettingsVisibility>;
let root: Root;
function Harness() {
	current = useSettingsVisibility("settings");
	return null;
}
const show = async (answers: Record<string, unknown>) => {
	invoke.mockImplementation(async (command: string) => {
		if (answers[command] instanceof Error) throw answers[command];
		return answers[command];
	});
	root = createRoot(document.createElement("div"));
	await act(async () => root.render(<Harness />));
	return current;
};

beforeEach(() => {
	(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => act(async () => root.unmount()));

it("hides both when none are set up", async () => {
	expect(
		await show({
			list_routine_schedules: { schedules: [] },
			list_remote_environments: { profiles: [] },
		}),
	).toEqual({ hasRoutines: false, hasOtherComputers: false });
});

it("shows both when they exist", async () => {
	expect(
		await show({
			list_routine_schedules: { schedules: [{}] },
			list_remote_environments: { profiles: [{}] },
		}),
	).toEqual({ hasRoutines: true, hasOtherComputers: true });
});

it("shows Routines if the check fails", async () => {
	expect(
		await show({
			list_routine_schedules: new Error("offline"),
			list_remote_environments: new Error("offline"),
		}),
	).toEqual({ hasRoutines: true, hasOtherComputers: true });
});
