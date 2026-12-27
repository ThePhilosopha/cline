// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AboutContent } from "./about-view";

vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke: async () => ({}), subscribe: () => () => {} },
	isTauriAvailable: () => false,
	openExternalUrl: vi.fn(),
}));

it("keeps the technical release notes closed", async () => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	vi.stubGlobal("fetch", async () => Response.json({ releases: [] }));
	const container = document.createElement("div");
	const root = createRoot(container);
	await act(async () =>
		root.render(<AboutContent onOpenConnectors={() => {}} />),
	);
	const notes = [...container.querySelectorAll("details")].find((details) =>
		details.textContent?.includes("Technical release notes"),
	);
	expect(notes?.open).toBe(false);
	expect(notes?.textContent).toContain("Full changelog");
	await act(async () => root.unmount());
	vi.unstubAllGlobals();
});
