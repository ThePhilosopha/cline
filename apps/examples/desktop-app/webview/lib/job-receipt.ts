import { isSystemSteeringMessage } from "@/components/views/chat/messages/group-messages";
import { buildToolPresentation } from "@/components/views/chat/messages/tool-summaries";
import type { ChatMessage } from "./chat-schema";
import type { SessionChangeSet } from "./session-changes";

export type JobReceipt = {
	read: number;
	made: number;
	changed: number;
	deleted: number;
	/** Left out when the AI service reported none. */
	costUsd?: number;
};

/** What the last job read, changed and cost. */
export function buildJobReceipt(
	messages: ChatMessage[],
	lastTurn: SessionChangeSet | undefined,
): JobReceipt {
	const start = messages.findLastIndex(
		(message) => message.role === "user" && !isSystemSteeringMessage(message),
	);
	const read = new Set<string>();
	let costUsd = 0;
	for (const message of messages.slice(start + 1)) {
		costUsd += message.meta?.totalCost ?? 0;
		if (message.role !== "tool") continue;
		const { summary, payload, inProgress } = buildToolPresentation(message);
		if (summary.kind !== "read" || inProgress || payload?.isError) continue;
		for (const item of summary.items)
			if (item.type === "file") read.add(item.path);
	}
	const count = (status: "A" | "M" | "D") =>
		lastTurn?.files.filter((file) => file.status === status).length ?? 0;
	return {
		read: read.size,
		made: count("A"),
		changed: count("M") + (lastTurn?.omitted ?? 0),
		deleted: count("D"),
		...(costUsd > 0 ? { costUsd } : {}),
	};
}

export function formatJobCost(costUsd: number): string {
	return costUsd < 0.01 ? "less than $0.01" : `$${costUsd.toFixed(2)}`;
}

/** "Read 3 files, made 1, deleted 2"; empty when no file was touched. */
export function receiptLine(receipt: JobReceipt): string {
	const parts = (
		[
			["read", receipt.read],
			["made", receipt.made],
			["changed", receipt.changed],
			["deleted", receipt.deleted],
		] as const
	)
		.filter(([, count]) => count > 0)
		.map(([verb, count], index) =>
			index === 0
				? `${verb} ${count} ${count === 1 ? "file" : "files"}`
				: `${verb} ${count}`,
		);
	const line = parts.join(", ");
	return line.charAt(0).toUpperCase() + line.slice(1);
}
