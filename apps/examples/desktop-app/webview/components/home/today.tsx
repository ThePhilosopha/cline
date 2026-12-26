"use client";

import type { ReactNode } from "react";
import { NimbleOrb } from "@/components/nimble/nimble-orb";
import { Button } from "@/components/ui/button";

const NUMBERS = "Two Three Four Five Six Seven Eight Nine".split(" ");

export function waitingStatement(count: number): string {
	if (count === 0) return "Nothing is waiting on you.";
	if (count === 1) return "One thing needs you.";
	return `${NUMBERS[count - 2] ?? count} things need you.`;
}

function greeting(hour = new Date().getHours()): string {
	if (hour < 12) return "Good morning";
	return hour < 18 ? "Good afternoon" : "Good evening";
}

export function TodayHeading({
	firstDay,
	waiting,
}: {
	firstDay: boolean;
	waiting: number;
}) {
	return (
		<div className="flex items-center gap-5">
			{firstDay ? <NimbleOrb size="sm" state="resting" /> : null}
			<h1 className="n-page-title">
				{greeting()}.{" "}
				{firstDay && waiting === 0
					? "What needs doing?"
					: waitingStatement(waiting)}
			</h1>
		</div>
	);
}

/** Everything on Today below the start panel. */
export function TodayPanels({
	firstDay,
	needsYou,
	continueList,
	onCreateProject,
}: {
	firstDay: boolean;
	needsYou: ReactNode;
	continueList: ReactNode;
	onCreateProject: () => void;
}) {
	if (!firstDay) {
		return (
			<div className="n-columns">
				{needsYou}
				<section>
					<h2 className="n-section-title">Continue</h2>
					{continueList}
				</section>
			</div>
		);
	}
	return (
		<div className="n-columns">
			<section>
				<h2 className="n-section-title">Working on something bigger?</h2>
				<p className="mb-4 max-w-[56ch] text-sm text-muted-foreground">
					A project keeps the goal, files and finished documents together, so
					you never have to explain the background twice.
				</p>
				<Button
					onClick={onCreateProject}
					size="sm"
					type="button"
					variant="outline"
				>
					Create a project
				</Button>
			</section>
			<section>
				<h2 className="n-section-title">How Nimble treats your files</h2>
				<p className="text-sm text-muted-foreground">
					Your files stay on this computer. Nimble sends what it reads to the AI
					service you chose, tells you what it changed, and lets you undo it
					where it can.
				</p>
			</section>
		</div>
	);
}
