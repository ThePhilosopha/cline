// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NimbleThemeProvider } from "@/contexts/nimble-theme-context";
import {
	APP_FONT_SIZE_STORAGE_KEY,
	applyAppZoomAction,
} from "@/lib/app-font-size";
import { SettingsView } from "./settings-view";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke },
	isTauriAvailable: vi.fn(() => false),
	openExternalUrl: vi.fn(),
}));

let container: HTMLDivElement;
let root: Root;

class ResizeObserverStub {
	disconnect() {}
	observe() {}
	unobserve() {}
}

beforeEach(() => {
	Object.assign(globalThis, {
		IS_REACT_ACT_ENVIRONMENT: true,
		ResizeObserver: ResizeObserverStub,
	});
	if (typeof window.localStorage.clear !== "function") {
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			value: window.sessionStorage,
		});
	}
	window.localStorage.clear();
	document.documentElement.style.removeProperty("font-size");
	delete document.documentElement.dataset.clineFontSize;
	invoke.mockReset();
	invoke.mockImplementation(async (command: string) => {
		if (command === "get_hub_status") {
			return { url: "ws://127.0.0.1:1234", clients: [], events: [] };
		}
		return { telemetryOptOut: false, autoUpdateEnabled: true };
	});
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

describe("SettingsView text size", () => {
	it("loads the saved size and updates it from the General settings controls", async () => {
		window.localStorage.setItem(APP_FONT_SIZE_STORAGE_KEY, "17");

		await act(async () => {
			root.render(
				<NimbleThemeProvider>
					<SettingsView
						onExportDiagnostics={vi.fn()}
						onNavigateSection={vi.fn()}
						section="General"
					/>
				</NimbleThemeProvider>,
			);
		});

		const slider = container.querySelector<HTMLElement>(
			'[role="slider"][aria-label="Text size"]',
		);
		const increaseButton = container.querySelector<HTMLButtonElement>(
			'button[aria-label="Increase text size"]',
		);
		expect(slider?.getAttribute("aria-valuenow")).toBe("17");
		expect(increaseButton).not.toBeNull();
		expect(increaseButton?.disabled).toBe(false);
		expect(container.textContent).toContain("17px");

		await act(async () => {
			increaseButton?.click();
		});

		expect(window.localStorage.getItem(APP_FONT_SIZE_STORAGE_KEY)).toBe("18");
		expect(document.documentElement.style.fontSize).toBe("18px");
		const updatedSlider = container.querySelector<HTMLElement>(
			'[role="slider"][aria-label="Text size"]',
		);
		expect(updatedSlider).toBe(slider);
		expect(updatedSlider?.getAttribute("aria-valuenow")).toBe("18");

		await act(async () => {
			updatedSlider?.focus();
			updatedSlider?.dispatchEvent(
				new KeyboardEvent("keydown", { bubbles: true, key: "ArrowRight" }),
			);
		});

		expect(window.localStorage.getItem(APP_FONT_SIZE_STORAGE_KEY)).toBe("19");
		expect(document.documentElement.style.fontSize).toBe("19px");
		expect(updatedSlider?.getAttribute("aria-valuenow")).toBe("19");

		await act(async () => {
			applyAppZoomAction("zoom-in");
		});

		expect(window.localStorage.getItem(APP_FONT_SIZE_STORAGE_KEY)).toBe("20");
		expect(container.textContent).toContain("20px");
		expect(updatedSlider?.getAttribute("aria-valuenow")).toBe("20");
		expect(increaseButton?.disabled).toBe(true);
	});
});

