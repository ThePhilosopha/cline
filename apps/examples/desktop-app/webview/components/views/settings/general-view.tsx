import { Switch } from "@cline/ui";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import {
	DEFAULT_APP_FONT_SIZE,
	isAppFontSize,
	MAX_APP_FONT_SIZE,
	MIN_APP_FONT_SIZE,
	readStoredAppFontSize,
	setStoredAppFontSize,
	subscribeToAppFontSize,
} from "@/lib/app-font-size";
import {
	APP_ICONS,
	type AppIconId,
	appIconAssetPath,
	appIconSurface,
	DEFAULT_APP_ICON,
	readStoredAppIcon,
	setStoredAppIcon,
} from "@/lib/app-icon";
import { resetOnboarding } from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import {
	NimbleAmbientSwitch,
	NimbleThemeCard,
} from "../../nimble/nimble-theme-switcher";
import { PageFrame, PageHeader } from "../page-layout";
import { NotificationSettings } from "./notification-settings";
import { SettingsGroup, SettingsRow } from "./settings-blocks";
import { useGlobalSetting } from "./use-global-setting";

function useReducedMotion() {
	const [reduced, setReduced] = useState(false);
	useEffect(() => {
		const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
		if (!query) return;
		const sync = () => setReduced(query.matches);
		sync();
		query.addEventListener?.("change", sync);
		return () => query.removeEventListener?.("change", sync);
	}, []);
	return reduced;
}

export function GeneralSettingsContent() {
	const [fontSize, setFontSize] = useState(() => {
		if (typeof window === "undefined") return DEFAULT_APP_FONT_SIZE;
		return readStoredAppFontSize();
	});
	const [appIcon, setAppIcon] = useState<AppIconId>(() => {
		if (typeof window === "undefined") return DEFAULT_APP_ICON;
		return readStoredAppIcon();
	});
	const [appIconLocation, setAppIconLocation] = useState<
		"Dock" | "Taskbar" | "desktop"
	>("desktop");
	const [appIconError, setAppIconError] = useState<string | null>(null);
	const appIconRequestRef = useRef(0);
	const reports = useGlobalSetting("telemetryOptOut");
	const reducedMotion = useReducedMotion();

	useEffect(() => setAppIconLocation(appIconSurface(navigator.userAgent)), []);
	useEffect(() => subscribeToAppFontSize(setFontSize), []);

	const updateFontSizePreference = (nextFontSize: number) => {
		if (isAppFontSize(nextFontSize)) {
			setFontSize(setStoredAppFontSize(nextFontSize));
		}
	};

	const updateFontSize = ([nextFontSize]: number[]) => {
		updateFontSizePreference(nextFontSize);
	};

	const updateAppIcon = async (nextIcon: AppIconId) => {
		const requestId = ++appIconRequestRef.current;
		const previousIcon = appIcon;
		setAppIcon(nextIcon);
		setAppIconError(null);
		try {
			await setStoredAppIcon(nextIcon);
		} catch (error) {
			// A newer selection supersedes this request; rolling back now
			// would clobber it.
			if (appIconRequestRef.current !== requestId) {
				return;
			}
			setAppIcon(previousIcon);
			setAppIconError(error instanceof Error ? error.message : String(error));
		}
	};

	return (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				description="How Nimble looks and lets you know things."
				title="General"
			/>
			<SettingsGroup title="Appearance">
				<SettingsRow
					description="Sets the background colours and highlights."
					stacked
					title="Theme"
				>
					<NimbleThemeCard />
				</SettingsRow>
				<SettingsRow
					description={
						reducedMotion
							? "Off because your computer asks for less motion."
							: "Soft colours drift slowly behind Nimble."
					}
					title="Moving background"
				>
					<NimbleAmbientSwitch disabled={reducedMotion} />
				</SettingsRow>
				<SettingsRow
					description="Makes words and buttons larger or smaller."
					title="Text size"
				>
					<div className="flex w-64 max-w-full items-center gap-3">
						<Button
							aria-label="Decrease text size"
							className="size-7"
							disabled={fontSize === MIN_APP_FONT_SIZE}
							onClick={() => updateFontSizePreference(fontSize - 1)}
							size="icon"
							type="button"
							variant="outline"
						>
							<Minus />
						</Button>
						<Slider
							aria-label="Text size"
							aria-valuetext={`${fontSize} pixels`}
							max={MAX_APP_FONT_SIZE}
							min={MIN_APP_FONT_SIZE}
							onValueChange={updateFontSize}
							step={1}
							value={[fontSize]}
						/>
						<Button
							aria-label="Increase text size"
							className="size-7"
							disabled={fontSize === MAX_APP_FONT_SIZE}
							onClick={() => updateFontSizePreference(fontSize + 1)}
							size="icon"
							type="button"
							variant="outline"
						>
							<Plus />
						</Button>
						<output
							aria-label="Selected text size"
							className="w-10 shrink-0 text-right font-mono text-sm tabular-nums text-foreground"
						>
							{fontSize}px
						</output>
					</div>
				</SettingsRow>
				{APP_ICONS.length > 1 ? (
					<SettingsRow
						description={`The icon Nimble shows in the ${appIconLocation}.`}
						error={
							appIconError
								? `Could not change the app icon: ${appIconError}`
								: null
						}
						title="App icon"
					>
						<div className="flex shrink-0 items-start gap-2.5">
							{APP_ICONS.map((icon) => (
								<button
									aria-label={icon.label}
									aria-pressed={appIcon === icon.id}
									className="group flex flex-col items-center gap-2"
									key={icon.id}
									onClick={() => void updateAppIcon(icon.id)}
									type="button"
								>
									<img
										alt=""
										className={cn(
											"size-14 rounded-2xl transition-transform group-hover:scale-105",
											appIcon === icon.id &&
												"ring-2 ring-ring ring-offset-2 ring-offset-background",
										)}
										draggable={false}
										height={112}
										src={appIconAssetPath(icon.id)}
										width={112}
									/>
									<span
										className={cn(
											"text-xs",
											appIcon === icon.id
												? "font-medium text-foreground"
												: "text-muted-foreground",
										)}
									>
										{icon.label}
									</span>
								</button>
							))}
						</div>
					</SettingsRow>
				) : null}
			</SettingsGroup>
			<NotificationSettings />
			<SettingsGroup title="Privacy and help">
				<SettingsRow
					description="Helps improve Nimble."
					error={
						reports.error
							? `Could not save this setting: ${reports.error}`
							: null
					}
					title="Share error and usage reports"
				>
					<Switch
						aria-label="Share error and usage reports"
						checked={!reports.value}
						disabled={reports.busy}
						onCheckedChange={(checked) => void reports.save(!checked)}
					/>
				</SettingsRow>
				<SettingsRow title="Show the welcome steps again">
					{/* resetOnboarding tells the app shell to open them at once. */}
					<Button
						className="shrink-0"
						onClick={() => resetOnboarding()}
						size="sm"
						type="button"
						variant="outline"
					>
						<RotateCcw className="size-3" />
						Start
					</Button>
				</SettingsRow>
			</SettingsGroup>
		</PageFrame>
	);
}
