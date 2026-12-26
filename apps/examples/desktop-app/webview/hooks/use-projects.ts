"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fileToBase64 } from "@/hooks/chat-session/attachments";
import { toast } from "@/hooks/use-toast";
import { desktopClient } from "@/lib/desktop-client";
import type { ProjectFile, ProjectSummary } from "../../sidecar/projects";

export type { ProjectFile, ProjectSummary };
export type ProjectPatch = Partial<
	Pick<
		ProjectSummary,
		"name" | "goal" | "folder" | "remembers" | "askBeforeChanges"
	>
>;

/** Messages from the computer or its tools, not written for the person. */
const SYSTEM_ERROR = /^(E[A-Z0-9]+: |Command failed|fatal: |error: )/;

export function plainError(cause: unknown, fallback: string): string {
	const message = cause instanceof Error ? cause.message : "";
	return message && !SYSTEM_ERROR.test(message) ? message : fallback;
}

export function useProjects() {
	const [projects, setProjects] = useState<ProjectSummary[]>([]);
	const [isLoading, setIsLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const latest = useRef(0);

	const refresh = useCallback(async () => {
		const request = ++latest.current;
		try {
			const next =
				await desktopClient.invoke<ProjectSummary[]>("list_projects");
			if (request !== latest.current) return;
			setProjects(Array.isArray(next) ? next : []);
			setError(null);
		} catch (cause) {
			if (request !== latest.current) return;
			setError(plainError(cause, "Nimble could not read your projects."));
		}
		setIsLoading(false);
	}, []);

	useEffect(() => {
		const stops = [
			desktopClient.subscribe("projects_changed", () => void refresh()),
			desktopClient.subscribeTransportState((state) => {
				if (state === "connected") void refresh();
			}),
		];
		return () => {
			latest.current++;
			for (const stop of stops) stop();
		};
	}, [refresh]);

	const create = useCallback(
		async (input: { name: string; goal: string; folder?: string }) => {
			const project = await desktopClient.invoke<ProjectSummary>(
				"create_project",
				input,
			);
			await refresh();
			return project;
		},
		[refresh],
	);
	const update = useCallback(
		async (id: string, patch: ProjectPatch) => {
			await desktopClient.invoke("update_project", { id, patch });
			await refresh();
		},
		[refresh],
	);
	const remove = useCallback(
		async (id: string) => {
			await desktopClient.invoke("remove_project", { id });
			await refresh();
		},
		[refresh],
	);

	const changeCards = useCallback(
		async (command: string, args: Record<string, unknown>) => {
			await desktopClient.invoke(command, args);
			await refresh();
		},
		[refresh],
	);
	const addCard = useCallback(
		(id: string, title: string) => changeCards("add_task", { id, title }),
		[changeCards],
	);
	const moveCard = useCallback(
		(id: string, taskId: string, done: boolean) =>
			changeCards("set_task", { id, taskId, done }),
		[changeCards],
	);
	const removeCard = useCallback(
		(id: string, taskId: string) => changeCards("remove_task", { id, taskId }),
		[changeCards],
	);

	return {
		projects,
		isLoading,
		error,
		create,
		update,
		remove,
		refresh,
		addCard,
		moveCard,
		removeCard,
	};
}

export type Projects = ReturnType<typeof useProjects>;

/** Copies files into the project's folder; returns the names that failed. */
export async function addFilesToProject(
	id: string,
	files: File[],
): Promise<string[]> {
	const failed: string[] = [];
	// One at a time, so a large drop never holds every file in memory at once.
	for (const file of files) {
		try {
			await desktopClient.invoke("add_project_file", {
				id,
				name: file.name,
				dataBase64: await fileToBase64(file),
			});
		} catch {
			failed.push(file.name);
		}
	}
	return failed;
}

/**
 * Attaches files to the request and, on a project's page, copies each into the
 * project's folder once however often the same drop is reported.
 */
export function useProjectAttachments(
	projectId: string | undefined,
	attach: (files: File[]) => void,
): (files: File[]) => void {
	const copied = useRef(new Set<string>());
	return useCallback(
		(files) => {
			attach(files);
			if (!projectId) return;
			const keyOf = (file: File) =>
				`${projectId}:${file.name}:${file.size}:${file.lastModified}`;
			const fresh = files.filter((file) => {
				if (copied.current.has(keyOf(file))) return false;
				copied.current.add(keyOf(file));
				return true;
			});
			void addFilesToProject(projectId, fresh).then((failed) => {
				if (failed.length === 0) return;
				for (const file of fresh)
					if (failed.includes(file.name)) copied.current.delete(keyOf(file));
				toast({
					title: "Not added to the project",
					description: `${failed.join(", ")} ${failed.length === 1 ? "is" : "are"} attached to your request, but ${failed.length === 1 ? "was" : "were"} not added to the project.`,
					variant: "destructive",
				});
			});
		},
		[attach, projectId],
	);
}
