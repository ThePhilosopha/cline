"use client";

import { History, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { AppUpdateIndicator } from "@/components/app-update-indicator";
import { NimbleMark } from "@/components/nimble/nimble-logo";
import { NimbleThemeSwatches } from "@/components/nimble/nimble-theme-switcher";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { WindowTitleBar } from "@/components/window-title-bar";
import type { DesktopAppView } from "@/lib/desktop-app-state";
import { cn } from "@/lib/utils";

/** The one row of navigation; the former sidebar is a drawer behind History. */
export function NimbleTopBar({
	view,
	current,
	waiting,
	onHome,
	onViewChange,
}: {
	view: DesktopAppView;
	/** The main screen on show, if it is one of the two. */
	current?: "today" | "projects" | "board";
	/** How many questions and permissions need the person. */
	waiting: number;
	onHome: () => void;
	onViewChange: (view: DesktopAppView) => void;
}) {
	const { open, openMobile, isMobile, setOpen, toggleSidebar } = useSidebar();
	const drawerShown = isMobile ? openMobile : open;

	// In Settings the drawer holds the section list, so History leaves Settings.
	const toggleHistory = () => {
		if (view === "settings" && !isMobile) {
			onViewChange("chat");
			setOpen(true);
			return;
		}
		toggleSidebar();
	};

	return (
		<div
			className="flex shrink-0 items-start max-md:flex-wrap"
			data-slot="nimble-top-bar"
		>
			<div className="flex h-(--window-title-bar-height) items-center">
				<Button
					aria-label="Nimble, go to Today"
					// The macOS window buttons sit here unless the drawer covers them.
					className={cn(
						"gap-2 px-2 font-semibold max-sm:hidden",
						isMobile || !open ? "ml-20" : "ml-2",
					)}
					onClick={onHome}
					size="sm"
					title="Today"
					type="button"
					variant="ghost"
				>
					<NimbleMark className="size-5 rounded-[6px]" />
					Nimble
				</Button>
				<nav
					aria-label="Main"
					className={cn(
						"flex gap-0.5",
						isMobile || !open ? "max-sm:ml-20" : "max-sm:ml-2",
					)}
				>
					{(["today", "projects", "board"] as const).map((screen) => (
						<Button
							aria-current={current === screen ? "page" : undefined}
							className="gap-1.5 px-2.5 text-muted-foreground aria-[current=page]:bg-white/15 aria-[current=page]:text-foreground"
							key={screen}
							onClick={() =>
								screen === "today" ? onHome() : onViewChange(screen)
							}
							size="sm"
							type="button"
							variant="ghost"
						>
							{{ today: "Today", projects: "Projects", board: "Board" }[screen]}
							{screen === "today" && waiting > 0 ? (
								<span
									aria-label={`${waiting} waiting`}
									className="font-bold tabular-nums text-foreground"
									role="img"
								>
									{waiting}
								</span>
							) : null}
						</Button>
					))}
				</nav>
			</div>
			{/* Narrow: the conversation's title and buttons take a second row. */}
			<div className="min-w-0 flex-1 max-md:order-last max-md:basis-full max-md:[&:not(:has(header))]:hidden">
				<WindowTitleBar />
			</div>
			<div className="flex h-(--window-title-bar-height) items-center gap-1 pl-2 pr-4 max-md:ml-auto [html[data-windows-custom-titlebar]_&]:pr-36">
				<AppUpdateIndicator />
				<Button
					aria-expanded={drawerShown && view !== "settings"}
					className="gap-1.5 px-2"
					onClick={toggleHistory}
					size="sm"
					title="History"
					type="button"
					variant="ghost"
				>
					<History aria-hidden="true" className="size-4" />
					<span className="max-md:sr-only">History</span>
				</Button>
				<Button
					aria-pressed={view === "settings"}
					className="gap-1.5 px-2"
					onClick={() =>
						onViewChange(view === "settings" ? "chat" : "settings")
					}
					size="sm"
					title="Settings"
					type="button"
					variant="ghost"
				>
					<Settings aria-hidden="true" className="size-4" />
					<span className="max-md:sr-only">Settings</span>
				</Button>
				<NimbleThemeSwatches className="ml-2 max-md:hidden" />
			</div>
		</div>
	);
}

/** Keeps the closed drawer out of keyboard and screen-reader reach. */
export function HistoryDrawer({ children }: { children: ReactNode }) {
	const { open, isMobile } = useSidebar();
	return (
		<div className="contents" inert={!isMobile && !open ? true : undefined}>
			{children}
		</div>
	);
}
