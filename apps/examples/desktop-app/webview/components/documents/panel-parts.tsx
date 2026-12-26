"use client";

import { ChevronLeft, X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/button";
import { WorkspacePanelFrame } from "@/components/views/chat/workspace-panel-frame";
import { useIsMobile } from "@/hooks/use-mobile";

/** Beside the conversation, or over the whole window when it is narrow. */
export function PanelFrame({
	name,
	children,
}: {
	name: string;
	children: ReactNode;
}) {
	return useIsMobile() ? (
		<aside
			aria-label={name}
			id="document-panel"
			className="bg-popover fixed inset-x-0 bottom-0 top-(--window-title-bar-height) z-40 flex"
		>
			{children}
		</aside>
	) : (
		<WorkspacePanelFrame id="document-panel">{children}</WorkspacePanelFrame>
	);
}

export function CloseButton({
	onClose,
	ref,
}: {
	onClose: () => void;
	ref?: Ref<HTMLButtonElement>;
}) {
	const narrow = useIsMobile();
	return (
		<Button
			aria-label={narrow ? undefined : "Close"}
			onClick={onClose}
			ref={ref}
			size="sm"
			type="button"
			variant="ghost"
		>
			{narrow ? (
				<>
					<ChevronLeft aria-hidden="true" className="size-4" />
					Back
				</>
			) : (
				<X aria-hidden="true" className="size-4" />
			)}
		</Button>
	);
}

export function Notice({
	children,
	action,
	urgent = false,
}: {
	children: ReactNode;
	action?: ReactNode;
	urgent?: boolean;
}) {
	return (
		<div
			className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--n-line)] px-4 py-2 text-[12.5px] ${urgent ? "text-destructive" : "text-muted-foreground"}`}
			role={urgent ? "alert" : "status"}
		>
			<p className="min-w-0 flex-1 basis-48 break-words">{children}</p>
			{action}
		</div>
	);
}
