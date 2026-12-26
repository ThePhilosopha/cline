"use client";

import {
	ChartColumn,
	ListChecks,
	type LucideIcon,
	PenLine,
	Search,
	Sparkles,
} from "lucide-react";

/** A job only changes the wording on offer; the person writes and sends. */
export const JOBS: ReadonlyArray<{
	label: string;
	hint: string;
	icon: LucideIcon;
	placeholder: string;
	examples: readonly string[];
}> = [
	{
		label: "Research",
		hint: "Find answers, with sources",
		icon: Search,
		placeholder: "What do you want to find out?",
		examples: [
			"Compare three suppliers",
			"What changed in this market this week?",
			"Find the rules that apply to…",
		],
	},
	{
		label: "Plan",
		hint: "Turn a goal into steps",
		icon: ListChecks,
		placeholder: "What are you trying to get done?",
		examples: [
			"Prepare for a client review",
			"Break this goal into steps",
			"Plan my week",
		],
	},
	{
		label: "Create",
		hint: "Write or make something",
		icon: PenLine,
		placeholder: "What should Nimble make?",
		examples: [
			"Draft a client letter",
			"Write a property listing",
			"Sketch an eight-bar melody",
		],
	},
	{
		label: "Analyse",
		hint: "Make sense of numbers",
		icon: ChartColumn,
		placeholder: "Add a spreadsheet, then ask your question",
		examples: [
			"What stands out in these figures?",
			"Compare this quarter with last",
			"Find mistakes in this sheet",
		],
	},
	{
		label: "Polish",
		hint: "Add a file and Nimble will offer three designs",
		icon: Sparkles,
		placeholder: "Add a file, then say how it should look",
		examples: [
			"Make this ready for a client",
			"Match our usual letter style",
			"Tidy the layout only",
		],
	},
];

export const POLISH = JOBS.findIndex(({ label }) => label === "Polish");
export const ANALYSE = JOBS.findIndex(({ label }) => label === "Analyse");

const LOOK_ITS_BEST = "Make it look its best";
const FILE_EXAMPLES = ["Summarise it", LOOK_ITS_BEST, "Check it for mistakes"];

/**
 * The job after an example is picked. A request for looks is a Polish job,
 * which keeps the file in a project so that designs can be offered.
 */
export function jobForExample(request: string, job: number | null) {
	if (request === LOOK_ITS_BEST) return POLISH;
	return FILE_EXAMPLES.includes(request) ? null : job;
}

/** The part of the start panel above the request box. */
export function StartPanelTop({
	showJobs,
	job,
	hasFiles,
	onSelectJob,
	onExample,
}: {
	showJobs: boolean;
	job: number | null;
	hasFiles: boolean;
	onSelectJob: (job: number | null) => void;
	onExample: (request: string) => void;
}) {
	const examples = hasFiles
		? FILE_EXAMPLES
		: showJobs && job !== null
			? (JOBS[job]?.examples ?? [])
			: [];
	return (
		<>
			{showJobs ? (
				<fieldset className="n-jobs" aria-label="Kind of work">
					{JOBS.map(({ label, hint, icon: Icon }, index) => (
						<button
							aria-pressed={job === index}
							className="n-job"
							key={label}
							onClick={() => onSelectJob(job === index ? null : index)}
							type="button"
						>
							<Icon
								aria-hidden="true"
								className="mb-2 size-[18px] text-[var(--n-accent)]"
							/>
							<span className="block text-[15px] font-semibold text-foreground">
								{label}
							</span>
							<span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">
								{hint}
							</span>
						</button>
					))}
				</fieldset>
			) : null}
			{examples.length > 0 ? (
				<ul
					aria-label="Example requests"
					className="flex flex-wrap gap-1.5 px-4 pt-3"
				>
					{examples.map((example) => (
						<li key={example}>
							<button
								className="cursor-pointer rounded-full border border-[var(--n-line-strong)] px-3 py-1 text-[12.5px] text-foreground hover:bg-surface-hover"
								onClick={() => onExample(example)}
								type="button"
							>
								{example}
							</button>
						</li>
					))}
				</ul>
			) : null}
		</>
	);
}
