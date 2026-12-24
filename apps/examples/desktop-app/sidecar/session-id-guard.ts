const SESSION_ID_KEY = /session_?ids?$/i;
const PATH_LIKE = /[/\\]|^\s*\.{1,2}\s*$/;

/**
 * Session IDs become folder names, so one that walks the file system could
 * make a command read or delete outside the session store. Checks every
 * `sessionId`-like value in a request, however deeply it is nested.
 */
export function assertSafeSessionIds(value: unknown, key = ""): void {
	if (typeof value === "string") {
		if (SESSION_ID_KEY.test(key) && PATH_LIKE.test(value)) {
			throw new Error("invalid session id");
		}
		return;
	}
	if (!value || typeof value !== "object") return;
	for (const [childKey, child] of Object.entries(value)) {
		// List items keep the list's own key.
		assertSafeSessionIds(child, Array.isArray(value) ? key : childKey);
	}
}
