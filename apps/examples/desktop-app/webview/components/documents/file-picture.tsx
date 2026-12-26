"use client";

import { FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { desktopClient } from "@/lib/desktop-client";

const AT_ONCE = 2;
let loading = 0;
const queue: (() => void)[] = [];

/** Each picture starts a program of its own, so only two are made at a time. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
	if (loading >= AT_ONCE) {
		await new Promise<void>((ready) => queue.push(ready));
	}
	loading += 1;
	try {
		return await work();
	} finally {
		loading -= 1;
		queue.shift()?.();
	}
}

/** The first page of a file, once its card is on screen; until then a symbol. */
export function FilePicture({
	projectId,
	path,
	modifiedAt,
}: {
	projectId: string;
	path: string;
	/** A changed file gets a new picture. */
	modifiedAt: string;
}) {
	const card = useRef<HTMLSpanElement>(null);
	const [picture, setPicture] = useState<string | null>(null);
	useEffect(() => {
		void modifiedAt;
		if (!card.current || typeof IntersectionObserver === "undefined") return;
		let current = true;
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
			observer.disconnect();
			void inTurn(async () =>
				current
					? await desktopClient.invoke<string | null>(
							"document_picture",
							{ id: projectId, path },
							{ timeoutMs: null },
						)
					: null,
			)
				.then((next) => {
					if (current) setPicture(next);
				})
				.catch(() => {
					// The symbol stays.
				});
		});
		observer.observe(card.current);
		return () => {
			current = false;
			observer.disconnect();
		};
	}, [modifiedAt, path, projectId]);
	return (
		<span
			className="grid h-14 w-11 shrink-0 place-items-center overflow-hidden rounded-[4px] border border-[var(--n-line)]"
			ref={card}
		>
			{picture ? (
				// biome-ignore lint/performance/noImgElement: the picture is already in memory.
				<img
					alt=""
					className="size-full bg-white object-cover object-top"
					src={picture}
				/>
			) : (
				<FileText aria-hidden="true" className="size-4 text-muted-foreground" />
			)}
		</span>
	);
}
