"use client";

import { type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type {
	Block,
	Change,
	Role,
} from "../../../sidecar/documents/word-document";
import { PaperEditor, type Selected, type Shown } from "./paper-editor";

export type PaperControls = {
	/** Hands over anything typed that is not saved yet. */
	flush(): void;
	format(kind: "bold" | "italic"): void;
	setRole(role: Role): void;
	undo(): void;
	redo(): void;
};

/**
 * The document as white paper in a frame of its own, so nothing in the file
 * and nothing in Nimble's own styles can reach the other.
 */
export function PaperPage({
	html,
	blocks,
	readOnly,
	marked,
	onChange,
	onUndo,
	onRedo,
	onSelect,
	onLeave,
	name,
	controls,
}: {
	html: string;
	blocks: Block[];
	readOnly: boolean;
	/** The words of paragraphs that Nimble changed. */
	marked: Set<string>;
	onChange: (changes: Change[]) => Promise<Shown | undefined>;
	onUndo: () => Promise<Shown | undefined>;
	onRedo: () => Promise<Shown | undefined>;
	onSelect: (selected: Selected | null) => void;
	onLeave: () => void;
	name: string;
	controls: Ref<PaperControls>;
}) {
	const frame = useRef<HTMLIFrameElement>(null);
	const editor = useRef<PaperEditor | null>(null);
	const handlers = useRef({ onChange, onUndo, onRedo, onSelect, onLeave });
	handlers.current = { onChange, onUndo, onRedo, onSelect, onLeave };

	useLayoutEffect(() => {
		if (!frame.current) return;
		// These are read late, so the last save still goes to the right file.
		const change = handlers.current.onChange;
		const page = new PaperEditor(frame.current, {
			change,
			undo: () => handlers.current.onUndo(),
			redo: () => handlers.current.onRedo(),
			select: (selected) => handlers.current.onSelect(selected),
			leave: () => handlers.current.onLeave(),
		});
		editor.current = page;
		window.addEventListener("pagehide", page.flush);
		return () => {
			window.removeEventListener("pagehide", page.flush);
			// Before the frame goes, as its words go with it.
			page.close();
			editor.current = null;
		};
	}, []);

	useLayoutEffect(() => {
		editor.current?.show({ html, blocks }, !readOnly, marked);
	}, [html, blocks, readOnly, marked]);

	useImperativeHandle(
		controls,
		() => ({
			flush: () => editor.current?.flush(),
			format: (kind) => editor.current?.format(kind),
			setRole: (role) => editor.current?.setRole(role),
			undo: () => editor.current?.undo(),
			redo: () => editor.current?.redo(),
		}),
		[],
	);

	return (
		<iframe
			className="min-h-0 w-full flex-1 border-0 bg-transparent"
			ref={frame}
			title={`The page of ${name}`}
		/>
	);
}
