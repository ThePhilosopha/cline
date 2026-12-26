"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { JobUndoState } from "../../sidecar/job-undo";
import { desktopClient } from "@/lib/desktop-client";
import { plainError } from "./use-projects";

export type JobUndo = {
	state: JobUndoState | null;
	pending: boolean;
	error: string | null;
	/** Undoes the last job, or brings its changes back once undone. */
	toggle: () => Promise<void>;
};

/** Whether the last job in a conversation can be undone, and doing it. */
export function useJobUndo({
	enabled,
	environmentId,
	sessionId,
	refreshKey,
}: {
	enabled: boolean;
	environmentId: string;
	sessionId: string | null;
	refreshKey: string;
}): JobUndo {
	const key = enabled && sessionId ? `${environmentId}:${sessionId}` : null;
	const [result, setResult] = useState<{
		key: string;
		state: JobUndoState | null;
		pending: boolean;
		error: string | null;
	} | null>(null);
	const latest = useRef(0);
	const current = key !== null && result?.key === key ? result : null;

	useEffect(() => {
		void refreshKey;
		const request = ++latest.current;
		if (!key || !sessionId) return;
		desktopClient
			.invoke<JobUndoState>("get_job_undo_state", { environmentId, sessionId })
			.then((state) => {
				if (request === latest.current)
					setResult({ key, state, pending: false, error: null });
			})
			.catch(() => {
				// Undo stays hidden until its state is known.
			});
		return () => {
			latest.current++;
		};
	}, [environmentId, key, refreshKey, sessionId]);

	const state = current?.state ?? null;
	const pending = current?.pending ?? false;
	const toggle = useCallback(async () => {
		if (!key || pending || !state || state.state === "unavailable") return;
		const request = ++latest.current;
		setResult({ key, state, pending: true, error: null });
		let next = state as JobUndoState;
		let error: string | null = null;
		try {
			next = await desktopClient.invoke<JobUndoState>(
				state.state === "can-undo" ? "undo_job" : "bring_back_job",
				{ environmentId, sessionId },
				{ timeoutMs: null },
			);
		} catch (cause) {
			error = plainError(
				cause,
				"Nimble could not put the files back. Try again.",
			);
		}
		if (request === latest.current)
			setResult({ key, state: next, pending: false, error });
	}, [environmentId, key, pending, sessionId, state]);

	return { state, pending, error: current?.error ?? null, toggle };
}
