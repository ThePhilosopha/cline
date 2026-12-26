import { useEffect, useRef, useState } from "react";

/** Drags report "over" continuously, so silence means the file has left. */
const DRAG_IDLE_MS = 250;

/**
 * Accepts files dropped anywhere in the window and reports whether a file is
 * being dragged over it.
 *
 * The listeners sit on `window` on purpose: the desktop shell marks every file
 * drag as "not allowed" from a listener on the document element, and only a
 * listener that runs after it can allow the drop again.
 */
export function useFileDrop(
	onDrop: (files: File[], skippedFolders: boolean) => void,
): boolean {
	const [dragging, setDragging] = useState(false);
	const onDropRef = useRef(onDrop);
	useEffect(() => {
		onDropRef.current = onDrop;
	}, [onDrop]);

	useEffect(() => {
		let idle: ReturnType<typeof setTimeout> | undefined;
		const carriesFiles = (event: DragEvent) =>
			event.dataTransfer?.types.includes("Files") ?? false;
		const handleDragOver = (event: DragEvent) => {
			if (!event.dataTransfer || !carriesFiles(event)) return;
			event.preventDefault();
			event.dataTransfer.dropEffect = "copy";
			setDragging(true);
			clearTimeout(idle);
			idle = setTimeout(() => setDragging(false), DRAG_IDLE_MS);
		};
		const handleDrop = (event: DragEvent) => {
			if (!event.dataTransfer || !carriesFiles(event)) return;
			// Without this the window opens the file in place of the app.
			event.preventDefault();
			clearTimeout(idle);
			setDragging(false);
			const items = Array.from(event.dataTransfer.items).filter(
				(item) => item.kind === "file",
			);
			const files = items.flatMap((item) => {
				if (item.webkitGetAsEntry()?.isDirectory) return [];
				return item.getAsFile() ?? [];
			});
			onDropRef.current(files, files.length < items.length);
		};
		window.addEventListener("dragenter", handleDragOver);
		window.addEventListener("dragover", handleDragOver);
		window.addEventListener("drop", handleDrop);
		return () => {
			clearTimeout(idle);
			window.removeEventListener("dragenter", handleDragOver);
			window.removeEventListener("dragover", handleDragOver);
			window.removeEventListener("drop", handleDrop);
		};
	}, []);

	return dragging;
}
