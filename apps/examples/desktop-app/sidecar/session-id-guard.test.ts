import { describe, expect, it } from "vitest";
import { handleCommand } from "./commands";
import { assertSafeSessionIds } from "./session-id-guard";
import type { SidecarContext } from "./types";

describe("assertSafeSessionIds", () => {
	it.each([
		{ sessionId: "../x" },
		{ sessionId: ".." },
		{ session_id: "." },
		{ sessionId: "/tmp" },
		{ sessionId: ["ok", "../x"] },
		{ request: { sessionId: "a\\b" } },
		{ request: { config: { sessionId: " .. " } } },
		{ parentSessionId: "a/b" },
	])("rejects %j", (args) => {
		expect(() => assertSafeSessionIds(args)).toThrow("invalid session id");
	});

	it("accepts real ids and leaves other fields alone", () => {
		expect(() =>
			assertSafeSessionIds({
				sessionId: "1712345678901_ab1cd__teamtask__agent.1__Xy_9-z",
				sessionIds: ["cloud:abc"],
				prompt: "read ../notes",
				request: { sessionId: undefined, config: { cwd: "/tmp" } },
			}),
		).not.toThrow();
	});

	// retry_hub touches nothing, so this only shows the router runs the check.
	it("is applied to every transport command", async () => {
		await expect(
			handleCommand({} as SidecarContext, "retry_hub", { sessionId: "../x" }),
		).rejects.toThrow("invalid session id");
	});
});
