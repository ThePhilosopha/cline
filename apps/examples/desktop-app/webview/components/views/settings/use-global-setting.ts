import { useEffect, useState } from "react";
import { desktopClient } from "@/lib/desktop-client";

type GlobalSettingsResponse = {
	telemetryOptOut: boolean;
	autoUpdateEnabled: boolean;
};

const SETTINGS = {
	telemetryOptOut: ["set_telemetry_opt_out", "telemetry_opt_out", false],
	autoUpdateEnabled: ["set_auto_update_enabled", "auto_update_enabled", true],
} as const;

const message = (error: unknown) =>
	error instanceof Error ? error.message : String(error);

/** One saved on/off setting. A failed save puts the old value back. */
export function useGlobalSetting(key: keyof GlobalSettingsResponse) {
	const [command, argument, fallback] = SETTINGS[key];
	const [value, setValue] = useState<boolean>(fallback);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		const timeoutId = window.setTimeout(async () => {
			try {
				const settings = await desktopClient.invoke<GlobalSettingsResponse>(
					"get_global_settings",
				);
				setValue(settings[key]);
			} catch (cause) {
				setError(message(cause));
			} finally {
				setLoading(false);
			}
		}, 0);
		return () => window.clearTimeout(timeoutId);
	}, [key]);

	const save = async (next: boolean) => {
		const previous = value;
		setValue(next);
		setSaving(true);
		setError(null);
		try {
			const settings = await desktopClient.invoke<GlobalSettingsResponse>(
				command,
				{ [argument]: next },
			);
			setValue(settings[key]);
		} catch (cause) {
			setValue(previous);
			setError(message(cause));
		} finally {
			setSaving(false);
		}
	};

	return { value, busy: loading || saving, error, save };
}
