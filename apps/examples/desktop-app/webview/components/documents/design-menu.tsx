"use client";

import { Check, Palette } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import type { ProjectFile } from "@/hooks/use-projects";
import { desktopClient } from "@/lib/desktop-client";
import type { LookChoice } from "../../../sidecar/documents/open-documents";
import { DESIGNS, type DesignId } from "../../../sidecar/documents/shared";

/** Six designs with four accents each, and the look of another document. */
export function DesignMenu({
	projectId,
	path,
	look,
	disabled,
	onChoose,
}: {
	projectId: string;
	path: string;
	look?: { design: DesignId; accent: number };
	disabled: boolean;
	onChoose: (look: LookChoice) => void;
}) {
	const [open, setOpen] = useState(false);

	return (
		<Popover onOpenChange={setOpen} open={open}>
			<PopoverTrigger asChild>
				<Button disabled={disabled} size="sm" type="button" variant="ghost">
					<Palette aria-hidden="true" className="size-3.5" />
					Design
				</Button>
			</PopoverTrigger>
			<PopoverContent
				align="end"
				aria-label="Designs"
				className="max-h-[min(34rem,70vh)] w-80 overflow-y-auto p-2"
			>
				<ul>
					{(Object.keys(DESIGNS) as DesignId[]).map((design) => {
						const { name, hint, accents } = DESIGNS[design];
						return (
							<li
								className="flex items-center justify-between gap-3 px-2 py-2"
								key={design}
							>
								<span className="min-w-0">
									<span className="block text-sm font-semibold text-foreground">
										{name}
									</span>
									<span className="block text-[12.5px] text-muted-foreground">
										{hint}
									</span>
								</span>
								<span className="flex shrink-0 gap-1.5">
									{accents.map((accent, index) => {
										const chosen =
											look?.design === design && look.accent === index;
										return (
											<button
												aria-label={`${name}, ${accent.name}`}
												aria-pressed={chosen}
												className="grid size-6 cursor-pointer place-items-center rounded-full border border-white/60 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--n-accent)]"
												key={accent.name}
												onClick={() => onChoose({ design, accent: index })}
												style={{ background: `#${accent.hex}` }}
												title={accent.name}
												type="button"
											>
												{chosen ? (
													<Check aria-hidden="true" className="size-3.5" />
												) : null}
											</button>
										);
									})}
								</span>
							</li>
						);
					})}
				</ul>
				<div className="mt-1 border-t border-[var(--n-line)] px-2 pb-1 pt-3">
					<p className="mb-1.5 text-sm font-semibold text-foreground">
						Match another document
					</p>
					<MatchList onChoose={onChoose} path={path} projectId={projectId} />
				</div>
			</PopoverContent>
		</Popover>
	);
}

/** The other Word files of the project, to take the look of one. */
export function MatchList({
	projectId,
	path,
	onChoose,
}: {
	projectId: string;
	path: string;
	onChoose: (look: LookChoice) => void;
}) {
	const [others, setOthers] = useState<ProjectFile[]>([]);
	useEffect(() => {
		let current = true;
		desktopClient
			.invoke<{ files: ProjectFile[] }>("list_project_files", { id: projectId })
			.then(({ files }) => {
				if (current) {
					setOthers(
						files.filter(
							(file) => /\.docx$/i.test(file.path) && file.path !== path,
						),
					);
				}
			})
			.catch(() => {
				// The designs still work without the list.
			});
		return () => {
			current = false;
		};
	}, [path, projectId]);

	return others.length > 0 ? (
		<ul className="mt-1.5">
			{others.map((file) => (
				<li key={file.path}>
					<button
						className="-mx-1 block w-full cursor-pointer truncate rounded-md px-1 py-1.5 text-left text-sm text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-[var(--n-accent)]"
						onClick={() => onChoose({ fromPath: file.path })}
						title={file.path}
						type="button"
					>
						{file.name}
					</button>
				</li>
			))}
		</ul>
	) : (
		<p className="mt-0.5 text-[12.5px] text-muted-foreground">
			Add another Word file to this project to use its look.
		</p>
	);
}
