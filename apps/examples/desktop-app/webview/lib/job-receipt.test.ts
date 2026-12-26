import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./chat-schema";
import { buildJobReceipt, formatJobCost, receiptLine } from "./job-receipt";

let id = 0;
const message = (
	role: ChatMessage["role"],
	content: string,
	meta?: ChatMessage["meta"],
): ChatMessage => ({
	id: `m${++id}`,
	sessionId: "s",
	role,
	content,
	createdAt: id,
	meta,
});
const user = () => message("user", "do it");
const read = (paths: string[], extra = {}) =>
	message(
		"tool",
		JSON.stringify({
			toolName: "read_files",
			input: { files: paths.map((path) => ({ path })) },
			result: "ok",
			...extra,
		}),
	);

describe("buildJobReceipt", () => {
	it("counts a file read twice once", () => {
		expect(
			buildJobReceipt([user(), read(["a", "b"]), read(["a"])], undefined).read,
		).toBe(2);
	});

	it("does not count a file it failed to read", () => {
		expect(
			buildJobReceipt([user(), read(["a"], { isError: true })], undefined).read,
		).toBe(0);
	});

	it("counts only the last job", () => {
		expect(
			buildJobReceipt(
				[
					user(),
					read(["a", "b"]),
					message("assistant", "x", { totalCost: 1 }),
					user(),
					read(["c"]),
					message("assistant", "y", { totalCost: 0.02 }),
					message("assistant", "z", { totalCost: 0.03 }),
				],
				undefined,
			),
		).toEqual({ read: 1, made: 0, changed: 0, deleted: 0, costUsd: 0.05 });
	});

	it("leaves out unknown cost", () => {
		for (const meta of [undefined, { totalCost: 0 }])
			expect(
				buildJobReceipt([user(), message("assistant", "x", meta)], undefined),
			).not.toHaveProperty("costUsd");
	});

	it("takes changes from the comparison, including those not listed", () => {
		const file = (status: "A" | "M" | "D") => ({
			path: status,
			status,
			additions: 1,
			deletions: 0,
		});
		expect(
			buildJobReceipt([user()], {
				files: [file("A"), file("A"), file("M"), file("D")],
				omitted: 3,
			}),
		).toEqual({ read: 0, made: 2, changed: 4, deleted: 1 });
	});
});

it("writes the receipt as one line without zeros", () => {
	expect(
		receiptLine({ read: 3, made: 1, changed: 0, deleted: 2, costUsd: 0.004 }),
	).toBe("Read 3 files, made 1, deleted 2");
	expect(receiptLine({ read: 0, made: 0, changed: 1, deleted: 0 })).toBe(
		"Changed 1 file",
	);
	expect(receiptLine({ read: 0, made: 0, changed: 0, deleted: 0 })).toBe("");
	expect(formatJobCost(0.004)).toBe("less than $0.01");
	expect(formatJobCost(0.129)).toBe("$0.13");
});
