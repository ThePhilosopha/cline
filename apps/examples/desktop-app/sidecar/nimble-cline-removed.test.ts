import { describe, expect, it } from "vitest";
import {
	buildFeatureFlagsSnapshot,
	getDesktopFeatureFlagsService,
} from "./feature-flags";

describe("Nimble without Cline's services", () => {
	it("always reports Cline as removed", () => {
		expect(
			buildFeatureFlagsSnapshot(getDesktopFeatureFlagsService())
				.clineProviderStage,
		).toEqual({ stage: "removed" });
	});
});
