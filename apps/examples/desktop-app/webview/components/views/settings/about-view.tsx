"use client";

import {
	Bug,
	ExternalLink,
	FileText,
	Loader2,
	Rss,
	Sparkles,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { MemoizedMarkdown } from "@/components/ui/markdown";
import { WhatsNewDialog } from "@/components/whats-new-dialog";
import {
	checkForUpdateNow,
	restartToApplyUpdate,
	useAppUpdateStatus,
} from "@/hooks/use-app-update";
import { useFeatureFlags } from "@/hooks/use-feature-flags";
import { isBetaVersion } from "@/lib/app-channel";
import {
	CHANGELOG_URL_ON_GITHUB,
	type ChangelogRelease,
	fetchChangelog,
	ISSUES_URL,
	releaseUrl,
} from "@/lib/changelog";
import {
	desktopClient,
	isTauriAvailable,
	openExternalUrl,
} from "@/lib/desktop-client";
import { latestWhatsNew } from "@/lib/whats-new";
import { PageFrame, PageHeader } from "../page-layout";
import { SettingsGroup, SettingsRow } from "./settings-blocks";

const RECENT_RELEASE_COUNT = 5;

function useAppVersion(): string | null {
	const [appVersion, setAppVersion] = useState<string | null>(null);
	useEffect(() => {
		let cancelled = false;
		void desktopClient
			.invoke<{ appVersion?: unknown }>("get_process_context")
			.then((context) => {
				if (cancelled) return;
				const version =
					typeof context?.appVersion === "string"
						? context.appVersion.trim()
						: "";
				setAppVersion(version || null);
			})
			.catch(() => {
				// Stay versionless if the sidecar is unreachable.
			});
		return () => {
			cancelled = true;
		};
	}, []);
	return appVersion;
}

// The notices ship as a Tauri resource; web mode has no file to open.
function ThirdPartyNoticesRow() {
	const [available, setAvailable] = useState(false);
	useEffect(() => setAvailable(isTauriAvailable()), []);
	if (!available) return null;
	return (
		<SettingsRow
			description="Licenses for the open source software included in Nimble."
			title="Third-party notices"
		>
			<Button
				className="shrink-0"
				onClick={() =>
					void desktopClient
						.invoke("open_third_party_notices")
						.catch((error: unknown) =>
							console.error("Failed to open third-party notices", error),
						)
				}
				size="sm"
				type="button"
				variant="outline"
			>
				<FileText className="size-3" />
				View notices
			</Button>
		</SettingsRow>
	);
}

function UpdateAction() {
	const status = useAppUpdateStatus();
	const [checking, setChecking] = useState(false);
	const [checkResult, setCheckResult] = useState<
		"up-to-date" | "unavailable" | null
	>(null);
	const [restarting, setRestarting] = useState(false);

	const busy =
		checking || status.state === "checking" || status.state === "downloading";
	const description =
		status.state === "ready"
			? `Version ${status.version} is downloaded and will be used the next time Nimble starts.`
			: status.state === "downloading"
				? `Downloading version ${status.version ?? ""}…`
				: status.state === "error" && status.error
					? `The last check failed: ${status.error}`
					: checkResult === "up-to-date"
						? "You're up to date."
						: checkResult === "unavailable"
							? "Update checks are only available in the desktop app."
							: null;

	return (
		<div className="flex max-w-sm flex-col items-end gap-2 max-[860px]:items-start">
			{status.state === "ready" ? (
				<Button
					className="shrink-0"
					disabled={restarting}
					onClick={() => {
						setRestarting(true);
						void restartToApplyUpdate().then((ok) => {
							if (!ok) setRestarting(false);
						});
					}}
					size="sm"
					type="button"
				>
					{restarting ? <Loader2 className="size-3 animate-spin" /> : null}
					Restart to update
				</Button>
			) : (
				<Button
					className="shrink-0"
					disabled={busy}
					onClick={() => {
						setChecking(true);
						void checkForUpdateNow().then((result) => {
							setChecking(false);
							setCheckResult(result ? "up-to-date" : "unavailable");
						});
					}}
					size="sm"
					type="button"
					variant="outline"
				>
					{busy ? (
						<Loader2 className="size-3 animate-spin" />
					) : (
						<Rss className="size-3" />
					)}
					Check for updates
				</Button>
			)}
			{description ? (
				<output className="text-right text-xs text-muted-foreground">
					{description}
				</output>
			) : null}
		</div>
	);
}

function ReleaseNotes({
	appVersion,
	releases,
	error,
}: {
	appVersion: string | null;
	releases: ChangelogRelease[] | null;
	error: string | null;
}) {
	if (error) {
		return <p className="py-4 text-sm text-muted-foreground">{error}</p>;
	}
	if (!releases) {
		return (
			<p className="py-4 text-sm text-muted-foreground">
				Loading release notes…
			</p>
		);
	}
	return (
		<ol className="flex flex-col">
			{releases.slice(0, RECENT_RELEASE_COUNT).map((release) => (
				<li
					className="grid gap-x-8 gap-y-2 border-b py-5 last:border-b-0 sm:grid-cols-[8rem_1fr]"
					key={release.version}
				>
					<div className="flex items-start gap-2">
						<button
							className="font-mono text-sm text-foreground hover:underline"
							onClick={() => void openExternalUrl(releaseUrl(release.version))}
							title="Open this release on GitHub"
							type="button"
						>
							v{release.version}
						</button>
						{release.version === appVersion ? (
							<Badge variant="secondary">Installed</Badge>
						) : null}
					</div>
					<MemoizedMarkdown
						classNames="text-sm text-muted-foreground [&_li]:my-1 [&_ul]:pl-4"
						content={release.notes.map((note) => `- ${note}`).join("\n")}
					/>
				</li>
			))}
		</ol>
	);
}

export function AboutContent({
	onOpenConnectors,
}: {
	onOpenConnectors: () => void;
}) {
	const appVersion = useAppVersion();
	const [releases, setReleases] = useState<ChangelogRelease[] | null>(null);
	const [changelogError, setChangelogError] = useState<string | null>(null);
	const [whatsNewOpen, setWhatsNewOpen] = useState(false);
	const latest = latestWhatsNew();
	// Skip the connectors spotlight once connectors are turned off.
	const connectorsRemoved = !useFeatureFlags().capabilities.canUseConnectors;
	const whatsNew =
		latest && "spotlight" in latest && connectorsRemoved ? undefined : latest;

	useEffect(() => {
		let cancelled = false;
		fetchChangelog()
			.then((loaded) => {
				if (!cancelled) setReleases(loaded);
			})
			.catch(() => {
				if (!cancelled) {
					setChangelogError(
						"Release notes aren't available in this build. The full changelog is on GitHub.",
					);
				}
			});
		return () => {
			cancelled = true;
		};
	}, []);

	return (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				actions={<UpdateAction />}
				meta={
					<span className="flex items-center gap-2">
						{appVersion ? (
							<span className="font-mono text-base text-muted-foreground">
								v{appVersion}
							</span>
						) : null}
						{isBetaVersion(appVersion) ? (
							<Badge className="uppercase tracking-wide" variant="secondary">
								Beta
							</Badge>
						) : null}
					</span>
				}
				title="About Nimble"
			/>
			<SettingsGroup title="Help">
				{whatsNew ? (
					<SettingsRow
						description="A short tour of the biggest recent additions."
						title="Highlights"
					>
						<Button
							className="shrink-0"
							onClick={() => setWhatsNewOpen(true)}
							size="sm"
							type="button"
							variant="outline"
						>
							<Sparkles className="size-3" />
							Show what's new
						</Button>
						<WhatsNewDialog
							onOpenChange={setWhatsNewOpen}
							onOpenConnectors={onOpenConnectors}
							open={whatsNewOpen}
							release={whatsNew}
						/>
					</SettingsRow>
				) : null}
				<SettingsRow
					description="Opens GitHub, a public website, so do not post anything private there. Diagnostics can save a problem report for someone helping you."
					title="Report a problem"
				>
					<Button
						className="shrink-0"
						onClick={() => void openExternalUrl(ISSUES_URL)}
						size="sm"
						type="button"
						variant="outline"
					>
						<Bug className="size-3" />
						Open GitHub
					</Button>
				</SettingsRow>
				<ThirdPartyNoticesRow />
			</SettingsGroup>
			<details>
				<summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">
					Technical release notes
				</summary>
				<div className="n-card mt-3 px-4 py-2">
					<Button
						className="-ml-2 text-muted-foreground"
						onClick={() => void openExternalUrl(CHANGELOG_URL_ON_GITHUB)}
						size="sm"
						type="button"
						variant="ghost"
					>
						Full changelog
						<ExternalLink className="size-3" />
					</Button>
					<ReleaseNotes
						appVersion={appVersion}
						error={changelogError}
						releases={releases}
					/>
				</div>
			</details>
		</PageFrame>
	);
}
