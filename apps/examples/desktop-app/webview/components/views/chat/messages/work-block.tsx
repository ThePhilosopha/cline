"use client";

import {
	WorkActivity,
	WorkActivityContent,
	WorkActivityTrigger,
} from "@cline/ui/components/agent-chat";
import { ChevronDown } from "lucide-react";
import { memo, type ReactNode } from "react";

function plainDuration(milliseconds: number): string {
	const seconds = Math.max(1, Math.round(milliseconds / 1000));
	const [count, unit] =
		seconds < 60
			? [seconds, "second"]
			: seconds < 3600
				? [Math.round(seconds / 60), "minute"]
				: [Math.round(seconds / 3600), "hour"];
	return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/**
 * Collapsed summary row for a finished run's working rows. Expanding re-shows
 * the run's normal chat rows (tool calls, thinking traces, narration) under
 * the shared disclosure rail. Collapse state lives in the ui primitive, so
 * keying this block by the work item's stable id preserves it across renders.
 */
export const WorkBlock = memo(function WorkBlock({
	durationMilliseconds,
	children,
}: {
	durationMilliseconds?: number;
	children: ReactNode;
}) {
	return (
		<WorkActivity>
			<WorkActivityTrigger>
				<span className="cline-chat-tool-label">
					{durationMilliseconds === undefined
						? "Worked"
						: `Worked for ${plainDuration(durationMilliseconds)}`}
				</span>
				<ChevronDown
					aria-hidden="true"
					className="cline-chat-disclosure-icon"
				/>
			</WorkActivityTrigger>
			<WorkActivityContent>{children}</WorkActivityContent>
		</WorkActivity>
	);
});
