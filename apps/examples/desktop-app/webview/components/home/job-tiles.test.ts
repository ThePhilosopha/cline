import { expect, it } from "vitest";
import { jobForExample, POLISH } from "@/components/views/chat/job-tiles";

it("asking for looks is a Polish job; other file requests are not", () => {
	expect(jobForExample("Make it look its best", null)).toBe(POLISH);
	expect(jobForExample("Summarise it", POLISH)).toBeNull();
	expect(jobForExample("Plan my week", 1)).toBe(1);
});
