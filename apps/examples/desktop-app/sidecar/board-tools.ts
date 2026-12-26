import { type AgentTool, createTool } from "@cline/shared";
import { z } from "zod/v4";
import { broadcastEvent } from "./context";
import { addTasks, findProjectByFolder } from "./projects";
import type { SidecarContext } from "./types";

const input = z.object({
	titles: z
		.array(z.string().min(1))
		.min(1)
		.max(12)
		.describe("One short step each, in the order to do them"),
});

/** The assistant's one way onto the board. It writes cards and nothing else. */
export function boardTools(ctx: SidecarContext, cwd: string): AgentTool[] {
	return [
		createTool({
			name: "add_board_cards",
			description:
				"Add steps to this project's board, when the person asks for a plan, a list of steps or cards. It does not do the steps.",
			inputSchema: z.toJSONSchema(input),
			execute: async (raw: unknown) => {
				const { titles } = input.parse(raw);
				const project = findProjectByFolder(cwd);
				if (!project) {
					throw new Error(
						"Cards belong to a project. Ask the person to open a project first.",
					);
				}
				const added = addTasks(project.id, titles);
				broadcastEvent(ctx, "projects_changed", {});
				return `Added ${added} ${added === 1 ? "card" : "cards"} to the board.`;
			},
		}),
	] as AgentTool[];
}
