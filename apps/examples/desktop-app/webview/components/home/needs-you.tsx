"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { NeedsYouItem } from "@/hooks/use-needs-you";
import type { ProjectSummary } from "@/hooks/use-projects";
import { sessionKey } from "@/lib/session-identity";
import { PermissionCard } from "../views/chat/messages/permission-card";
import { type HomeThread, projectForFolder } from "./project-folders";

export type NeedsYouActions = {
	onAnswer: (item: NeedsYouItem, value: string) => Promise<void>;
	onAllow: (
		item: NeedsYouItem,
		approved: boolean,
		forConversation: boolean,
	) => Promise<void>;
	onDismiss: (item: NeedsYouItem) => Promise<void>;
	/** Opens the conversation a waiting item came from. */
	onOpen: (item: NeedsYouItem) => void;
};

const keyOf = (item: NeedsYouItem) =>
	"requestId" in item ? item.requestId : `earlier:${item.sessionId}`;

function QuestionCard({
	item,
	source,
	pending,
	onAnswer,
	onDismiss,
}: {
	item: Exclude<NeedsYouItem, { kind: "permission" }>;
	source: ReactNode;
	pending: boolean;
	onAnswer: (value: string) => void;
	onDismiss: () => void;
}) {
	const [own, setOwn] = useState("");
	const titleId = useId();
	return (
		<article aria-labelledby={titleId} className="n-card p-4">
			<div className="flex flex-wrap items-baseline justify-between gap-x-3">
				{source}
				{item.kind === "earlier-question" ? (
					<span className="text-[12.5px] text-muted-foreground">
						Asked before Nimble closed
					</span>
				) : null}
			</div>
			<h3
				className="cline-chat-selectable mb-3 mt-1 max-w-[58ch] whitespace-pre-wrap break-words text-base font-medium leading-snug text-foreground"
				id={titleId}
			>
				{item.question}
			</h3>
			<div className="flex flex-wrap gap-2">
				{[...new Set(item.options)].map((option) => (
					<Button
						className="h-auto min-h-8 whitespace-normal text-left"
						disabled={pending}
						key={option}
						onClick={() => onAnswer(option)}
						size="sm"
						type="button"
						variant="outline"
					>
						{option}
					</Button>
				))}
			</div>
			<form
				className="mt-2.5 flex gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (own.trim() && !pending) onAnswer(own.trim());
				}}
			>
				<input
					aria-label="Another answer"
					className="n-field min-w-0 flex-1"
					disabled={pending}
					onChange={(event) => setOwn(event.target.value)}
					placeholder="Or type another answer"
					value={own}
				/>
				<Button
					disabled={pending || !own.trim()}
					size="sm"
					type="submit"
					variant="outline"
				>
					Answer
				</Button>
				{item.kind === "earlier-question" ? (
					<Button
						disabled={pending}
						onClick={onDismiss}
						size="sm"
						type="button"
						variant="ghost"
					>
						No longer needed
					</Button>
				) : null}
			</form>
		</article>
	);
}

export function NeedsYou({
	items,
	threads,
	projects,
	error,
	emptyText,
	onAnswer,
	onAllow,
	onDismiss,
	onOpen,
}: NeedsYouActions & {
	items: readonly NeedsYouItem[];
	threads: readonly HomeThread[];
	/** Omit on a project's own page. */
	projects?: readonly ProjectSummary[];
	error: string | null;
	emptyText?: string;
}) {
	const [pending, setPending] = useState<string | null>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	const list = useRef<HTMLUListElement>(null);
	const answered = useRef<{ key: string; index: number } | null>(null);

	// The answered card goes away and would take the keyboard focus with it.
	useEffect(() => {
		const last = answered.current;
		if (!last || items.some((item) => keyOf(item) === last.key)) return;
		answered.current = null;
		const cards = [...(list.current?.children ?? [])] as HTMLElement[];
		(cards[last.index] ?? cards.at(-1) ?? heading.current)?.focus();
	}, [items]);

	const settle = (item: NeedsYouItem, send: () => Promise<void>) => {
		answered.current = {
			key: keyOf(item),
			index: items.findIndex((other) => keyOf(other) === keyOf(item)),
		};
		setPending(keyOf(item));
		void send().finally(() => setPending(null));
	};

	return (
		<section>
			<h2 className="n-section-title" ref={heading} tabIndex={-1}>
				Needs you
			</h2>
			{error ? (
				<p className="mb-3 text-sm text-destructive" role="alert">
					{error}
				</p>
			) : null}
			{items.length > 0 ? (
				<ul className="grid gap-3" ref={list}>
					{items.map((item) => {
						const thread = threads.find(({ id }) => id === sessionKey(item));
						const project = projectForFolder(
							projects ?? [],
							thread?.workspacePath,
						);
						const key = keyOf(item);
						const source = (
							<button
								className="cursor-pointer truncate rounded-sm text-[13px] font-medium text-muted-foreground underline decoration-[var(--n-line-strong)] underline-offset-[3px] hover:text-foreground"
								onClick={() => onOpen(item)}
								title="Open the conversation"
								type="button"
							>
								{project?.name ?? thread?.title ?? "Open the conversation"}
							</button>
						);
						return (
							<li className="rounded-[15px]" key={key} tabIndex={-1}>
								{item.kind === "permission" ? (
									<PermissionCard
										input={item.input}
										meta={source}
										onAllow={(forConversation) =>
											settle(item, () => onAllow(item, true, forConversation))
										}
										onDecline={() =>
											settle(item, () => onAllow(item, false, false))
										}
										pending={pending === key}
										toolName={item.toolName}
									/>
								) : (
									<QuestionCard
										item={item}
										onAnswer={(value) =>
											settle(item, () => onAnswer(item, value))
										}
										onDismiss={() => settle(item, () => onDismiss(item))}
										pending={pending === key}
										source={source}
									/>
								)}
							</li>
						);
					})}
				</ul>
			) : emptyText ? (
				<p className="n-card px-4 py-5 text-sm text-muted-foreground">
					{emptyText}
				</p>
			) : null}
		</section>
	);
}
