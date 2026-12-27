// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalModelsContent } from "./local-models-view";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke, subscribe: () => () => {} },
	openExternalUrl: vi.fn(),
}));

let container: HTMLDivElement;
let root: Root;

const model = (name: string, sizeBytes: number) => ({
	name,
	sizeBytes,
	parameterSize: "",
	quantization: "",
	capabilities: [],
	contextLength: 0,
	deletable: true,
});

beforeEach(() => {
	Object.assign(globalThis, {
		IS_REACT_ACT_ENVIRONMENT: true,
		ResizeObserver: class {
			disconnect() {}
			observe() {}
			unobserve() {}
		},
	});
	invoke.mockReset().mockResolvedValue({
		runtime: "ollama",
		reachable: true,
		baseUrl: "",
		runtimes: {
			ollama: { reachable: true, installed: true },
			lmstudio: { reachable: false, installed: false },
		},
		hardware: {
			platform: "darwin",
			cpuModel: "Test",
			totalMemoryGb: 16,
			unifiedMemory: true,
			gpus: [],
		},
		installed: [
			model("big:120b-cloud", 0),
			model("other:cloud", 0),
			model("here:8b", 4_400_000_000),
		],
		running: [],
		activePulls: [],
	});
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

describe("LocalModelsContent", () => {
	it("says online Ollama models run online instead of giving a size", async () => {
		await act(async () => root.render(<LocalModelsContent />));
		const rowFor = (name: string) =>
			container.querySelector(`[aria-label="Use ${name}"]`)?.parentElement
				?.textContent;
		for (const name of ["big:120b-cloud", "other:cloud"]) {
			expect(rowFor(name)).toContain("Runs online through Ollama");
			expect(rowFor(name)).not.toContain("on disk");
		}
		expect(rowFor("here:8b")).toContain("on disk");
		expect(rowFor("here:8b")).not.toContain("Runs online");
	});

	it("keeps Unload for a running model that is not in the downloaded list", async () => {
		const status = await invoke();
		invoke.mockReset().mockResolvedValue({
			...status,
			installed: [],
			running: [{ name: "ghost:7b", sizeBytes: 1, contextLength: 0 }],
		});
		await act(async () => root.render(<LocalModelsContent />));
		const unload = [...container.querySelectorAll("button")].find(
			(button) => button.textContent?.trim() === "Unload",
		);
		expect(unload?.closest("section")?.textContent).toContain("ghost:7b");
		expect(
			container.querySelector('[aria-label="Download ghost:7b"]'),
		).toBeNull();
		await act(async () => unload?.click());
		expect(invoke).toHaveBeenCalledWith("unload_local_model", {
			runtime: "ollama",
			model: "ghost:7b",
		});
	});
});
