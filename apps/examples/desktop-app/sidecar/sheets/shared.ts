/** Shared with the page, so nothing here may need the computer. */

export interface SheetView {
	sheets: {
		name: string;
		columns: number;
		/** Rows left out to keep the page quick. */
		hidden: number;
		rows: {
			row: number;
			cells: ({ shown: string; formula?: string; error?: true } | null)[];
		}[];
	}[];
	truncated: boolean;
}

/** 0 is A, 26 is AA. */
export function columnLetter(index: number): string {
	return index < 26
		? String.fromCharCode(65 + index)
		: columnLetter(Math.floor(index / 26) - 1) + columnLetter(index % 26);
}
