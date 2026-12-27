import { Switch } from "@cline/ui";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
	DESKTOP_NOTIFICATION_EVENT_TYPES,
	type DesktopNotificationEventType,
	type DesktopNotificationPermission,
	type DesktopNotificationSettings,
	getDesktopNotificationPermission,
	readDesktopNotificationSettings,
	requestDesktopNotificationPermission,
	writeDesktopNotificationSettings,
} from "@/lib/desktop-notifications";
import { SettingsGroup } from "./settings-blocks";

const EVENT_COPY: Record<
	DesktopNotificationEventType,
	{ label: string; description: string }
> = {
	taskCompletion: {
		label: "Finished",
		description: "When Nimble finishes a job.",
	},
	approvalNeeded: {
		label: "Permission needed",
		description: "When Nimble is waiting for you to allow something.",
	},
	questionAsked: {
		label: "Question asked",
		description: "When Nimble needs an answer before continuing.",
	},
	sessionError: {
		label: "Something went wrong",
		description: "When a job stops because of a problem.",
	},
};

export function NotificationSettings() {
	const [settings, setSettings] = useState<DesktopNotificationSettings>(
		readDesktopNotificationSettings,
	);
	const [permission, setPermission] =
		useState<DesktopNotificationPermission | null>(null);
	const [requestingPermission, setRequestingPermission] = useState(false);

	useEffect(() => {
		let cancelled = false;
		void getDesktopNotificationPermission().then((nextPermission) => {
			if (!cancelled) setPermission(nextPermission);
		});
		return () => {
			cancelled = true;
		};
	}, []);

	const requestPermission = useCallback(async () => {
		setRequestingPermission(true);
		try {
			setPermission(await requestDesktopNotificationPermission());
		} finally {
			setRequestingPermission(false);
		}
	}, []);

	const updatePreference = (
		eventType: DesktopNotificationEventType,
		field: "enabled" | "sound",
		value: boolean,
	) => {
		setSettings((current) => {
			const next = writeDesktopNotificationSettings({
				...current,
				[eventType]: { ...current[eventType], [field]: value },
			});
			return next;
		});
		if (value && permission !== "granted") {
			void requestPermission();
		}
	};

	const permissionControl =
		permission === "granted" ? (
			<span className="shrink-0 text-xs font-medium text-muted-foreground">
				Allowed by system
			</span>
		) : permission === "unsupported" ? null : permission === null ? (
			<span className="shrink-0 text-xs text-muted-foreground">Checking…</span>
		) : (
			<Button
				disabled={requestingPermission}
				onClick={() => void requestPermission()}
				size="sm"
				type="button"
				variant="outline"
			>
				{permission === "denied" ? "Check permission" : "Allow notifications"}
			</Button>
		);

	return (
		<SettingsGroup
			description="Only while Nimble is in the background."
			title="Notifications"
		>
			<div className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-3 px-4 py-2 text-xs font-medium text-muted-foreground">
				<div className="flex min-w-0 flex-wrap items-center gap-2">
					{permissionControl}
					{permission === "denied" ? (
						<span className="text-destructive">
							Notifications are blocked in system settings.
						</span>
					) : null}
				</div>
				<span className="text-center">Notify</span>
				<span className="text-center">Sound</span>
			</div>
			{DESKTOP_NOTIFICATION_EVENT_TYPES.map((eventType) => {
				const copy = EVENT_COPY[eventType];
				const preference = settings[eventType];
				return (
					<div
						className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-3 px-4 py-3"
						key={eventType}
					>
						<div className="min-w-0">
							<p className="text-[13px] font-semibold text-foreground">
								{copy.label}
							</p>
							<p className="text-[13px] text-muted-foreground">
								{copy.description}
							</p>
						</div>
						<div className="flex justify-center">
							<Switch
								aria-label={`${copy.label} notifications`}
								checked={preference.enabled}
								onCheckedChange={(checked) =>
									updatePreference(eventType, "enabled", checked)
								}
							/>
						</div>
						<div className="flex justify-center">
							<Switch
								aria-label={`${copy.label} sound`}
								checked={preference.sound}
								disabled={!preference.enabled}
								onCheckedChange={(checked) =>
									updatePreference(eventType, "sound", checked)
								}
							/>
						</div>
					</div>
				);
			})}
		</SettingsGroup>
	);
}
