"use client";

import { Banner } from "@cline/ui";
import { FolderLock } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { desktopClient } from "@/lib/desktop-client";

// Folders confirmed trusted during this run, so returning to one renders
// straight away instead of waiting on the sidecar again.
const trustedPaths = new Set<string>();

/**
 * Whether Cline may start working in `path`. A folder's rules, skills, hooks,
 * and plugins load automatically, so nothing that reads them may render until
 * the status is "trusted". An empty path (no project) is always trusted.
 */
export function useWorkspaceTrust(path: string) {
	const [checked, setChecked] = useState<{ path: string; trusted: boolean }>();

	useEffect(() => {
		if (!path || trustedPaths.has(path)) {
			return;
		}
		let cancelled = false;
		void desktopClient
			.invoke<boolean>("is_workspace_trusted", { path })
			.catch(() => false)
			.then((trusted) => {
				if (trusted) trustedPaths.add(path);
				if (!cancelled) setChecked({ path, trusted });
			});
		return () => {
			cancelled = true;
		};
	}, [path]);

	const trust = useCallback(() => {
		void desktopClient
			.invoke("trust_workspace", { path })
			.then(() => {
				trustedPaths.add(path);
				setChecked({ path, trusted: true });
			})
			.catch((error) =>
				toast({
					title: "Nimble could not save your answer",
					description: error instanceof Error ? error.message : String(error),
					variant: "destructive",
				}),
			);
	}, [path]);

	const status: "trusted" | "untrusted" | "checking" =
		!path || trustedPaths.has(path)
			? "trusted"
			: checked?.path === path
				? "untrusted"
				: "checking";
	return { status, trust };
}

export function WorkspaceTrustGate({
	path,
	onTrust,
	onDecline,
}: {
	path: string;
	onTrust: () => void;
	/** Omitted when the thread is tied to this folder and cannot leave it. */
	onDecline?: () => void;
}) {
	return (
		<div className="flex h-full flex-1 items-center justify-center p-6">
			<Banner
				actions={[
					...(onDecline
						? [{ id: "decline", label: "Not now", onClick: onDecline }]
						: []),
					{ id: "trust", label: "Allow", onClick: onTrust },
				]}
				className="max-w-xl"
				description={
					<>
						<span className="break-all text-xs">{path}</span>
						<br />
						Nimble will be able to read and change the files here, and will
						follow any instructions for assistants it finds, which can start
						programs. Only allow a folder if you know where it came from.
					</>
				}
				icon={<FolderLock aria-hidden="true" />}
				title="Allow Nimble to work in this folder?"
				tone="warning"
			/>
		</div>
	);
}
