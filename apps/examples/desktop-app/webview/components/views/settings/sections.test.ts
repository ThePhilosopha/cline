import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { visibleSettingsSections } from "./sections";

const visible = (hasRoutines: boolean, hasOtherComputers: boolean) =>
	visibleSettingsSections({ hasRoutines, hasOtherComputers });

it("covers Today completely while another page is open", () => {
	const page = readFileSync(
		join(import.meta.dirname, "../../../app/page.tsx"),
		"utf8",
	);
	expect(page).toContain('view !== "chat" && "invisible"');
});

describe("settings sections", () => {
	it("hides Import, Routines, Another computer and Hooks by default", () => {
		const sections = visible(false, false);
		for (const hidden of ["Import", "Schedules", "Remote", "Account"])
			expect(sections).not.toContain(hidden);
		expect(sections).toContain("General");
		expect(sections).toContain("Providers");
	});

	it("keeps Routines while any exist", () => {
		expect(visible(true, false)).toContain("Schedules");
		expect(visible(true, false)).not.toContain("Remote");
	});

	it("keeps Another computer while one is set up", () => {
		expect(visible(false, true)).toContain("Remote");
	});

	it('no visible settings text contains "MCP", "CLI environment" or a raw tool name', () => {
		const views = join(import.meta.dirname, "..");
		const files = [
			join(views, "marketplace-view.tsx"),
			join(views, "marketplace-explorer-view.tsx"),
			...readdirSync(import.meta.dirname)
				.filter((name) => name.endsWith(".tsx") && !name.includes(".test."))
				.map((name) => join(import.meta.dirname, name)),
		];
		const found = files.flatMap((file) =>
			readFileSync(file, "utf8")
				.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")
				.split("\n")
				// Text a person reads: words around the term, or JSX text.
				.filter((line) =>
					/\bMCP [A-Za-z]|[a-z] MCP\b|"MCP"[,\s]*}|Model Context Protocol|CLI environment|>\s*(fetch_web_content|run_commands)/.test(
						line,
					),
				)
				.map((line) => `${file.split("/").pop()}: ${line.trim()}`),
		);
		expect(found).toEqual([]);
	});
});
