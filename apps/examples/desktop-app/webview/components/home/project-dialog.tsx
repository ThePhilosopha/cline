"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { type ProjectSummary, plainError } from "@/hooks/use-projects";

/** Creates a project, or edits the name and goal of `project`. */
export function ProjectDialog({
	project,
	onSave,
	onPickFolder,
	onClose,
}: {
	project?: ProjectSummary;
	onSave: (input: {
		name: string;
		goal: string;
		folder?: string;
	}) => Promise<unknown>;
	/** Resolves to null when the person cancels. */
	onPickFolder?: () => Promise<string | null>;
	onClose: () => void;
}) {
	const [name, setName] = useState(project?.name ?? "");
	const [goal, setGoal] = useState(project?.goal ?? "");
	const [folder, setFolder] = useState<string>();
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const save = async () => {
		setSaving(true);
		setError(null);
		try {
			await onSave({
				name: name.trim(),
				goal: goal.trim(),
				...(folder ? { folder } : {}),
			});
			onClose();
		} catch (cause) {
			setError(plainError(cause, "Nimble could not save the project."));
			setSaving(false);
		}
	};

	return (
		<Dialog onOpenChange={(open) => !open && !saving && onClose()} open>
			<DialogContent>
				<form
					className="grid gap-4"
					onSubmit={(event) => {
						event.preventDefault();
						if (name.trim() && !saving) void save();
					}}
				>
					<DialogHeader>
						<DialogTitle>
							{project ? "Edit project" : "Create a project"}
						</DialogTitle>
						<DialogDescription>
							{project
								? "The goal is shared with Nimble in every new conversation here."
								: folder
									? "Nimble works in the folder you chose. It asks for your permission first."
									: "Nimble makes a folder for it in Documents. You can add files once it opens."}
						</DialogDescription>
					</DialogHeader>
					<label className="grid gap-1.5 text-sm font-medium">
						Name
						<input
							className="n-field font-normal"
							maxLength={60}
							onChange={(event) => setName(event.target.value)}
							placeholder="14 Harbour Lane"
							required
							value={name}
						/>
					</label>
					<label className="grid gap-1.5 text-sm font-medium">
						What does finished look like?
						<textarea
							className="n-field resize-none font-normal"
							maxLength={180}
							onChange={(event) => setGoal(event.target.value)}
							placeholder="The house is listed and ready for viewings"
							rows={2}
							value={goal}
						/>
					</label>
					{onPickFolder ? (
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
							{folder ? (
								<span className="min-w-0 break-all text-[13px] text-muted-foreground">
									{folder}
								</span>
							) : null}
							<Button
								disabled={saving}
								onClick={() => {
									if (folder) return setFolder(undefined);
									onPickFolder()
										.then((picked) => picked && setFolder(picked))
										.catch((cause) =>
											setError(
												plainError(cause, "Nimble could not open the folders."),
											),
										);
								}}
								size="sm"
								type="button"
								variant="ghost"
							>
								{folder ? "Use a new folder" : "Use a folder you already have"}
							</Button>
						</div>
					) : null}
					{error ? (
						<p className="text-sm text-destructive" role="alert">
							{error}
						</p>
					) : null}
					<DialogFooter>
						<Button
							disabled={saving}
							onClick={onClose}
							type="button"
							variant="outline"
						>
							Cancel
						</Button>
						<Button disabled={saving || !name.trim()} type="submit">
							{project ? "Save" : "Create project"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
