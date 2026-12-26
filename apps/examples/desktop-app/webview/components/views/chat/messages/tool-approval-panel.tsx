"use client";

import { ShieldAlert } from "lucide-react";
import { PermissionCard } from "./permission-card";

export type ToolApprovalRequestItem = {
	requestId: string;
	sessionId: string;
	createdAt: string;
	toolCallId: string;
	toolName: string;
	input?: unknown;
	iteration?: number;
	agentId?: string;
	conversationId?: string;
};

export function formatApprovalTimestamp(raw: string): string {
	const parsed = new Date(raw);
	if (Number.isNaN(parsed.getTime())) {
		return "Waiting now";
	}
	return parsed.toLocaleString();
}

export function ToolApprovalPanel({
	items,
	pendingActions,
	requestErrors,
	onApprove,
	onReject,
}: {
	items: ToolApprovalRequestItem[];
	pendingActions: Record<string, "approving" | "rejecting">;
	requestErrors: Record<string, string>;
	onApprove: (requestId: string, forConversation: boolean) => void;
	onReject: (requestId: string) => void;
}) {
	return (
		<section className="rounded-[15px] border border-[var(--n-line-strong)] bg-[var(--n-glass-strong)] p-3 shadow-[inset_0_1px_0_var(--n-hi),0_10px_24px_-14px_rgba(0,0,0,0.45)] backdrop-blur-[24px] backdrop-saturate-[1.7]">
			<div className="flex items-center gap-2 text-sm font-medium text-foreground">
				<ShieldAlert className="h-4 w-4 text-[var(--n-accent)]" />
				Nimble needs your permission
			</div>
			<p className="mt-1 text-xs text-muted-foreground">
				Check what Nimble wants to do. It waits until you decide.
			</p>
			<div className="mt-3 flex flex-col gap-2">
				{items.map((item) => (
					<PermissionCard
						error={requestErrors[item.requestId]}
						input={item.input}
						key={item.requestId}
						meta={formatApprovalTimestamp(item.createdAt)}
						onAllow={(forConversation) =>
							onApprove(item.requestId, forConversation)
						}
						onDecline={() => onReject(item.requestId)}
						pending={Boolean(pendingActions[item.requestId])}
						toolName={item.toolName}
					/>
				))}
			</div>
		</section>
	);
}
