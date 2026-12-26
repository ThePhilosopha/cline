/** What the screens and the sidecar both need, so it imports nothing. */

export type DesignId =
	| "letter"
	| "report"
	| "listing"
	| "briefing"
	| "agreement"
	| "studio";

export const DESIGNS: Record<
	DesignId,
	{ name: string; hint: string; accents: { name: string; hex: string }[] }
> = {
	letter: {
		name: "Letter",
		hint: "Letters and notices",
		accents: [
			{ name: "Navy", hex: "1F3A5F" },
			{ name: "Burgundy", hex: "7A1F3D" },
			{ name: "Forest", hex: "1F5C3F" },
			{ name: "Graphite", hex: "3A3A3A" },
		],
	},
	report: {
		name: "Report",
		hint: "Reports and proposals",
		accents: [
			{ name: "Blue", hex: "1D4ED8" },
			{ name: "Teal", hex: "0F766E" },
			{ name: "Plum", hex: "86198F" },
			{ name: "Slate", hex: "334155" },
		],
	},
	listing: {
		name: "Listing",
		hint: "Property and products",
		accents: [
			{ name: "Terracotta", hex: "A8421F" },
			{ name: "Sea", hex: "0B6477" },
			{ name: "Olive", hex: "55651B" },
			{ name: "Ink", hex: "1F2937" },
		],
	},
	briefing: {
		name: "Briefing",
		hint: "Market notes and summaries",
		accents: [
			{ name: "Steel", hex: "2B5876" },
			{ name: "Green", hex: "166534" },
			{ name: "Maroon", hex: "8B1E2D" },
			{ name: "Charcoal", hex: "374151" },
		],
	},
	agreement: {
		name: "Agreement",
		hint: "Contracts and terms",
		accents: [
			{ name: "Black", hex: "111111" },
			{ name: "Navy", hex: "1B2A49" },
			{ name: "Bottle green", hex: "14452F" },
			{ name: "Oxblood", hex: "5E1624" },
		],
	},
	studio: {
		name: "Studio",
		hint: "Creative work",
		accents: [
			{ name: "Magenta", hex: "BE185D" },
			{ name: "Cobalt", hex: "1E40AF" },
			{ name: "Vermilion", hex: "C2410C" },
			{ name: "Black", hex: "111111" },
		],
	},
};

export type ReadOnly = "open-elsewhere" | "job-running" | "file-locked";
export const READ_ONLY: Record<ReadOnly, string> = {
	"job-running":
		"Nimble is working in this project. You can edit again when it has finished.",
	"open-elsewhere":
		"This file is open in another app. Close it there to edit it here.",
	"file-locked": "This file is locked, so it cannot be changed.",
};

export function joinNames(names: string[], word = "and"): string {
	return names.length < 2
		? (names[0] ?? "")
		: `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`;
}

/** Files that become editable once copied as Word. */
export const OLDER_DOCUMENT = /\.(?:doc|rtf|odt|txt|md)$/i;

/** Files with a table view beside the conversation. */
export const SPREADSHEET = /\.(?:xlsx|xlsm|csv)$/i;

/** Whether Nimble has a page for this document; Polish works with these. */
export function opensInNimble(path: string): boolean {
	return /\.(?:docx|pdf)$/i.test(path) || OLDER_DOCUMENT.test(path);
}

/** Whether a file opens beside the conversation rather than in its own app. */
export function opensInPanel(path: string): boolean {
	return opensInNimble(path) || SPREADSHEET.test(path);
}
