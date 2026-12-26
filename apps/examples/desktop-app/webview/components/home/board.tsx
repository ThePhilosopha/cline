"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ProjectSummary } from "@/hooks/use-projects";
import { plainError } from "@/hooks/use-projects";
import { toast } from "@/hooks/use-toast";
import {
	type BoardCard,
	COLUMNS,
	type Column,
	columnOf,
	nextTask,
	PLAN_PROMPT,
} from "@/lib/board";

export type BoardActions = {
	onAdd: (projectId: string, title: string) => Promise<unknown>;
	onMove: (
		projectId: string,
		taskId: string,
		done: boolean,
	) => Promise<unknown>;
	onRemove: (projectId: string, taskId: string) => Promise<unknown>;
	onStart: (project: ProjectSummary, title: string) => void;
	onOpen: (sessionId: string) => void;
};

const attempt = (action: Promise<unknown>) =>
	void action.catch((cause) =>
		toast({
			title: "The board did not change",
			description: plainError(cause, "Try again."),
			variant: "destructive",
		}),
	);

type Row = { card: BoardCard; project: ProjectSummary };

function Card({
	card,
	project,
	column,
	named,
	onMove,
	onRemove,
	onStart,
	onOpen,
}: Row & { column: Column; named: boolean } & Omit<BoardActions, "onAdd">) {
	const { sessionId } = card;
	const still = column === "todo" || column === "done";
	return (
		<li className="n-task" data-card={card.id}>
			{sessionId ? (
				<button
					className="n-task-title cursor-pointer hover:underline"
					onClick={() => onOpen(sessionId)}
					type="button"
				>
					{card.title}
				</button>
			) : (
				<span className="n-task-title">{card.title}</span>
			)}
			{named ? (
				<span className="block truncate text-[12.5px] text-muted-foreground">
					{project.name}
				</span>
			) : null}
			{card.declined && column === "todo" ? (
				<span className="block text-[12.5px] text-muted-foreground">
					You chose Not now
				</span>
			) : null}
			{still ? (
				<span className="mt-2 flex flex-wrap items-center gap-1">
					{column === "todo" ? (
						<Button
							aria-label={`Start: ${card.title}`}
							className="h-7 px-2.5"
							disabled={!project.folderFound}
							onClick={() => onStart(project, card.title)}
							size="sm"
							type="button"
						>
							Start
						</Button>
					) : null}
					<Button
						aria-label={`${column === "todo" ? "Mark done" : "Move to To do"}: ${card.title}`}
						className="h-7 px-2"
						onClick={() => onMove(project.id, card.id, column === "todo")}
						size="sm"
						type="button"
						variant="outline"
					>
						{column === "todo" ? "Mark done" : "To do"}
					</Button>
					<Button
						aria-label={`Remove: ${card.title}`}
						className="ml-auto size-7 text-muted-foreground"
						onClick={() => onRemove(project.id, card.id)}
						size="icon"
						title="Remove from the board"
						type="button"
						variant="ghost"
					>
						<X aria-hidden="true" className="size-3.5" />
					</Button>
				</span>
			) : null}
		</li>
	);
}

function AddCard({
	projects,
	onAdd,
}: {
	projects: readonly ProjectSummary[];
	onAdd: BoardActions["onAdd"];
}) {
	const [title, setTitle] = useState("");
	const [picked, setPicked] = useState("");
	const projectId =
		projects.find(({ id }) => id === picked)?.id ?? projects[0].id;
	return (
		<form
			className="mb-2 flex flex-col gap-2"
			onSubmit={(event) => {
				event.preventDefault();
				const text = title.trim();
				if (!text) return;
				setTitle("");
				attempt(
					onAdd(projectId, text).catch((cause) => {
						setTitle(text);
						throw cause;
					}),
				);
			}}
		>
			<input
				aria-label="Add a card"
				className="n-field w-full min-w-0"
				maxLength={200}
				onChange={(event) => setTitle(event.target.value)}
				placeholder="Add a card"
				value={title}
			/>
			{title.trim() ? (
				<span className="flex gap-2">
					{projects.length > 1 ? (
						<select
							aria-label="Project"
							className="n-field min-w-0 flex-1"
							onChange={(event) => setPicked(event.target.value)}
							value={projectId}
						>
							{projects.map((project) => (
								<option key={project.id} value={project.id}>
									{project.name}
								</option>
							))}
						</select>
					) : null}
					<Button size="sm" type="submit" variant="outline">
						Add
					</Button>
				</span>
			) : null}
		</form>
	);
}

