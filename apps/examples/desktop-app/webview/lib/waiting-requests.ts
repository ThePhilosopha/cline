/** True when a question or permission was already dealt with somewhere else. */
export function isAlreadySettled(error: unknown): boolean {
	const text = error instanceof Error ? error.message : String(error);
	return (
		text.includes("unknown ask question request") ||
		text.includes("tool approval does not belong to this connection")
	);
}
