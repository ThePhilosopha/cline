"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { desktopClient } from "@/lib/desktop-client";
import type {
	LookChoice,
	OpenDocument,
} from "../../sidecar/documents/open-documents";
import type { Change } from "../../sidecar/documents/word-document";
import { plainError } from "./use-projects";

export type DocumentState =
	| "opening"
	| "ready"
	| "saving"
	| "saved"
	| "problem";

type Step = {
	command:
		| "open_document"
		| "change_document"
		| "undo_document"
		| "redo_document"
		| "set_document_look";
	args?: { changes?: Change[]; look?: LookChoice };
	done?: (document: OpenDocument | undefined) => void;
};
type View = {
	document: OpenDocument | null;
	state: DocumentState;
	problem?: string;
	/** What happened to the file outside this page. */
	notice?: string;
	marked: Set<string>;
	/** Goes up when paragraphs may have moved, so typing starts afresh. */
	version: number;
};

const CHANGED = "This file has changed since you opened it.";
const NO_MARKS = new Set<string>();
/** Pages showing each document. The last one to go closes it. */
const showing = new Map<string, number>();

const wordsOf = (block: { runs: { text: string }[] }) =>
	block.runs.map(({ text }) => text).join("");

/** One open document: what is on the page, and every change to it in order. */
export function useDocument(projectId: string, path: string, working: boolean) {
	const [view, setView] = useState<View>({
		document: null,
		state: "opening",
		marked: NO_MARKS,
		version: 0,
	});
	const latest = useRef<OpenDocument | null>(null);
	const version = useRef(0);
	const steps = useRef<Step[]>([]);
	const running = useRef<Promise<void> | null>(null);

	const accept = useCallback(
		(document: OpenDocument, step: Step, lost: string) => {
			const before = latest.current;
			latest.current = document;
			const elsewhere =
				step.command === "open_document" &&
				before !== null &&
				before.fingerprint !== document.fingerprint;
			if (elsewhere) version.current += 1;
			const known = new Set(before?.blocks.map(wordsOf));
			setView((view) => {
				const marked = elsewhere
					? new Set([
							...view.marked,
							...document.blocks
								.map(wordsOf)
								.filter((words) => words && !known.has(words)),
						])
					: view.marked;
				return {
					document,
					state: steps.current.length
						? "saving"
						: step.command === "open_document"
							? "ready"
							: "saved",
					notice: elsewhere
						? `This document has changed, so this is the new version.${lost}`
						: view.notice,
					marked,
					version: version.current,
				};
			});
		},
		[],
	);

	/** Works through the steps one at a time, and stops at the first problem. */
	const work = useCallback((): Promise<void> => {
		if (running.current) return running.current;
		let lost = "";
		const run = async () => {
			for (let step = steps.current[0]; step; step = steps.current[0]) {
				const writes = step.command !== "open_document";
				if (writes) {
					setView(({ problem: _, ...view }) => ({ ...view, state: "saving" }));
				}
				try {
					const document = await desktopClient.invoke<OpenDocument>(
						step.command,
						{
							id: projectId,
							path,
							...step.args,
							...(writes
								? { fingerprint: latest.current?.fingerprint ?? "" }
								: {}),
						},
						{ timeoutMs: null },
					);
					steps.current.shift();
					accept(document, step, lost);
					step.done?.(document);
				} catch (cause) {
					if (cause instanceof Error && cause.message === CHANGED && writes) {
						const words = steps.current
							.flatMap(({ args }) => args?.changes ?? [])
							.flatMap((change) => ("runs" in change ? [wordsOf(change)] : []))
							.filter(Boolean);
						if (words.length) {
							lost = ` This was not saved: “${words.join(" ")}”`;
						}
						for (const { done } of steps.current) done?.(undefined);
						steps.current = [{ command: "open_document" }];
						continue;
					}
					const problem = plainError(
						cause,
						writes
							? "Nimble could not save this file."
							: "Nimble could not open this document.",
					);
					setView((view) => ({ ...view, state: "problem", problem }));
					return;
				}
			}
		};
		running.current = run().finally(() => {
			running.current = null;
		});
		return running.current;
	}, [accept, path, projectId]);

	const add = useCallback(
		(command: Step["command"], args?: Step["args"]) =>
			new Promise<OpenDocument | undefined>((done) => {
				steps.current.push({ command, args, done });
				void work();
			}),
		[work],
	);

	useEffect(() => {
		const key = `${projectId}\n${path}`;
		showing.set(key, (showing.get(key) ?? 0) + 1);
		const refresh = () => {
			if (!steps.current.some(({ command }) => command === "open_document")) {
				steps.current.push({ command: "open_document" });
			}
			void work();
		};
		refresh();
		const stops = [
			desktopClient.subscribe("document_changed", (payload) => {
				const changed = payload as { id?: string; path?: string } | null;
				if (changed?.id === projectId && changed.path === path) refresh();
			}),
			desktopClient.subscribeTransportState((state) => {
				if (state === "connected" && latest.current) refresh();
			}),
		];
		return () => {
			for (const stop of stops) stop();
			// The page hands over its last words as it goes, so close after that.
			setTimeout(async () => {
				await running.current;
				const left = (showing.get(key) ?? 1) - 1;
				if (left) showing.set(key, left);
				else {
					showing.delete(key);
					await desktopClient
						.invoke("close_document", { id: projectId, path })
						.catch(() => {});
				}
			}, 0);
		};
	}, [path, projectId, work]);

	// Marks last until the next request.
	useEffect(() => {
		if (!working) return;
		setView(({ notice: _, ...view }) => ({ ...view, marked: NO_MARKS }));
	}, [working]);

	const change = useMemo(() => {
		const drawn = view.version;
		return async (changes: Change[]) => {
			if (drawn === version.current) {
				return await add("change_document", { changes });
			}
			const words = changes
				.flatMap((item) => ("runs" in item ? [wordsOf(item)] : []))
				.filter(Boolean);
			if (words.length) {
				setView((current) => ({
					...current,
					notice: `${current.notice ?? ""} This was not saved: “${words.join(" ")}”`,
				}));
			}
			return undefined;
		};
	}, [add, view.version]);

	return {
		...view,
		change,
		undo: useCallback(() => add("undo_document"), [add]),
		redo: useCallback(() => add("redo_document"), [add]),
		setLook: useCallback(
			(look: LookChoice) => add("set_document_look", { look }),
			[add],
		),
		/** Tries what failed again. */
		retry: work,
		/** Resolves to whether everything typed is in the file. */
		settle: useCallback(async () => {
			await running.current;
			return steps.current.length === 0;
		}, []),
		savePdf: useCallback(
			async (leaveOutHidden: boolean) => {
				await running.current;
				if (steps.current.length > 0) {
					throw new Error(
						"Your last changes are not saved yet. Try again, then save the PDF.",
					);
				}
				return await desktopClient.invoke<{ path: string }>(
					"save_document_pdf",
					{ id: projectId, path, leaveOutHidden },
					{ timeoutMs: null },
				);
			},
			[path, projectId],
		),
	};
}
