"use client";

import {
	FileText,
	FolderOpen,
	ListChecks,
	type LucideIcon,
	PenLine,
	Search,
	SpellCheck,
} from "lucide-react";

/** Each tile writes a request into the composer; the user finishes and sends it. */
export const JOBS: ReadonlyArray<{
	label: string;
	icon: LucideIcon;
	prompt: string;
}> = [
	{
		label: "Write a letter or email",
		icon: PenLine,
		prompt:
			"Write a letter or email to [who] about [what]. Keep it friendly and clear.",
	},
	{
		label: "Summarise a document",
		icon: FileText,
		prompt:
			"Summarise this document in plain English, with the key points and any actions: [attach the file or give its name]",
	},
	{
		label: "Tidy a folder",
		icon: FolderOpen,
		prompt:
			"Look through [folder name] and suggest how to tidy it. Do not move or delete anything until I agree.",
	},
	{
		label: "Research a topic",
		icon: Search,
		prompt: "Research [topic] and give me a short summary with sources.",
	},
	{
		label: "Make a plan or list",
		icon: ListChecks,
		prompt: "Make a step-by-step plan for [what needs doing] by [date].",
	},
	{
		label: "Check my writing",
		icon: SpellCheck,
		prompt:
			"Check this for spelling, grammar and clarity, and keep my tone: [paste your text]",
	},
];

export function JobTiles({ onPick }: { onPick: (prompt: string) => void }) {
	return (
		<ul className="mt-6 grid w-full grid-cols-1 gap-2.5 min-[480px]:grid-cols-2">
			{JOBS.map(({ label, icon: Icon, prompt }) => (
				<li key={label}>
					<button
						className="n-card flex w-full cursor-pointer items-center gap-3 rounded-[15px] px-4 py-3.5 text-left text-sm font-medium text-foreground transition-[translate,border-color] duration-200 hover:-translate-y-px hover:border-[var(--n-accent-line)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--n-accent)] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
						onClick={() => onPick(prompt)}
						type="button"
					>
						<Icon
							aria-hidden="true"
							className="size-4 shrink-0 text-[var(--n-accent)]"
						/>
						{label}
					</button>
				</li>
			))}
		</ul>
	);
}
