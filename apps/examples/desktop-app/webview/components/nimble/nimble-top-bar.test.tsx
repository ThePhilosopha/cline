// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
import { JOBS, JobTiles } from "@/components/views/chat/job-tiles";
import { WindowTitleBarProvider } from "@/components/window-title-bar";
import { NimbleThemeProvider } from "@/contexts/nimble-theme-context";
import { NimbleTopBar } from "./nimble-top-bar";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

async function render(node: React.ReactNode) {
	window.matchMedia ??= ((query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	})) as unknown as typeof window.matchMedia;
	container = document.body.appendChild(document.createElement("div"));
	root = createRoot(container);
	await act(async () => root.render(node));
}

const click = (label: string) =>
	act(async () => {
		const button = [...container.querySelectorAll("button")].find(
			(candidate) => candidate.textContent === label,
		);
		if (!button) throw new Error(`No button ${label}`);
		button.click();
	});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
});

it("leaves Settings and opens the drawer when History is pressed there", async () => {
	const onViewChange = vi.fn();
	const onOpenChange = vi.fn();
	await render(
		<NimbleThemeProvider>
			<SidebarProvider open={false} onOpenChange={onOpenChange}>
				<WindowTitleBarProvider>
					<NimbleTopBar
						onHome={() => {}}
						onViewChange={onViewChange}
						view="settings"
					/>
				</WindowTitleBarProvider>
			</SidebarProvider>
		</NimbleThemeProvider>,
	);
	await click("History");
	expect(onViewChange).toHaveBeenCalledWith("chat");
	expect(onOpenChange).toHaveBeenCalledWith(true);
});

it("hands a job tile's request to the composer without sending it", async () => {
	const onPick = vi.fn();
	await render(<JobTiles onPick={onPick} />);
	await click("Tidy a folder");
	expect(onPick).toHaveBeenCalledExactlyOnceWith(JOBS[2]?.prompt);
});
