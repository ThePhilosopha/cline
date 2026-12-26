"use client";

import type { ProjectSummary } from "@/hooks/use-projects";
import { projectForFolder } from "./project-folders";

const NONE = "";
const OTHER = "other";
const CHOOSE = "choose";

/** Which folder the next request works in; every start begins on No project. */
export function ProjectPicker({
	projects,
	folder,
	onChange,
	onChooseFolder,
}: {
	projects: readonly ProjectSummary[];
	folder: string;
	onChange: (folder: string) => void;
	onChooseFolder: () => void;
}) {
	const current = projectForFolder(projects, folder);
	return (
		<select
			aria-label="Project"
			className="h-8 max-w-52 cursor-pointer truncate rounded-[9px] border border-[var(--n-line-strong)] bg-transparent px-2 text-[13px] text-foreground [&>option]:bg-[var(--n-bg)]"
			onChange={(event) => {
				const { value } = event.target;
				if (value === CHOOSE) onChooseFolder();
				else if (value !== OTHER)
					onChange(projects.find(({ id }) => id === value)?.folder ?? "");
			}}
			value={current ? current.id : folder ? OTHER : NONE}
		>
			<option value={NONE}>No project</option>
			{projects
				.filter((project) => project.folderFound)
				.map((project) => (
					<option key={project.id} value={project.id}>
						{project.name}
					</option>
				))}
			{folder && !current ? (
				<option value={OTHER}>
					{folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder}
				</option>
			) : null}
			<option value={CHOOSE}>Choose a folder…</option>
		</select>
	);
}
