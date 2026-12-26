"use client";

import { useEffect, useState } from "react";
import { desktopClient } from "@/lib/desktop-client";

/**
 * Whether the two rarely used settings pages have anything in them. A failed
 * check shows the page: a routine must never keep running where nobody can
 * find it. `refreshKey` asks again, for instance when Settings opens.
 */
export function useSettingsVisibility(refreshKey: string): {
	hasRoutines: boolean;
	hasOtherComputers: boolean;
} {
	const [hasRoutines, setHasRoutines] = useState(false);
	const [hasOtherComputers, setHasOtherComputers] = useState(false);
	useEffect(() => {
		void refreshKey;
		let cancelled = false;
		const check = (
			command: string,
			list: "schedules" | "profiles",
			set: (present: boolean) => void,
		) =>
			desktopClient
				.invoke<Partial<Record<typeof list, unknown[]>>>(command)
				.then((result) => (result?.[list]?.length ?? 0) > 0)
				.catch(() => true)
				.then((present) => {
					if (!cancelled) set(present);
				});
		const checkComputers = () =>
			void check("list_remote_environments", "profiles", setHasOtherComputers);
		void check("list_routine_schedules", "schedules", setHasRoutines);
		checkComputers();
		const stop = desktopClient.subscribe(
			"remote_environment_profiles_changed",
			checkComputers,
		);
		return () => {
			cancelled = true;
			stop();
		};
	}, [refreshKey]);
	return { hasRoutines, hasOtherComputers };
}
