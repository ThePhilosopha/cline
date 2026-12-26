import { describe, expect, it } from "vitest";
import { columnOf, doneLabel, nextTask } from "./board";

const card = (title: string, more: object = {}) => ({
	id: title,
	title,
	done: false,
	...more,
});

describe("board columns", () => {
	const waiting = new Set(["s1"]);

	it("puts a card where its job is", () => {
		expect(columnOf(card("a"), waiting)).toBe("todo");
		expect(columnOf(card("a", { done: true }), waiting)).toBe("done");
		expect(columnOf(card("a", { running: true }), waiting)).toBe("working");
		expect(
			columnOf(card("a", { running: true, sessionId: "s1" }), waiting),
		).toBe("you");
	});

	it("counts what is done and names the next card", () => {
		const tasks = [
			card("a", { done: true }),
			card("b", { running: true }),
			card("c"),
		];
		expect(doneLabel(tasks)).toBe("1 of 3 done");
		expect(doneLabel([])).toBeNull();
		expect(nextTask(tasks, waiting)?.title).toBe("c");
	});
});
