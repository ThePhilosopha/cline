/** What "Break the goal into cards" sends. It gets no card of its own. */
export const PLAN_PROMPT =
	"Break this project's goal into the next few steps and add them to the board. Do not start on them.";

export const COLUMNS = [
	["todo", "To do"],
	["working", "Working"],
	["you", "Needs you"],
	["done", "Done"],
] as const;

export type Column = (typeof COLUMNS)[number][0];

export type BoardCard = {
	id: string;
	title: string;
	done: boolean;
	/** Stopped because the person chose Not now. */
	declined?: boolean;
	/** The conversation doing it, once started. */
	sessionId?: string;
	/** Its job is working now. */
	running?: boolean;
};

/** A column is worked out from the card and its job, never stored. */
export function columnOf(
	card: BoardCard,
	waiting: ReadonlySet<string>,
): Column {
	if (card.sessionId && waiting.has(card.sessionId)) return "you";
	if (card.running) return "working";
	return card.done ? "done" : "todo";
}

export function doneLabel(cards: readonly BoardCard[]): string | null {
	if (cards.length === 0) return null;
	return `${cards.filter((card) => card.done).length} of ${cards.length} done`;
}

export function nextTask<Card extends BoardCard>(
	cards: readonly Card[],
	waiting: ReadonlySet<string>,
): Card | undefined {
	return cards.find((card) => columnOf(card, waiting) === "todo");
}