/** Cards of one project, or of every project, in four columns. */
export function Board({
	projects,
	waiting,
	onAdd,
	onMove,
	onRemove,
	onStart,
	onOpen,
}: BoardActions & {
	projects: readonly ProjectSummary[];
	/** Conversations with a question or permission waiting. */
	waiting: ReadonlySet<string>;
}) {
	const board = useRef<HTMLDivElement>(null);
	/** A card that just changed column, to keep the keyboard on it. */
	const moved = useRef<string | null>(null);
	useEffect(() => {
		if (!moved.current || !projects) return;
		const next = board.current?.querySelector<HTMLElement>(
			`[data-card="${moved.current}"] button`,
		);
		if (next) {
			next.focus();
			moved.current = null;
		}
	}, [projects]);

	if (projects.length === 0) {
		return (
			<p className="n-card mt-7 px-5 py-6 text-sm text-muted-foreground">
				Cards belong to a project. Create a project to start a board.
			</p>
		);
	}

	const rows = projects.flatMap((project) =>
		project.tasks.map((card) => ({ card, project })),
	);
	return (
		<div className="n-board" ref={board}>
			{COLUMNS.map(([column, label]) => {
				const own = rows.filter(
					({ card }) => columnOf(card, waiting) === column,
				);
				// Newest first where the list only grows.
				if (column === "done") own.reverse();
				return (
					<section
						aria-label={label}
						className="n-card n-lane"
						data-needs={column === "you" && own.length > 0 ? "" : undefined}
						key={column}
					>
						<h2 className="n-lane-title">
							{label}
							<span className="text-muted-foreground">{own.length}</span>
						</h2>
						{column === "todo" ? (
							<AddCard onAdd={onAdd} projects={projects} />
						) : null}
						{own.length === 0 ? (
							<p className="px-1 pb-1 text-[12.5px] text-muted-foreground">
								Nothing here
							</p>
						) : (
							<ul>
								{own.map(({ card, project }) => (
									<Card
										card={card}
										column={column}
										key={card.id}
										named={projects.length > 1}
										onMove={(projectId, taskId, done) => {
											moved.current = taskId;
											const change = onMove(projectId, taskId, done);
											attempt(change);
											return change;
										}}
										onOpen={onOpen}
										onRemove={(projectId, taskId) => {
											const change = onRemove(projectId, taskId);
											attempt(change);
											return change;
										}}
										onStart={onStart}
										project={project}
									/>
								))}
							</ul>
						)}
					</section>
				);
			})}
		</div>
	);
}

/** The next card of each project, for Today. */
export function NextTasks({
	projects,
	waiting,
	onOpen,
}: {
	projects: readonly ProjectSummary[];
	waiting: ReadonlySet<string>;
	onOpen: (projectId: string) => void;
}) {
	const rows = projects
		.flatMap((project) => {
			const card = nextTask(project.tasks, waiting);
			return card ? [{ card, project }] : [];
		})
		.slice(0, 3);
	if (rows.length === 0) return null;
	return (
		<section className="mt-7">
			<h2 className="n-section-title">Next</h2>
			<ul aria-label="Next" className="n-card n-list">
				{rows.map(({ card, project }) => (
					<li key={project.id}>
						<button
							className="n-list-row"
							onClick={() => onOpen(project.id)}
							type="button"
						>
							<span className="block truncate text-sm font-semibold text-foreground">
								Next: {card.title}
							</span>
							<span className="block truncate text-[12.5px] text-muted-foreground">
								{project.name}
							</span>
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}

/** Asks the assistant to turn the project's goal into cards. */
export function PlanButton({
	project,
	onStart,
}: {
	project: ProjectSummary;
	onStart: BoardActions["onStart"];
}) {
	return (
		<Button
			className="mt-4"
			disabled={!project.folderFound || !project.goal}
			onClick={() => onStart(project, PLAN_PROMPT)}
			size="sm"
			title={project.goal ? undefined : "Give the project a goal first"}
			type="button"
			variant="outline"
		>
			Break the goal into cards
		</Button>
	);
}
