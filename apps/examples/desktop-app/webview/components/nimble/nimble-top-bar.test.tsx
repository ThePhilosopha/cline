// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { SidebarProvider } from "@/components/ui/sidebar";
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

type BarProps = React.ComponentProps<typeof NimbleTopBar>;
const bar = (props: Partial<BarProps>, onOpenChange = () => {}) => (
	<NimbleThemeProvider>
		<SidebarProvider open={false} onOpenChange={onOpenChange}>
			<WindowTitleBarProvider>
				<NimbleTopBar
					current="today"
					onHome={() => {}}
					onViewChange={() => {}}
					view="chat"
					waiting={0}
					{...props}
				/>
			</WindowTitleBarProvider>
		</SidebarProvider>
	</NimbleThemeProvider>
);

it("leaves Settings and opens the drawer when History is pressed there", async () => {
	const onViewChange = vi.fn();
	const onOpenChange = vi.fn();
	await render(bar({ onViewChange, view: "settings" }, onOpenChange));
	await click("History");
	expect(onViewChange).toHaveBeenCalledWith("chat");
	expect(onOpenChange).toHaveBeenCalledWith(true);
});

it("marks the open screen and counts what needs you", async () => {
	const onHome = vi.fn();
	const onViewChange = vi.fn();
	await render(bar({ onHome, onViewChange, waiting: 2 }));
	const current = container.querySelector('[aria-current="page"]');
	expect(current?.textContent).toContain("Today");
	expect(current?.querySelector('[aria-label="2 waiting"]')).not.toBeNull();
	await click("Projects");
	expect(onViewChange).toHaveBeenCalledWith("projects");
	await act(async () => (current as HTMLButtonElement).click());
	expect(onHome).toHaveBeenCalledOnce();
});

it("gives the conversation its own row in a narrow window", async () => {
	await render(bar({}));
	const slot = container.querySelector(
		'[data-slot="window-title-bar"]',
	)?.parentElement;
	expect(slot?.className).toContain("max-md:order-last");
	expect(slot?.className).toContain("max-md:basis-full");
	expect(slot?.parentElement?.className).toContain("max-md:flex-wrap");
});
