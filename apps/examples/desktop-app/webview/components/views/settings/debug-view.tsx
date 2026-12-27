import { Switch } from "@cline/ui";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageFrame, PageHeader } from "../page-layout";
import { HubPanel } from "./hub-panel";
import { SettingsGroup, SettingsRow } from "./settings-blocks";
import { useGlobalSetting } from "./use-global-setting";

export function DebugContent({
	onExportDiagnostics,
}: {
	onExportDiagnostics: () => void;
}) {
	const terminalUpdate = useGlobalSetting("autoUpdateEnabled");

	return (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				title="Diagnostics"
				description="For when something is not working, or someone helping you asks."
			/>
			<SettingsGroup title="Send a report">
				<SettingsRow
					description="Saves a file with app details, recent activity and basic facts about the conversations you choose. It is made to leave out what was said, but titles and file names can appear."
					title="Problem report"
				>
					<Button
						className="shrink-0"
						onClick={onExportDiagnostics}
						size="sm"
						type="button"
						variant="outline"
					>
						<Download className="size-3" />
						Save report
					</Button>
				</SettingsRow>
			</SettingsGroup>
			<HubPanel />
			<SettingsGroup title="Terminal">
				<SettingsRow
					description="Only matters if you also use the cline command in a terminal. The app itself updates separately."
					error={
						terminalUpdate.error
							? `Could not save this setting: ${terminalUpdate.error}`
							: null
					}
					title="Keep the terminal command up to date"
				>
					<Switch
						aria-label="Keep the terminal command up to date"
						checked={terminalUpdate.value}
						disabled={terminalUpdate.busy}
						onCheckedChange={(checked) => void terminalUpdate.save(checked)}
					/>
				</SettingsRow>
			</SettingsGroup>
		</PageFrame>
	);
}
