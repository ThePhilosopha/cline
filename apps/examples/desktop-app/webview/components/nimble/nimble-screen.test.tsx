// @vitest-environment jsdom

import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NimbleScreenProvider } from "@/contexts/nimble-screen-context";
import { NimbleScreen } from "./nimble-screen";

const mounted = vi.fn();
function Pane({ name }: { name: string }) {
	useEffect(() => void mounted(name), [name]);
	return <p>{name}</p>;
}

const container = document.createElement("div");
const root = createRoot(container);
const show = (name: string) =>
	act(async () =>
		root.render(
			<NimbleScreenProvider>
				<NimbleScreen screenKey={name}>
					<Pane key={name} name={name} />
				</NimbleScreen>
			</NimbleScreenProvider>,
		),
	);

beforeEach(() => {
	Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
	vi.useFakeTimers();
});
afterEach(async () => {
	await act(async () => root.unmount());
	vi.useRealTimers();
});

it("fades the old screen out, then builds the new one once", async () => {
	await show("today");
	await show("chat");
	expect(container.textContent).toBe("today");
	await act(async () => vi.advanceTimersByTime(200));
	expect(container.textContent).toBe("chat");
	expect(mounted.mock.calls).toEqual([["today"], ["chat"]]);
});
