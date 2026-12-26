"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NeedsYouItem } from "../../sidecar/context";
import { desktopClient } from "@/lib/desktop-client";
import { isAlreadySettled } from "@/lib/waiting-requests";

export type { NeedsYouItem };

const REFRESH_ON = [
	"ask_question_requested",
	"ask_question_answered",
	"ask_question_cancelled",
	"tool_approval_state",
	"session_deleted",
];

/** Every question and permission waiting for the person, in any conversation. */
export function useNeedsYou({
	onContinue,
}: {
	/** Sends the reply to a question whose job ended when Nimble closed. */
	onContinue: (item: NeedsYouItem, message: string) => void | Promise<void>;
}) {
	const [items, setItems] = useState<NeedsYouItem[]>([]);
	const [error, setError] = useState<string | null>(null);
	const latest = useRef(0);

	const refresh = useCallback(async () => {
		const request = ++latest.current;
		try {
			const next = await desktopClient.invoke<NeedsYouItem[]>("list_needs_you");
			if (request === latest.current) setItems(Array.isArray(next) ? next : []);
		} catch {
			// Keep the last list; the next event or reconnection asks again.
		}
	}, []);

	useEffect(() => {
		const stops = REFRESH_ON.map((event) =>
			desktopClient.subscribe(event, () => void refresh()),
		);
		stops.push(
			desktopClient.subscribeTransportState((state) => {
				if (state === "connected") void refresh();
			}),
		);
		return () => {
			latest.current++;
			for (const stop of stops) stop();
		};
	}, [refresh]);

	const settle = useCallback(
		async (send: () => unknown) => {
			setError(null);
			try {
				await send();
			} catch (cause) {
				if (!isAlreadySettled(cause)) {
					setError("Nimble could not send your answer. Try again.");
					return;
				}
			}
			await refresh();
		},
		[refresh],
	);

	const answer = useCallback(
		(item: NeedsYouItem, value: string) =>
			settle(() => {
				if (item.kind === "question")
					return desktopClient.invoke("respond_ask_question", {
						environmentId: item.environmentId,
						requestId: item.requestId,
						answer: value,
					});
				if (item.kind === "earlier-question")
					return onContinue(item, `${item.question}\nMy answer: ${value}`);
			}),
		[onContinue, settle],
	);

	const allow = useCallback(
		(item: NeedsYouItem, approved: boolean, forConversation = false) =>
			settle(() => {
				if (item.kind !== "permission") return;
				return desktopClient.invoke("respond_tool_approval", {
					environmentId: item.environmentId,
					sessionId: item.sessionId,
					requestId: item.requestId,
					approved,
					forConversation,
					reason: approved ? undefined : "The user said not now.",
				});
			}),
		[settle],
	);

	const dismiss = useCallback(
		(item: NeedsYouItem) =>
			settle(() =>
				desktopClient.invoke("dismiss_earlier_question", {
					sessionId: item.sessionId,
				}),
			),
		[settle],
	);

	return { items, error, answer, allow, dismiss };
}
