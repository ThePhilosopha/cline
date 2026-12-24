// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	applyAmbientMotion,
	NIMBLE_AMBIENT_STORAGE_KEY,
	readStoredAmbientMotion,
	setStoredAmbientMotion,
} from "./nimble-theme";

function mockReducedMotion(reduced: boolean) {
	window.matchMedia = vi.fn().mockReturnValue({
		matches: reduced,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}) as unknown as typeof window.matchMedia;
}

describe("ambient backdrop setting", () => {
	beforeEach(() => {
		window.localStorage.clear();
		delete document.documentElement.dataset.nimbleAmbient;
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("defaults on when the OS allows motion and off when it asks for reduced motion", () => {
		mockReducedMotion(false);
		expect(readStoredAmbientMotion()).toBe(true);
		mockReducedMotion(true);
		expect(readStoredAmbientMotion()).toBe(false);
	});

	it("reads and writes the stored choice, keeping the root attribute in sync", () => {
		mockReducedMotion(true);
		expect(setStoredAmbientMotion(true)).toBe(true);
		expect(window.localStorage.getItem(NIMBLE_AMBIENT_STORAGE_KEY)).toBe("on");
		expect(document.documentElement.dataset.nimbleAmbient).toBe("on");
		expect(readStoredAmbientMotion()).toBe(true);

		expect(setStoredAmbientMotion(false)).toBe(false);
		expect(window.localStorage.getItem(NIMBLE_AMBIENT_STORAGE_KEY)).toBe("off");
		expect(applyAmbientMotion(false)).toBe(false);
		expect(readStoredAmbientMotion()).toBe(false);
	});
});