async function renderSection(section: "General" | "Debug") {
	await act(async () => {
		root.render(
			<NimbleThemeProvider>
				<SettingsView
					onExportDiagnostics={vi.fn()}
					onNavigateSection={vi.fn()}
					section={section}
				/>
			</NimbleThemeProvider>,
		);
	});
	await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

const TERMINAL_SWITCH = '[aria-label="Keep the terminal command up to date"]';

describe("SettingsView General and Diagnostics", () => {
	it("keeps the background service and terminal switch off General", async () => {
		await renderSection("General");
		expect(container.textContent).not.toContain("Background service");
		expect(container.querySelector(TERMINAL_SWITCH)).toBeNull();
		expect(invoke).not.toHaveBeenCalledWith("get_hub_status");
	});

	it("shows the background service and terminal switch in Diagnostics", async () => {
		await renderSection("Debug");
		expect(container.querySelector("h1")?.textContent).toBe("Diagnostics");
		expect(container.textContent).toContain("Background service");
		expect(container.querySelector(TERMINAL_SWITCH)).not.toBeNull();
	});

	it("stores the moving background choice", async () => {
		await renderSection("General");
		const toggle = container.querySelector<HTMLInputElement>(
			'[aria-label="Moving background"]',
		);
		expect(toggle?.checked).toBe(true);
		await act(async () => toggle?.click());
		expect(window.localStorage.getItem("nimble.backdrop.motion.v1")).toBe(
			"off",
		);
	});

	it("disables the moving background when less motion is asked for", async () => {
		vi.stubGlobal("matchMedia", () => ({
			matches: true,
			addEventListener() {},
			removeEventListener() {},
		}));
		window.localStorage.setItem("nimble.backdrop.motion.v1", "on");
		await renderSection("General");
		const toggle = container.querySelector<HTMLInputElement>(
			'[aria-label="Moving background"]',
		);
		expect(toggle?.disabled).toBe(true);
		expect(toggle?.checked).toBe(false);
		expect(container.textContent).toContain(
			"Off because your computer asks for less motion.",
		);
		expect(window.localStorage.getItem("nimble.backdrop.motion.v1")).toBe("on");
		vi.unstubAllGlobals();
	});
});

describe("SettingsView providers in the removed stage", () => {
	it("hides Cline providers without changing saved settings", async () => {
		const provider = {
			models: 1,
			color: "#000",
			letter: "A",
			enabled: true,
		};
		invoke.mockImplementation(async (command: string) => {
			if (command === "get_feature_flags") {
				return { flags: {}, clineProviderStage: { stage: "removed" } };
			}
			if (command === "list_provider_catalog") {
				return {
					providers: [
						{ ...provider, id: "anthropic", name: "Anthropic" },
						{ ...provider, id: "cline", name: "Cline Usage-Billing" },
						{ ...provider, id: "cline-pass", name: "ClinePass" },
						{ ...provider, id: "claude-code", name: "Claude Code" },
					],
					settingsPath: "/tmp/providers.json",
				};
			}
			return { models: [] };
		});
		await act(async () => {
			root.render(
				<NimbleThemeProvider>
					<SettingsView
						onExportDiagnostics={vi.fn()}
						onNavigateSection={vi.fn()}
						section="Providers"
					/>
				</NimbleThemeProvider>,
			);
		});
		await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
		expect(container.textContent).toContain("Anthropic");
		expect(container.textContent).not.toContain("Cline Usage-Billing");
		expect(container.textContent).not.toContain("ClinePass");
		expect(container.textContent).not.toContain("Claude Code");
		expect(
			invoke.mock.calls.some(
				([command]) => command === "save_provider_settings",
			),
		).toBe(false);
	});
});

const ALPHA = {
	id: "alpha",
	name: "Alpha",
	models: 1,
	color: "#000",
	letter: "A",
	enabled: false,
	configFields: [{ path: "apiKey", label: "API Key", type: "password" }],
};

let clock = Date.now();

async function renderServices(
	saveFails = false,
	{ providers = [ALPHA], onNavigateSection = vi.fn() } = {},
) {
	// Outlive the module's short catalogue cache from earlier tests.
	clock += 120_000;
	vi.spyOn(Date, "now").mockReturnValue(clock);
	invoke.mockImplementation(async (command: string) => {
		if (command === "list_provider_catalog") {
			return { providers, settingsPath: "/tmp/providers.json" };
		}
		if (command === "save_provider_settings" && saveFails) {
			throw new Error("disk is full");
		}
		return { models: [] };
	});
	await act(async () => {
		root.render(
			<NimbleThemeProvider>
				<SettingsView
					onExportDiagnostics={vi.fn()}
					onNavigateSection={onNavigateSection}
					section="Providers"
				/>
			</NimbleThemeProvider>,
		);
	});
	await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
}

const buttonStartingWith = (text: string) =>
	Array.from(container.querySelectorAll("button")).find((button) =>
		button.textContent?.startsWith(text),
	);

const click = async (text: string) => {
	await act(async () => buttonStartingWith(text)?.click());
	await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};

describe("SettingsView other services", () => {
	afterEach(() => vi.restoreAllMocks());

	it("opens with nothing selected and moves focus in and out of a service", async () => {
		await renderServices();
		expect(container.querySelector("h1")?.textContent).toBe("Other services");
		expect(invoke).not.toHaveBeenCalledWith(
			"list_provider_models",
			expect.anything(),
		);

		await click("Alpha");
		const heading = container.querySelector("h1");
		expect(heading?.textContent).toBe("Alpha");
		expect(document.activeElement).toBe(heading);
		expect(invoke).toHaveBeenCalledWith("list_provider_models", {
			provider: "alpha",
		});

		await click("Back to other services");
		expect(container.querySelector("h1")?.textContent).toBe("Other services");
		expect(document.activeElement).toBe(buttonStartingWith("Alpha"));
	});

	it("shows a failed save on the service page", async () => {
		const alert = vi.spyOn(window, "alert").mockImplementation(() => {});
		await renderServices(true);
		await click("Alpha");
		await click("Connect");
		const message = container.querySelector('[role="alert"]')?.textContent;
		expect(message).toContain(
			"Nimble could not save this. Check the key and try again.",
		);
		expect(message).toContain("disk is full");
		expect(alert).not.toHaveBeenCalled();
	});

	it("sends Ollama to On this computer instead of a service page", async () => {
		const onNavigateSection = vi.fn();
		await renderServices(false, {
			providers: [{ ...ALPHA, id: "ollama", name: "Ollama" }],
			onNavigateSection,
		});
		const row = buttonStartingWith("Ollama");
		expect(row?.textContent).toContain("Set up in On this computer");
		await click("Ollama");
		expect(onNavigateSection).toHaveBeenCalledWith("Local Models");
		expect(window.localStorage.getItem("cline.local-models.runtime.v1")).toBe(
			"ollama",
		);
	});
});
