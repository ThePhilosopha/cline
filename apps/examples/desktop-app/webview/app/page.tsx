"use client";

import type { HandoffGitPreview } from "@cline/core/cloud";
import type { ProviderAuthInfo } from "@cline/shared/browser";
import { AttachmentDropZone } from "@cline/ui";
import { Loader2, LoaderCircle, SquareTerminal } from "lucide-react";
import dynamic from "next/dynamic";
import {
	Activity,
	useCallback,
	useEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
} from "react";
import { AgentHeader } from "@/components/agent-header";
import { AgentSidebar } from "@/components/agent-sidebar";
import { ClineProviderStageNotice } from "@/components/cline-provider-stage-notice";
import { NextTasks } from "@/components/home/board";
import { BoardScreen, waitingSessions } from "@/components/home/board-screen";
import { ContinueList } from "@/components/home/continue-list";
import { NeedsYou } from "@/components/home/needs-you";
import { ProjectDialog } from "@/components/home/project-dialog";
import {
	forProject,
	projectForFolder,
	sameFolder,
} from "@/components/home/project-folders";
import { ProjectHeading, ProjectPanels } from "@/components/home/project-page";
import { ProjectPicker } from "@/components/home/project-picker";
import { ProjectsView } from "@/components/home/projects-view";
import { TodayHeading, TodayPanels } from "@/components/home/today";
import { HubStartupScreen } from "@/components/hub-startup-screen";
import { HubUpdateRequiredDialog } from "@/components/hub-update-required-dialog";
import { NimbleBackdrop } from "@/components/nimble/nimble-backdrop";
import { NimbleScreen } from "@/components/nimble/nimble-screen";
import {
	HistoryDrawer,
	NimbleTopBar,
} from "@/components/nimble/nimble-top-bar";
import { QuitHoldHandler } from "@/components/quit-hold-handler";
import { SessionCommandBar } from "@/components/session-command-bar";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
	Sidebar,
	SidebarInset,
	SidebarProvider,
	SidebarRail,
} from "@/components/ui/sidebar";
import { ToastAction } from "@/components/ui/toast";
import { normalizeTitle } from "@/components/utils";
import { ChatInputBar } from "@/components/views/chat/chat-input-bar";
import { ChatMessages } from "@/components/views/chat/chat-messages";
import {
	CloudHandoffGitConfirmation,
	CloudHandoffStatus,
} from "@/components/views/chat/cloud-handoff";
import { EnvironmentSelector } from "@/components/views/chat/environment-selector";
import {
	ANALYSE,
	JOBS,
	jobForExample,
	POLISH,
	StartPanelTop,
} from "@/components/views/chat/job-tiles";
import { RemoteDirectoryPicker } from "@/components/views/chat/remote-directory-picker";
import { WelcomeScreen } from "@/components/views/chat/welcome-chat";
import { WelcomeSetupNotice } from "@/components/views/chat/welcome-setup-notice";
import {
	useWorkspaceTrust,
	WorkspaceTrustGate,
} from "@/components/views/chat/workspace-trust-gate";
import type { OnboardingStep } from "@/components/views/onboarding/onboarding-view";
import { ExportDiagnosticsDialog } from "@/components/views/settings/export-diagnostics-dialog";
import type { SettingsSection } from "@/components/views/settings/sections";
import { WhatsNewDialog } from "@/components/whats-new-dialog";
import {
	WindowTitleBar,
	WindowTitleBarContent,
	WindowTitleBarProvider,
} from "@/components/window-title-bar";
import { AccountProvider, useAccount } from "@/contexts/account-context";
import {
	NimbleScreenProvider,
	useReportNimbleScreen,
} from "@/contexts/nimble-screen-context";
import { NimbleThemeProvider } from "@/contexts/nimble-theme-context";
import { WorkspaceProvider } from "@/contexts/workspace-context";
import { serializeAttachments } from "@/hooks/chat-session/attachments";
import {
	getInitialChatConfig,
	getInitialCloudModel,
} from "@/hooks/chat-session/constants";
import { checkForUpdateAndNotify, useAppUpdate } from "@/hooks/use-app-update";
import { useChatSession } from "@/hooks/use-chat-session";
import { useFeatureFlags } from "@/hooks/use-feature-flags";
import { useHubStartup } from "@/hooks/use-hub-startup";
import { useJobUndo } from "@/hooks/use-job-undo";
import { type NeedsYouItem, useNeedsYou } from "@/hooks/use-needs-you";
import {
	type ProjectSummary,
	type Projects,
	plainError,
	useProjectAttachments,
	useProjects,
} from "@/hooks/use-projects";
import { PromptDraftCache, usePromptDraft } from "@/hooks/use-prompt-draft";
import { useRemoteEnvironmentBootstrap } from "@/hooks/use-remote-environment-bootstrap";
import { useSessionAgents } from "@/hooks/use-session-agents";
import { useSessionHistory } from "@/hooks/use-session-history";
import { toast } from "@/hooks/use-toast";
import { applyAppZoomAction, syncAppFontSize } from "@/lib/app-font-size";
import { syncAppIcon } from "@/lib/app-icon";
import type { ChatSessionConfig } from "@/lib/chat-schema";
import { openPersonalGitHubInstallUrl } from "@/lib/cline-integrations";
import {
	HANDOFF_PROGRESS_LABELS,
	isExpectedHandoffSourceActive,
	parseHandoffCommand,
	validateHandoffAttachments,
} from "@/lib/cloud-handoff";
import {
	createHandoffLifecycle,
	type HandoffLifecycle,
	type HandoffOpenResult,
	type HandoffProgressEventPayload,
} from "@/lib/cloud-handoff-lifecycle";
import {
	type CloudHandoffUiAction,
	type CloudHandoffUiState,
	cloudHandoffUiReducer,
	type HandoffDraft,
} from "@/lib/cloud-handoff-ui-state";
import { cloudRepositoryLabel } from "@/lib/cloud-repositories";
import {
	humanizeCloudSessionError,
	parseCloudSessionError,
} from "@/lib/cloud-session-error";
import {
	createDesktopAppState,
	type DesktopAppLocation,
	type DesktopAppView,
	desktopAppReducer,
} from "@/lib/desktop-app-state";
import {
	desktopClient,
	isTauriAvailable,
	openExternalUrl,
} from "@/lib/desktop-client";
import { watchDesktopNotifications } from "@/lib/desktop-notifications";
import {
	subscribeToDesktopActions,
	watchDesktopTrayStatus,
} from "@/lib/desktop-tray";
import { syncDesktopWindowTitle } from "@/lib/desktop-window-title";
import {
	cloudImageAttachmentError,
	imageAttachmentMediaType,
	isSupportedImageAttachment,
	isUnsupportedImageAttachment,
} from "@/lib/image-attachments";
import {
	areShortcutsSuspended,
	formatAccelerator,
	matchesAccelerator,
	useKeybindings,
} from "@/lib/keybindings";
import { createLatestSuccessfulRequestGate } from "@/lib/latest-successful-request";
import { createLocalEnvironmentSelection } from "@/lib/local-environment-selection";
import { writeExecutionTargetToWindow } from "@/lib/model-selection";
import {
	hasCompletedOnboarding,
	markOnboardingCompleted,
	ONBOARDING_RESET_EVENT,
} from "@/lib/onboarding";
import { requestPromptInputFocus } from "@/lib/prompt-input-focus";
import { isProviderConnected } from "@/lib/provider-connection";
import {
	fetchProviderCatalog,
	readProviderCatalogSnapshot,
	subscribeToProviderCatalogInvalidation,
	writeProviderCatalogSnapshot,
} from "@/lib/provider-model-catalog";
import type {
	RemoteEnvironmentConnectResult,
	RemoteEnvironmentListResult,
	RemoteEnvironmentProfile,
} from "@/lib/remote-environments";
import {
	buildSessionAgentActivity,
	mergeAgentActivity,
} from "@/lib/session-agents";
import {
	type ChangesScope,
	sumChanges,
	useSessionChanges,
} from "@/lib/session-changes";
import {
	getSessionMetadataTitle,
	type SessionHistoryItem,
	type SessionMetadata,
} from "@/lib/session-history";
import { eventEnvironmentId, sessionKey } from "@/lib/session-identity";
import { readImportedFromTool } from "@/lib/session-import";
import { resolveSessionHeaderStatus } from "@/lib/session-status";
import {
	analyseNote,
	fileToAnalyse,
	fileToPolish,
	polishNote,
	prepareAnalyse,
	preparePolish,
} from "@/lib/start-polish";
import {
	clampTerminalPanelHeight,
	readTerminalPanelState,
	type TerminalPanelState,
	writeTerminalPanelState,
} from "@/lib/terminal-panel-state";
import { syncHubAccent, syncHubTheme, watchSystemHubTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
	markCurrentWhatsNewSeen,
	markWhatsNewSeen,
	pendingWhatsNew,
} from "@/lib/whats-new";
import type { WhatsNewRelease } from "@/lib/whats-new-content";
import {
	startsNewThread,
	TASK_WORKTREE_DELETE_WARNING,
} from "@/lib/work-in-selection";
import type { RemoteWorkspaceEnvironment } from "@/lib/workspace-environment";
import { readWorkspacePanelWidth } from "@/lib/workspace-panel";
import {
	filterWorkspacePaths,
	isTaskWorktreePath,
	LOCAL_WORKSPACE_ENVIRONMENT_ID,
	mergeWorkspacePaths,
	normalizeWorkspacePath,
	readWorkspaceSelectionFromWindow,
	workspacePathsFromSessions,
	writeWorkspaceSelectionToWindow,
} from "@/lib/workspace-paths";
import type {
	HandoffResponse,
	PrepareHandoffResult,
} from "../../sidecar/cloud-handoff";
import { SPREADSHEET } from "../../sidecar/documents/shared";

// Lazily loaded views: none of these are needed for the first paint of the
// chat shell, so keeping them out of the entry chunk shortens app startup.
// Each fallback paints the same background as the loaded view so switching
// never flashes.
const viewLoading = () => (
	<div className="flex h-full flex-1 items-center justify-center bg-background">
		<Loader2 className="size-5 animate-spin text-muted-foreground" />
	</div>
);

const SettingsView = dynamic(
	() =>
		import("@/components/views/settings/settings-view").then(
			(module) => module.SettingsView,
		),
	{ loading: viewLoading, ssr: false },
);

const SessionsView = dynamic(
	() =>
		import("@/components/views/sessions/sessions-view").then(
			(module) => module.SessionsView,
		),
	{ loading: viewLoading, ssr: false },
);

// xterm.js is only needed once the panel opens.
const TerminalPanel = dynamic(
	() =>
		import("@/components/terminal-panel").then(
			(module) => module.TerminalPanel,
		),
	{ ssr: false },
);

const OnboardingView = dynamic(
	() =>
		import("@/components/views/onboarding/onboarding-view").then(
			(module) => module.OnboardingView,
		),
	{
		loading: () => <div className="h-full w-full bg-background" />,
		ssr: false,
	},
);

const loadProjectFilesPanel = () =>
	import("@/components/views/chat/project-files-panel");
const loadChangesPanel = () => import("@/components/views/chat/changes-panel");

// Holds a workspace panel's grid cell at its final width while the chunk
// loads; an empty cell would let the composer flow into it for a few frames.
const loadDocumentPanel = () => import("@/components/documents/document-panel");
const workspacePanelLoading = () => (
	<aside
		aria-hidden
		className="col-start-2 row-span-2 row-start-1 border-l border-border bg-background"
		style={{ width: readWorkspacePanelWidth() }}
	/>
);

const ProjectFilesPanel = dynamic(
	() => loadProjectFilesPanel().then((module) => module.ProjectFilesPanel),
	{ loading: workspacePanelLoading, ssr: false },
);

const DocumentPanel = dynamic(
	() => loadDocumentPanel().then((module) => module.DocumentPanel),
	{ loading: workspacePanelLoading, ssr: false },
);
const SheetPanel = dynamic(
	() =>
		import("@/components/documents/sheet-panel").then(
			(module) => module.SheetPanel,
		),
	{ loading: workspacePanelLoading, ssr: false },
);
const FilePanel = dynamic(
	() =>
		import("@/components/documents/file-panel").then(
			(module) => module.FilePanel,
		),
	{ loading: workspacePanelLoading, ssr: false },
);
const PolishOffer = dynamic(
	() =>
		import("@/components/documents/polish-offer").then(
			(module) => module.PolishOffer,
		),
	{ ssr: false },
);
const ChangesPanel = dynamic(
	() => loadChangesPanel().then((module) => module.ChangesPanel),
	{ loading: workspacePanelLoading, ssr: false },
);

function makeThreadId(): string {
	return `thread_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const GIT_BRANCH_REFRESH_INTERVAL_MS = 5_000;
// Over SSH every refresh is a fresh ssh login on the remote host; branch
// switches made through the picker refresh immediately regardless.
const REMOTE_GIT_BRANCH_REFRESH_INTERVAL_MS = 30_000;

type AppLocation = DesktopAppLocation<SettingsSection>;

const LONG_PROVISIONING_THRESHOLD_MS = 60_000;

type CloudProvisioningPhase =
	| "provisioning"
	| "cloning_repo"
	| "agent_starting"
	| "ready"
	| "failed";

function readCloudProvisioningPhase(
	value: unknown,
): CloudProvisioningPhase | undefined {
	return value === "provisioning" ||
		value === "cloning_repo" ||
		value === "agent_starting" ||
		value === "ready" ||
		value === "failed"
		? value
		: undefined;
}

// Git preparation and cloud startup each need their own timeout budget.
const HANDOFF_STAGE_TIMEOUT_MS = 25 * 60_000;

function useCloudProvisioningPhase(
	repoUrl: string | undefined,
	active: boolean,
	phase: CloudProvisioningPhase | undefined,
	startedAt: string | undefined,
): string {
	const repoLabel = cloudRepositoryLabel(repoUrl ?? "");
	const [longRunning, setLongRunning] = useState(false);
	useEffect(() => {
		if (!active) {
			setLongRunning(false);
			return;
		}
		const parsedStartedAt = Date.parse(startedAt ?? "");
		const elapsed = Number.isFinite(parsedStartedAt)
			? Math.max(0, Date.now() - parsedStartedAt)
			: 0;
		if (elapsed >= LONG_PROVISIONING_THRESHOLD_MS) {
			setLongRunning(true);
			return;
		}
		setLongRunning(false);
		const timeout = window.setTimeout(
			() => setLongRunning(true),
			LONG_PROVISIONING_THRESHOLD_MS - elapsed,
		);
		return () => window.clearTimeout(timeout);
	}, [active, startedAt]);
	const label =
		phase === "cloning_repo"
			? repoLabel
				? `Cloning ${repoLabel}`
				: "Cloning your repository"
			: phase === "agent_starting"
				? "Starting the agent"
				: "Starting your workspace";
	return longRunning
		? `${label}... This may take several minutes.`
		: `${label}...`;
}

type OpenSessionOptions = {
	draft?: HandoffDraft;
	environmentId?: string;
	silent?: boolean;
	expectedActiveThreadId?: string;
	/** A reply to send once the conversation is open. */
	reply?: string;
};

/** What Today and a project's page show around the request box. */
type HomeContext = {
	/** Set on a project's page. */
	project?: ProjectSummary;
	projects: Projects;
	needsYou: ReturnType<typeof useNeedsYou>;
	history: Pick<
		ReturnType<typeof useSessionHistory>,
		"threads" | "hasLoadedHistory" | "mayHaveMoreSessions"
	>;
	/** False while another screen covers this one. */
	visible: boolean;
	onLoadOlder: () => void;
	onOpenThread: (threadId: string) => void;
	onOpenItem: (item: NeedsYouItem) => void;
	onCreateProject: () => void;
	onShowProjects: () => void;
	/** Every project's cards, or one project's. */
	onShowBoard: (projectId?: string) => void;
	/** A card's job, sent once its project's page is ready. */
	cardToStart: { projectId: string; prompt: string } | null;
	onCardStarted: () => void;
};

const pickLocalFolder = () =>
	desktopClient.invoke<string | null>("pick_workspace_directory", {
		environmentId: LOCAL_WORKSPACE_ENVIRONMENT_ID,
	});

function CloudProvisioningPane({ phase }: { phase: string }) {
	return (
		<div className="px-6 py-6">
			<div
				aria-live="polite"
				className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"
			>
				<LoaderCircle className="h-4 w-4 animate-spin" />
				<span className="cline-chat-streaming-title">{phase}</span>
			</div>
		</div>
	);
}

function toThreadTitle(options: { title?: string; prompt?: string }): string {
	const preferredTitle = options.title?.trim();
	if (preferredTitle) {
		return preferredTitle.slice(0, 70);
	}
	const line = normalizeTitle(options.prompt).split("\n")[0]?.trim();
	if (line) return line.slice(0, 70);
	return "New session";
}

// A reload discards every terminal tab, so shells from the previous page
// load are unreachable. Memoized per page load: Activity re-runs App's effects
// on a backend reconnect, when the live tabs still own their shells. The
// terminal is only offered once this resolves, so a restored panel's new
// shell cannot be caught by the reap.
let terminalReap: Promise<void> | null = null;
function reapOrphanedTerminals(): Promise<void> {
	terminalReap ??= import("@/lib/native-bridge")
		.then(({ invoke }) => invoke("terminal_kill_all"))
		.then(
			() => undefined,
			() => undefined,
		);
	return terminalReap;
}

export default function Home() {
	const startup = useHubStartup();
	const hubReady =
		startup.transport === "connected" && startup.hub.state === "ready";
	// Mount the app once the Hub is first ready, then hide it with Activity
	// whenever the Hub is not ready. Hidden Activity content keeps its state
	// (open conversations) but unmounts effects, so its dialogs, including
	// portaled ones, release focus traps and body pointer-events.
	const [loaded, setLoaded] = useState(false);
	useEffect(() => {
		if (hubReady) setLoaded(true);
	}, [hubReady]);
	return (
		<NimbleThemeProvider>
			<NimbleScreenProvider>
				<NimbleBackdrop />
				<div className="relative z-[1] flex h-full min-h-0 flex-col">
					{loaded ? (
						<Activity mode={hubReady ? "visible" : "hidden"}>
							<App />
						</Activity>
					) : null}
					{hubReady ? null : <HubStartupScreen {...startup} />}
					{/* Outside the gate: the startup mismatch check can fire before App mounts. */}
					<HubUpdateRequiredDialog />
				</div>
			</NimbleScreenProvider>
		</NimbleThemeProvider>
	);
}

function App() {
	const [initialThreadId] = useState(makeThreadId);
	// Outlive keyed chat panes without re-rendering the app on every keystroke.
	const { current: promptDrafts } = useRef(new PromptDraftCache());
	const [appState, dispatchApp] = useReducer(
		desktopAppReducer<SettingsSection>,
		initialThreadId,
		(threadId) =>
			createDesktopAppState(
				threadId,
				"General",
				LOCAL_WORKSPACE_ENVIRONMENT_ID,
			),
	);
	const [handoffUiState, dispatchHandoffUi] = useReducer(
		cloudHandoffUiReducer,
		{},
	);
	const [gitConfirmation, setGitConfirmation] =
		useState<HandoffGitPreview | null>(null);
	const gitDecisionRef = useRef<((approved: boolean) => void) | null>(null);
	const confirmHandoffGit = useCallback(
		(plan: HandoffGitPreview) =>
			new Promise<boolean>((resolve) => {
				gitDecisionRef.current?.(false);
				gitDecisionRef.current = resolve;
				setGitConfirmation(plan);
			}),
		[],
	);
	const finishGitConfirmation = useCallback((approved: boolean) => {
		const resolve = gitDecisionRef.current;
		gitDecisionRef.current = null;
		setGitConfirmation(null);
		resolve?.(approved);
	}, []);
	// Starts false on both server and first client render (hydration-safe);
	// the effect below reads the persisted state right after mount.
	const [showOnboarding, setShowOnboarding] = useState(false);
	const [whatsNew, setWhatsNew] = useState<WhatsNewRelease | null>(null);
	// Skip the connectors spotlight once connectors are turned off.
	const connectorsRemoved = !useFeatureFlags().capabilities.canUseConnectors;
	const [commandBarOpen, setCommandBarOpen] = useState(false);
	const [historyOpen, setHistoryOpen] = useState(false);
	const [exportDiagnosticsOpen, setExportDiagnosticsOpen] = useState(false);
	// The terminal panel is app-level so it stays open across session
	// switches; the PTY needs the native shell, so browser mode never offers it.
	const [terminalAvailable, setTerminalAvailable] = useState(false);
	const [terminalPanel, setTerminalPanel] = useState<TerminalPanelState>({
		open: false,
		height: 280,
	});
	useEffect(() => {
		if (isTauriAvailable()) {
			void reapOrphanedTerminals().then(() => setTerminalAvailable(true));
		}
		const stored = readTerminalPanelState();
		setTerminalPanel({
			...stored,
			height: clampTerminalPanelHeight(stored.height, window.innerHeight),
		});
	}, []);
	const updateTerminalPanel = useCallback(
		(patch: Partial<TerminalPanelState>) => {
			setTerminalPanel((current) => {
				const next = { ...current, ...patch };
				writeTerminalPanelState(next);
				return next;
			});
		},
		[],
	);
	const handleToggleTerminal = useCallback(() => {
		setTerminalPanel((current) => {
			const next = { ...current, open: !current.open };
			writeTerminalPanelState(next);
			if (!next.open) requestPromptInputFocus();
			return next;
		});
	}, []);
	const handleCloseTerminal = useCallback(() => {
		updateTerminalPanel({ open: false });
		requestPromptInputFocus();
	}, [updateTerminalPanel]);
	const handleTerminalHeightChange = useCallback(
		(height: number) => {
			updateTerminalPanel({
				height: clampTerminalPanelHeight(height, window.innerHeight),
			});
		},
		[updateTerminalPanel],
	);
	// Shared by the sidebar search icon and the Cmd/Ctrl+P shortcut.
	const handleOpenCommandBar = useCallback(() => setCommandBarOpen(true), []);
	// "welcome" for the full first-run flow; "connect" when re-entered from
	// the in-app "connect a model" notice, which should land directly on the
	// provider setup step.
	const [onboardingInitialStep, setOnboardingInitialStep] =
		useState<OnboardingStep>("welcome");
	const environmentSelectionRevision = useRef(0);
	const localEnvironmentSelection = useMemo(
		createLocalEnvironmentSelection,
		[],
	);
	const [activeRemoteEnvironment, setActiveRemoteEnvironment] =
		useState<RemoteWorkspaceEnvironment | null>(null);
	const [remoteEnvironmentProfiles, setRemoteEnvironmentProfiles] = useState<
		RemoteEnvironmentProfile[]
	>([]);
	const [
		remoteEnvironmentProfilesLoading,
		setRemoteEnvironmentProfilesLoading,
	] = useState(true);
	const [remoteDirectoryPicker, setRemoteDirectoryPicker] =
		useState<RemoteWorkspaceEnvironment | null>(null);
	const remoteDirectoryPickerResolverRef = useRef<
		((path: string | null) => void) | null
	>(null);
	const selectLocalDraftWhenChatVisibleRef = useRef(false);
	const { navigation, threads } = appState;
	const threadsRef = useRef(threads);
	threadsRef.current = threads;
	useEffect(() => {
		const threadIds = new Set(threads.map((thread) => thread.id));
		for (const threadId of promptDrafts.keys()) {
			if (!threadIds.has(threadId)) promptDrafts.delete(threadId);
		}
	}, [promptDrafts, threads]);
	const { activeThreadId, settingsSection, view } = navigation.current;
	const activeEnvironmentId =
		activeRemoteEnvironment?.id ?? LOCAL_WORKSPACE_ENVIRONMENT_ID;

	const navigate = useCallback((destination: AppLocation) => {
		dispatchApp({ type: "navigate", destination });
	}, []);
	const navigateWith = useCallback(
		(destination: Partial<AppLocation>) => {
			navigate({ ...navigation.current, ...destination });
		},
		[navigate, navigation.current],
	);
	const handleNavigateBack = useCallback(() => {
		dispatchApp({ type: "back" });
	}, []);
	const handleNavigateForward = useCallback(() => {
		dispatchApp({ type: "forward" });
	}, []);

	useAppUpdate();

	useEffect(() => {
		const onboarded = hasCompletedOnboarding();
		setShowOnboarding(!onboarded);
		// Returning users get the catch-up once; first-run users see onboarding
		// instead, and completing it marks the catch-up as seen.
		if (onboarded) {
			setWhatsNew(pendingWhatsNew());
		}
		const handleReset = () => setShowOnboarding(true);
		window.addEventListener(ONBOARDING_RESET_EVENT, handleReset);
		return () =>
			window.removeEventListener(ONBOARDING_RESET_EVENT, handleReset);
	}, []);

	useEffect(() => {
		syncHubTheme();
		syncHubAccent();
		syncAppFontSize();
		return watchSystemHubTheme();
	}, []);

	useEffect(() => {
		// The native app icon reverts to the bundled icon every launch; re-apply
		// the user's choice once the shell is up.
		void syncAppIcon();
	}, []);

	useEffect(() => {
		void syncDesktopWindowTitle();
	}, []);

	useRemoteEnvironmentBootstrap(
		environmentSelectionRevision,
		useCallback(
			(
				remoteEnvironment: RemoteWorkspaceEnvironment | null,
				isFirstLoad: boolean,
			) => {
				setActiveRemoteEnvironment(remoteEnvironment);
				// Later loads follow a reconnect; a new draft would replace the
				// conversation that is still open.
				if (isFirstLoad && remoteEnvironment) {
					dispatchApp({
						type: "select-environment-draft",
						threadId: makeThreadId(),
						environmentId: remoteEnvironment.id,
					});
				}
			},
			[],
		),
	);

	useEffect(() => {
		if (view !== "chat") return;
		let revision = 0;
		const refresh = () => {
			const requestRevision = ++revision;
			setRemoteEnvironmentProfilesLoading(true);
			void desktopClient
				.invoke<RemoteEnvironmentListResult>("list_remote_environments")
				.then((result) => {
					if (requestRevision === revision)
						setRemoteEnvironmentProfiles(result.profiles);
				})
				.catch(() => {
					// The Settings > Remote surface owns profile-management errors.
				})
				.finally(() => {
					if (requestRevision === revision)
						setRemoteEnvironmentProfilesLoading(false);
				});
		};
		const unsubscribe = desktopClient.subscribe(
			"remote_environment_profiles_changed",
			refresh,
		);
		refresh();
		return () => {
			++revision;
			unsubscribe();
		};
	}, [view]);

	useEffect(
		() => () => {
			remoteDirectoryPickerResolverRef.current?.(null);
			remoteDirectoryPickerResolverRef.current = null;
		},
		[],
	);

	useEffect(() => watchDesktopTrayStatus(), []);
	useEffect(() => watchDesktopNotifications(), []);

	const createThreadForEnvironment = useCallback((environmentId: string) => {
		dispatchApp({
			type: "new-thread",
			threadId: makeThreadId(),
			environmentId,
		});
		requestPromptInputFocus();
	}, []);
	const handleNewThread = useCallback(() => {
		createThreadForEnvironment(activeEnvironmentId);
	}, [activeEnvironmentId, createThreadForEnvironment]);
	const selectEnvironmentDraft = useCallback(
		(environmentId: string, projectId?: string) => {
			dispatchApp({
				type: "select-environment-draft",
				environmentId,
				threadId: makeThreadId(),
				projectId,
			});
		},
		[],
	);
	const handleSelectEnvironment = useCallback(
		async (environmentId: string) => {
			environmentSelectionRevision.current += 1;
			if (environmentId === activeRemoteEnvironment?.id) {
				// Already connected (e.g. after navigating Back to a local draft);
				// reconnecting would tear down and rebuild the remote runtime.
				selectEnvironmentDraft(environmentId);
				return;
			}
			try {
				if (environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID) {
					await localEnvironmentSelection.select(
						async () => {
							if (activeRemoteEnvironment) {
								await desktopClient.invoke(
									"disconnect_remote_environment",
									{ id: activeRemoteEnvironment.id },
									{ timeoutMs: null },
								);
							}
						},
						() => {
							setActiveRemoteEnvironment(null);
							selectEnvironmentDraft(LOCAL_WORKSPACE_ENVIRONMENT_ID);
						},
					);
					return;
				}

				const result =
					await desktopClient.invoke<RemoteEnvironmentConnectResult>(
						"connect_remote_environment",
						{ id: environmentId },
						{ timeoutMs: null },
					);
				const connectedEnvironmentId = result.environmentId.trim();
				const homeDir = result.homeDir.trim() || result.workspaceRoot.trim();
				if (
					connectedEnvironmentId !== environmentId ||
					result.activeEnvironmentId !== connectedEnvironmentId ||
					result.activeProfileId !== connectedEnvironmentId ||
					!homeDir
				) {
					throw new Error(
						"The SSH host connected without a valid environment identity or home directory.",
					);
				}

				const storedWorkspace = readWorkspaceSelectionFromWindow(
					connectedEnvironmentId,
				);
				if (!storedWorkspace.lastWorkspace) {
					writeWorkspaceSelectionToWindow(connectedEnvironmentId, {
						...storedWorkspace,
						lastWorkspace: homeDir,
					});
				}
				setActiveRemoteEnvironment({
					id: connectedEnvironmentId,
					homeDir,
				});
				selectEnvironmentDraft(connectedEnvironmentId);
			} catch (error) {
				toast({
					title:
						environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID
							? "Unable to switch to Local"
							: "Unable to connect to SSH host",
					description: error instanceof Error ? error.message : String(error),
					variant: "destructive",
				});
				throw error;
			}
		},
		[
			activeRemoteEnvironment,
			localEnvironmentSelection,
			selectEnvironmentDraft,
		],
	);
	const pickRemoteWorkspaceDirectory = useCallback(
		(environment: RemoteWorkspaceEnvironment): Promise<string | null> => {
			remoteDirectoryPickerResolverRef.current?.(null);
			return new Promise((resolve) => {
				remoteDirectoryPickerResolverRef.current = resolve;
				setRemoteDirectoryPicker(environment);
			});
		},
		[],
	);
	const completeRemoteDirectoryPicker = useCallback((path: string | null) => {
		const resolve = remoteDirectoryPickerResolverRef.current;
		remoteDirectoryPickerResolverRef.current = null;
		setRemoteDirectoryPicker(null);
		resolve?.(path);
	}, []);

	useEffect(
		() =>
			desktopClient.subscribe("remote_environment_changed", (payload) => {
				if (!payload || typeof payload !== "object") return;
				const event = payload as {
					status?: unknown;
					environmentId?: unknown;
					homeDir?: unknown;
					workspaceRoot?: unknown;
				};
				if (
					event.status === "connected" &&
					typeof event.environmentId === "string" &&
					typeof event.homeDir === "string"
				) {
					environmentSelectionRevision.current += 1;
					selectLocalDraftWhenChatVisibleRef.current = false;
					setActiveRemoteEnvironment({
						id: event.environmentId,
						homeDir: event.homeDir,
					});
				}
				if (event.status === "disconnected") {
					environmentSelectionRevision.current += 1;
					completeRemoteDirectoryPicker(null);
					setActiveRemoteEnvironment(null);
					localEnvironmentSelection.onDisconnected(() => {
						if (view === "chat") {
							selectEnvironmentDraft(LOCAL_WORKSPACE_ENVIRONMENT_ID);
						} else {
							selectLocalDraftWhenChatVisibleRef.current = true;
						}
					});
				}
			}),
		[
			completeRemoteDirectoryPicker,
			localEnvironmentSelection,
			selectEnvironmentDraft,
			view,
		],
	);

	useEffect(() => {
		if (view !== "chat" || !selectLocalDraftWhenChatVisibleRef.current) {
			return;
		}
		selectLocalDraftWhenChatVisibleRef.current = false;
		selectEnvironmentDraft(LOCAL_WORKSPACE_ENVIRONMENT_ID);
	}, [selectEnvironmentDraft, view]);

	const completeOnboarding = useCallback(() => {
		markOnboardingCompleted();
		markCurrentWhatsNewSeen();
		setShowOnboarding(false);
		setOnboardingInitialStep("welcome");
		// A fresh thread remounts the chat pane so it picks up credentials and
		// the provider/model selection configured during onboarding.
		handleNewThread();
	}, [handleNewThread]);

	const handleOpenSetup = useCallback(() => {
		setOnboardingInitialStep("connect");
		setShowOnboarding(true);
	}, []);

	const handleOpenSession = useCallback(
		async (
			session: SessionHistoryItem,
			initialPromptDraft?: string,
			initialAttachments?: File[],
			sendInitialPrompt?: boolean,
		): Promise<HandoffOpenResult> => {
			if (initialAttachments) {
				const thread = threadsRef.current.find(
					(item) =>
						item.environmentId === session.environmentId &&
						(item.sessionId === session.sessionId ||
							item.historySession?.sessionId === session.sessionId),
				);
				const draft = thread && promptDrafts.get(thread.id);
				if (draft && (draft.text.trim() || draft.attachments.length)) {
					toast({
						title: "Your cloud draft is unchanged",
						description:
							"Send or clear it before restoring the handoff prompt.",
					});
					return { opened: false };
				}
			}
			dispatchApp({
				type: "open-session",
				session,
				environmentId: session.environmentId,
				initialPromptDraft,
				sendInitialPrompt,
				initialAttachments,
			});
			return { opened: true };
		},
		[promptDrafts],
	);

	const handleDeleteSession = useCallback(
		(
			deletedSessionId: string,
			deletedThreadId?: string,
			environmentId = LOCAL_WORKSPACE_ENVIRONMENT_ID,
		) => {
			dispatchApp({
				type: "delete-session",
				environmentId,
				deletedSessionId,
				deletedThreadId,
				fallbackThreadId: makeThreadId(),
				fallbackEnvironmentId: activeEnvironmentId,
			});
		},
		[activeEnvironmentId],
	);

	const handleUpdateSessionMetadata = useCallback(
		(
			sessionId: string,
			metadata: SessionMetadata,
			environmentId = LOCAL_WORKSPACE_ENVIRONMENT_ID,
		) => {
			dispatchApp({
				type: "update-session-metadata",
				sessionId,
				metadata,
				environmentId,
			});
		},
		[],
	);

	useEffect(() => {
		return desktopClient.subscribe("session_deleted", (payload) => {
			if (!payload || typeof payload !== "object") {
				return;
			}
			const sessionId =
				typeof (payload as { sessionId?: unknown }).sessionId === "string"
					? (payload as { sessionId: string }).sessionId.trim()
					: "";
			if (!sessionId) {
				return;
			}
			handleDeleteSession(sessionId, undefined, eventEnvironmentId(payload));
		});
	}, [handleDeleteSession]);

	const activeThread =
		threads.find((thread) => thread.id === activeThreadId) ?? threads[0];
	// Screen identity for the backdrop drift and screen transition: moving
	// between chat / welcome / sessions / settings (or between sessions)
	// replays the motion; in-screen state changes do not.
	const nimbleScreenKey = showOnboarding
		? "onboarding"
		: view === "settings"
			? "settings"
			: view === "sessions" || view === "projects" || view === "board"
				? view
				: activeThread?.historySession || activeThread?.hasStarted
					? `chat:${activeThread.id}`
					: activeThread?.projectId
						? `project:${activeThread.projectId}`
						: "chat:welcome";
	useReportNimbleScreen(nimbleScreenKey);
	// A thread opened from history carries its session record; one started
	// fresh in the app only has the runtime session id bound by thread-started.
	// Both must resolve so the sidebar highlights a session begun in the app.
	const activeHistorySessionId = activeThread?.historySession
		? sessionKey(activeThread.historySession)
		: activeThread?.sessionId
			? sessionKey({
					sessionId: activeThread.sessionId,
					environmentId: activeThread.environmentId,
				})
			: null;
	const activeLocationRef = useRef(appState.navigation.current);
	activeLocationRef.current = appState.navigation.current;
	const handleHome = useCallback(() => {
		selectEnvironmentDraft(activeEnvironmentId);
		requestPromptInputFocus();
	}, [activeEnvironmentId, selectEnvironmentDraft]);
	const projects = useProjects();
	const [creatingProject, setCreatingProject] = useState(false);
	const [boardProject, setBoardProject] = useState<string>();
	const [cardToStart, setCardToStart] =
		useState<HomeContext["cardToStart"]>(null);
	const clearCardToStart = useCallback(() => setCardToStart(null), []);
	const openProject = useCallback(
		(projectId: string) => {
			// Projects are folders on this computer.
			selectEnvironmentDraft(LOCAL_WORKSPACE_ENVIRONMENT_ID, projectId);
			requestPromptInputFocus();
		},
		[selectEnvironmentDraft],
	);
	const handleViewChange = useCallback(
		(nextView: DesktopAppView) => {
			navigateWith({ view: nextView });
		},
		[navigateWith],
	);
	// The sidebar's New row reads as selected while the fresh, not-yet-started
	// task page is showing; once the task starts the session row takes over.
	const newTaskActive =
		view === "chat" &&
		activeThread !== undefined &&
		!activeThread.hasStarted &&
		!activeThread.historySession;
	const activeProject =
		newTaskActive && activeThread.projectId
			? projects.projects.find(({ id }) => id === activeThread.projectId)
			: undefined;
	// Going back can lead to a project that has been removed since.
	const projectGone =
		newTaskActive &&
		Boolean(activeThread.projectId) &&
		!activeProject &&
		!projects.isLoading &&
		!projects.error;
	useEffect(() => {
		if (projectGone) navigateWith({ view: "projects" });
	}, [navigateWith, projectGone]);
	const handleSettingsSectionChange = useCallback(
		(section: SettingsSection) => {
			navigateWith({ settingsSection: section, view: "settings" });
		},
		[navigateWith],
	);
	// App shortcuts come from keybindings.json (Settings → Keybindings).
	const keybindings = useKeybindings();
	useEffect(() => {
		const handleKeyDown = (event: KeyboardEvent) => {
			if (showOnboarding || areShortcutsSuspended()) {
				return;
			}
			if (matchesAccelerator(event, keybindings["new-session"].key)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				handleNewThread();
			} else if (matchesAccelerator(event, keybindings["command-bar"].key)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				setCommandBarOpen((current) => !current);
			} else if (matchesAccelerator(event, keybindings["open-settings"].key)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				handleViewChange("settings");
			} else if (
				terminalAvailable &&
				matchesAccelerator(event, keybindings["toggle-terminal"].key)
			) {
				// Capture phase, so this also wins while focus is inside xterm.
				event.preventDefault();
				event.stopImmediatePropagation();
				handleToggleTerminal();
			}
		};
		// Consume app shortcuts before React's local input handlers can act on
		// the same event (for example, Mod+Enter submitting a prompt).
		window.addEventListener("keydown", handleKeyDown, true);
		return () => window.removeEventListener("keydown", handleKeyDown, true);
	}, [
		handleNewThread,
		handleToggleTerminal,
		handleViewChange,
		keybindings,
		showOnboarding,
		terminalAvailable,
	]);
	const handleThreadStarted = useCallback(
		(threadId: string, sessionId?: string) => {
			dispatchApp({ type: "thread-started", threadId, sessionId });
		},
		[],
	);
	const handleInitialPromptDraftConsumed = useCallback((threadId: string) => {
		dispatchApp({ type: "consume-initial-prompt-draft", threadId });
	}, []);
	const sessionHistory = useSessionHistory({
		activeSessionId: activeHistorySessionId,
		onDeleteSession: (sessionId, environmentId) =>
			handleDeleteSession(sessionId, undefined, environmentId),
		onOpenSession: handleOpenSession,
		onUpdateSessionMetadata: handleUpdateSessionMetadata,
	});
	const sessionHistoryRef = useRef(sessionHistory.sessions);
	useEffect(() => {
		sessionHistoryRef.current = sessionHistory.sessions;
	}, [sessionHistory.sessions]);
	const handleOpenSessionById = useCallback(
		async (
			sessionId: string,
			options: OpenSessionOptions = {},
		): Promise<HandoffOpenResult | undefined> => {
			const environmentId = options.environmentId;
			if (
				!isExpectedHandoffSourceActive(
					options.expectedActiveThreadId,
					activeLocationRef.current.activeThreadId,
					activeLocationRef.current.view,
				)
			) {
				return undefined;
			}
			const cachedSession = sessionHistoryRef.current.find(
				(session) =>
					session.sessionId === sessionId &&
					session.environmentId ===
						(environmentId ?? LOCAL_WORKSPACE_ENVIRONMENT_ID),
			);
			if (cachedSession) {
				return await handleOpenSession(
					cachedSession,
					options.reply ?? options.draft?.text,
					options.draft?.attachments,
					options.reply !== undefined,
				);
			}
			try {
				const session = await desktopClient.invoke<SessionHistoryItem | null>(
					"get_discovered_session",
					{
						environmentId: environmentId ?? LOCAL_WORKSPACE_ENVIRONMENT_ID,
						sessionId: sessionId,
					},
				);
				if (!session) {
					throw new Error("That conversation is no longer available.");
				}
				if (
					!isExpectedHandoffSourceActive(
						options.expectedActiveThreadId,
						activeLocationRef.current.activeThreadId,
						activeLocationRef.current.view,
					)
				) {
					return undefined;
				}
				if (
					environmentId !== undefined &&
					session.environmentId !== environmentId
				) {
					throw new Error(
						`The session belongs to environment ${session.environmentId}, not ${environmentId}.`,
					);
				}
				return await handleOpenSession(
					session,
					options.reply ?? options.draft?.text,
					options.draft?.attachments,
					options.reply !== undefined,
				);
			} catch (error) {
				if (!options.silent) {
					toast({
						title: "Could not open the conversation",
						description: humanizeCloudSessionError(
							error instanceof Error ? error.message : String(error),
						),
						variant: "destructive",
					});
				}
				return { opened: false };
			}
		},
		[handleOpenSession],
	);
	const openSessionFromNavigation = useCallback(
		async (sessionId: string) => {
			await handleOpenSessionById(sessionId);
		},
		[handleOpenSessionById],
	);
	const continueEarlier = useCallback(
		async (item: NeedsYouItem, message: string) => {
			const result = await handleOpenSessionById(item.sessionId, {
				environmentId: item.environmentId,
				reply: message,
				silent: true,
			});
			if (!result?.opened)
				throw new Error("That conversation could not be opened.");
		},
		[handleOpenSessionById],
	);
	const needsYou = useNeedsYou({ onContinue: continueEarlier });
	const home: HomeContext = {
		project: activeProject,
		projects,
		needsYou,
		history: sessionHistory,
		visible: view === "chat",
		onLoadOlder: () => void sessionHistory.loadOlderSessions(),
		onOpenThread: sessionHistory.openThread,
		onOpenItem: (item) =>
			void handleOpenSessionById(item.sessionId, {
				environmentId: item.environmentId,
			}),
		onCreateProject: () => setCreatingProject(true),
		onShowProjects: () => handleViewChange("projects"),
		onShowBoard: (projectId) => {
			setBoardProject(projectId);
			handleViewChange("board");
		},
		cardToStart,
		onCardStarted: clearCardToStart,
	};
	// A card not yet sent is dropped on leaving, so it cannot go off later.
	const cardPageLeft =
		cardToStart !== null &&
		(view !== "chat" || activeThread?.projectId !== cardToStart.projectId);
	useEffect(() => {
		if (cardPageLeft) clearCardToStart();
	}, [cardPageLeft, clearCardToStart]);
	const startCard = (project: ProjectSummary, prompt: string) => {
		openProject(project.id);
		setCardToStart({ projectId: project.id, prompt });
	};
	const handoffLifecycleRef = useRef<HandoffLifecycle | null>(null);
	if (handoffLifecycleRef.current === null) {
		handoffLifecycleRef.current = createHandoffLifecycle({
			dispatch: dispatchHandoffUi,
			isSourceVisible: (sourceSessionId) => {
				const location = activeLocationRef.current;
				const thread =
					threadsRef.current.find(
						(thread) => thread.id === location.activeThreadId,
					) ?? threadsRef.current[0];
				return (
					location.view === "chat" &&
					thread?.environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID &&
					(thread.sessionId ?? thread.historySession?.sessionId) ===
						sourceSessionId
				);
			},
			dismissConfirmation: () => finishGitConfirmation(false),
			toast: ({ connectUrl, ...toastFields }) =>
				toast({
					...toastFields,
					action: connectUrl ? (
						<ToastAction
							altText="Connect GitHub"
							onClick={() => void openExternalUrl(connectUrl)}
						>
							Connect GitHub
						</ToastAction>
					) : undefined,
				}),
		});
	}
	const handoffLifecycle = handoffLifecycleRef.current;
	useEffect(
		() =>
			desktopClient.subscribe("cloud_sessions_changed", () => {
				handoffLifecycle.reset();
			}),
		[handoffLifecycle],
	);
	useEffect(
		() =>
			desktopClient.subscribe("cloud_handoff_progress", (payload) => {
				if (!payload || typeof payload !== "object") return;
				const progress = payload as Partial<HandoffProgressEventPayload>;
				const { sourceSessionId, phase } = progress;
				if (
					!sourceSessionId?.trim() ||
					!phase ||
					!(phase in HANDOFF_PROGRESS_LABELS)
				) {
					return;
				}
				void handoffLifecycle.onEvent({
					...progress,
					sourceSessionId,
					phase,
				});
			}),
		[handoffLifecycle],
	);
	useEffect(
		() =>
			subscribeToDesktopActions((action) => {
				switch (action.type) {
					case "new-session":
						handleNewThread();
						break;
					case "open-settings":
						handleViewChange("settings");
						break;
					case "open-keybindings":
						handleSettingsSectionChange("Keybindings");
						break;
					case "open-session":
						void handleOpenSessionById(action.sessionId);
						break;
					case "export-diagnostics":
						setExportDiagnosticsOpen(true);
						break;
					case "check-for-updates":
						void checkForUpdateAndNotify();
						break;
					case "zoom-in":
					case "zoom-out":
					case "zoom-reset":
						applyAppZoomAction(action.type);
						break;
				}
			}),
		[
			handleNewThread,
			handleOpenSessionById,
			handleSettingsSectionChange,
			handleViewChange,
		],
	);

	const historyWorkspacePaths = useMemo(
		() =>
			workspacePathsFromSessions(
				sessionHistory.sessions,
				activeThread?.environmentId ?? activeEnvironmentId,
			),
		[activeEnvironmentId, activeThread?.environmentId, sessionHistory.sessions],
	);
	// A child agent session names its parent, but only the history list knows the
	// parent's title — resolve it here so the chat header can point back to it.
	const activeParentSession = useMemo(() => {
		const parentSessionId =
			activeThread?.historySession?.parentSessionId?.trim();
		if (!parentSessionId) {
			return undefined;
		}
		const title = sessionHistory.threads.find(
			(thread) =>
				thread.id ===
				sessionKey({
					sessionId: parentSessionId,
					environmentId: activeThread.environmentId,
				}),
		)?.title;
		return { sessionId: parentSessionId, title };
	}, [
		activeThread?.historySession?.parentSessionId,
		activeThread?.environmentId,
		sessionHistory.threads,
	]);

	return (
		<AccountProvider>
			<SidebarProvider
				// Settings keeps its section list in the drawer.
				onOpenChange={setHistoryOpen}
				open={historyOpen || view === "settings"}
			>
				<WindowTitleBarProvider
					contentEnabled={!showOnboarding && view === "chat"}
				>
					<div
						aria-hidden={showOnboarding ? true : undefined}
						className="flex h-screen w-full overflow-hidden text-foreground"
						// The onboarding overlay is opaque and sits on top of the whole
						// shell; hiding the shell keeps its aurora + animations from
						// being composited every frame underneath while it still mounts
						// and loads (providers, history, transport) in the background.
						// `inert` additionally keeps the covered controls out of the
						// keyboard tab order and assistive tech while it is hidden.
						inert={showOnboarding ? true : undefined}
						style={showOnboarding ? { visibility: "hidden" } : undefined}
					>
						<Sidebar className="border-r-0" collapsible="offcanvas">
							<HistoryDrawer>
								<AgentSidebar
									activeSessionId={activeHistorySessionId}
									newTaskActive={newTaskActive}
									onHome={handleHome}
									onNavigateBack={handleNavigateBack}
									onNavigateForward={handleNavigateForward}
									onOpenSearch={handleOpenCommandBar}
									onSettingsSectionChange={handleSettingsSectionChange}
									sessionHistory={sessionHistory}
									setView={handleViewChange}
									settingsSection={settingsSection}
									view={view}
									canNavigateBack={navigation.back.length > 0}
									canNavigateForward={navigation.forward.length > 0}
								/>
							</HistoryDrawer>
							<SidebarRail />
						</Sidebar>
						<SidebarInset className="min-h-0 min-w-0 overflow-hidden bg-transparent">
							<NimbleTopBar
								current={
									view === "projects" ||
									(newTaskActive && activeThread.projectId)
										? "projects"
										: view === "board"
											? "board"
											: newTaskActive
												? "today"
												: undefined
								}
								waiting={needsYou.items.length}
								onHome={handleHome}
								onViewChange={(next) =>
									next === "board" ? home.onShowBoard() : handleViewChange(next)
								}
								view={view}
							/>
							<div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
								<NimbleScreen className="flex-1" screenKey={nimbleScreenKey}>
									{view === "sessions" ? (
										<SessionsView
											activeSessionId={activeHistorySessionId}
											history={sessionHistory}
										/>
									) : activeThread ? (
										<div
											// Covered, not unmounted: a running conversation goes on.
											aria-hidden={view === "chat" ? undefined : true}
											className={cn(
												"flex min-h-0 flex-1 flex-col",
												view !== "chat" && "invisible",
											)}
											inert={view !== "chat"}
										>
											<ChatThreadPane
												key={`${activeThread.id}:${activeThread.environmentId}`}
												home={home}
												projectId={activeThread.projectId}
												sendInitialPrompt={activeThread.sendInitialPrompt}
												stageNoticeVisible={view === "chat" && !showOnboarding}
												handoffUiState={handoffUiState}
												onHandoffUiAction={dispatchHandoffUi}
												environmentId={activeThread.environmentId}
												environmentProfiles={remoteEnvironmentProfiles}
												environmentProfilesLoading={
													remoteEnvironmentProfilesLoading
												}
												onAddSshHost={() =>
													handleSettingsSectionChange("Remote")
												}
												onPickRemoteWorkspaceDirectory={
													pickRemoteWorkspaceDirectory
												}
												onSelectEnvironment={handleSelectEnvironment}
												remoteEnvironment={
													activeRemoteEnvironment?.id ===
													activeThread.environmentId
														? activeRemoteEnvironment
														: null
												}
												historySession={activeThread.historySession}
												liveHistorySession={
													activeHistorySessionId
														? sessionHistory.sessionById.get(
																activeHistorySessionId,
															)
														: undefined
												}
												initialAttachments={activeThread.initialAttachments}
												initialPromptDraft={activeThread.initialPromptDraft}
												handoffLifecycle={handoffLifecycle}
												confirmHandoffGit={confirmHandoffGit}
												promptDrafts={promptDrafts}
												knownWorkspacePaths={historyWorkspacePaths}
												onInitialPromptDraftConsumed={
													handleInitialPromptDraftConsumed
												}
												onUpdateSessionMetadata={(sessionId, metadata) =>
													handleUpdateSessionMetadata(
														sessionId,
														metadata,
														activeThread.environmentId,
													)
												}
												threadId={activeThread.id}
												onDeleteSession={(sessionId, threadId) =>
													handleDeleteSession(
														sessionId,
														threadId,
														activeThread.environmentId,
													)
												}
												onNewThread={handleNewThread}
												onOpenSession={handleOpenSession}
												onOpenSessionById={handleOpenSessionById}
												onOpenSetup={handleOpenSetup}
												onOpenModelSettings={() =>
													handleSettingsSectionChange("Providers")
												}
												onOpenLocalModels={() =>
													handleSettingsSectionChange("Local Models")
												}
												onOpenAccountSettings={() =>
													handleSettingsSectionChange("Account")
												}
												parentSession={activeParentSession}
												onThreadStarted={handleThreadStarted}
												terminal={
													terminalAvailable
														? {
																open: terminalPanel.open,
																height: terminalPanel.height,
																shortcut: keybindings["toggle-terminal"].key
																	? formatAccelerator(
																			keybindings["toggle-terminal"].key,
																		)
																	: undefined,
																onToggle: handleToggleTerminal,
																onClose: handleCloseTerminal,
																onHeightChange: handleTerminalHeightChange,
															}
														: undefined
												}
											/>
										</div>
									) : null}
									{view === "board" ? (
										<div className="absolute inset-0 z-20 overflow-y-auto">
											<BoardScreen
												items={needsYou.items}
												onOpen={(sessionId) =>
													void handleOpenSessionById(sessionId, {
														environmentId: LOCAL_WORKSPACE_ENVIRONMENT_ID,
													})
												}
												onOverview={openProject}
												onPickFolder={pickLocalFolder}
												onShowProjects={() => handleViewChange("projects")}
												onStart={startCard}
												projectId={boardProject}
												projects={projects}
											/>
										</div>
									) : null}
									{view === "projects" ? (
										<div className="absolute inset-0 z-20 overflow-y-auto">
											<ProjectsView
												error={projects.error}
												historyComplete={
													sessionHistory.hasLoadedHistory &&
													!sessionHistory.mayHaveMoreSessions
												}
												isLoading={projects.isLoading}
												items={needsYou.items}
												onCreate={() => setCreatingProject(true)}
												onOpen={openProject}
												projects={projects.projects}
												threads={sessionHistory.threads}
											/>
										</div>
									) : null}
									{view === "settings" ? (
										<div className="absolute inset-0 z-30 bg-background text-foreground">
											<SettingsView
												onExportDiagnostics={() =>
													setExportDiagnosticsOpen(true)
												}
												onNavigateSection={handleSettingsSectionChange}
												onOpenSession={openSessionFromNavigation}
												section={settingsSection}
											/>
										</div>
									) : null}
									{view !== "settings" ? (
										<div aria-hidden="true" className="n-edge" />
									) : null}
								</NimbleScreen>
							</div>
						</SidebarInset>
					</div>
					{showOnboarding ? (
						<div className="fixed inset-0 z-50">
							<WindowTitleBar
								className="absolute inset-x-0 top-0 z-10"
								hostContent={false}
							/>
							<div className="h-full">
								<OnboardingView
									initialStep={onboardingInitialStep}
									onComplete={completeOnboarding}
									onOpenLocalModels={() => {
										completeOnboarding();
										handleSettingsSectionChange("Local Models");
									}}
								/>
							</div>
						</div>
					) : null}
				</WindowTitleBarProvider>
			</SidebarProvider>
			<ExportDiagnosticsDialog
				onOpenChange={setExportDiagnosticsOpen}
				open={exportDiagnosticsOpen}
			/>
			{gitConfirmation ? (
				<CloudHandoffGitConfirmation
					plan={gitConfirmation}
					onDecision={finishGitConfirmation}
				/>
			) : null}
			<QuitHoldHandler bindings={keybindings} />
			{whatsNew && !("spotlight" in whatsNew && connectorsRemoved) ? (
				<WhatsNewDialog
					onOpenChange={(open) => {
						if (!open) {
							markWhatsNewSeen(whatsNew.id);
							setWhatsNew(null);
						}
					}}
					onShowAllChanges={() => {
						markWhatsNewSeen(whatsNew.id);
						setWhatsNew(null);
						handleSettingsSectionChange("About");
					}}
					onOpenConnectors={() => {
						markWhatsNewSeen(whatsNew.id);
						setWhatsNew(null);
						handleSettingsSectionChange("Customize");
					}}
					open={!showOnboarding}
					release={whatsNew}
				/>
			) : null}
			<SessionCommandBar
				onOpenChange={setCommandBarOpen}
				onOpenSession={openSessionFromNavigation}
				open={commandBarOpen && !showOnboarding}
			/>
			{creatingProject ? (
				<ProjectDialog
					onClose={() => setCreatingProject(false)}
					onPickFolder={pickLocalFolder}
					onSave={async (input) =>
						openProject((await projects.create(input)).id)
					}
				/>
			) : null}
			{remoteDirectoryPicker ? (
				<RemoteDirectoryPicker
					environmentId={remoteDirectoryPicker.id}
					homeDir={remoteDirectoryPicker.homeDir}
					onCancel={() => completeRemoteDirectoryPicker(null)}
					onSelect={completeRemoteDirectoryPicker}
					open
				/>
			) : null}
		</AccountProvider>
	);
}

// "+ new chat" remounts ChatThreadPane with a fresh thread id, and the pane
// blocks on the provider catalog (a large fetch) before rendering anything.
// Seed remounts from the last successful load (kept in the catalog module,
// where credential changes invalidate it) so only the first-ever mount shows
// the boot spinner; the effect still refreshes in the background.
let workspacesLoadedOnce = false;

function ChatThreadPane({
	confirmHandoffGit,
	threadId,
	promptDrafts,
	environmentId,
	environmentProfiles,
	environmentProfilesLoading,
	historySession,
	liveHistorySession,
	initialAttachments,
	initialPromptDraft,
	handoffLifecycle,
	knownWorkspacePaths,
	onInitialPromptDraftConsumed,
	onUpdateSessionMetadata,
	onAddSshHost,
	onDeleteSession,
	onNewThread,
	onOpenSession,
	onOpenSessionById,
	onOpenSetup,
	onOpenModelSettings,
	stageNoticeVisible,
	onOpenLocalModels,
	onOpenAccountSettings,
	onPickRemoteWorkspaceDirectory,
	onSelectEnvironment,
	parentSession,
	remoteEnvironment,
	onThreadStarted,
	handoffUiState,
	onHandoffUiAction,
	terminal,
	home,
	projectId,
	sendInitialPrompt,
}: {
	home: HomeContext;
	projectId?: string;
	/** Send the initial prompt instead of leaving it in the request box. */
	sendInitialPrompt?: boolean;
	threadId: string;
	promptDrafts: PromptDraftCache;
	environmentId: string;
	environmentProfiles: RemoteEnvironmentProfile[];
	environmentProfilesLoading: boolean;
	historySession?: SessionHistoryItem;
	liveHistorySession?: SessionHistoryItem;
	initialAttachments?: File[];
	initialPromptDraft?: string;
	handoffLifecycle: Omit<HandoffLifecycle, "onEvent">;
	confirmHandoffGit: (plan: HandoffGitPreview) => Promise<boolean>;
	knownWorkspacePaths: string[];
	onInitialPromptDraftConsumed?: (threadId: string) => void;
	onUpdateSessionMetadata?: (
		sessionId: string,
		metadata: SessionMetadata,
	) => void;
	onAddSshHost: () => void;
	onDeleteSession?: (sessionId: string, threadId?: string) => void;
	onNewThread?: () => void;
	onOpenSession?: (
		session: SessionHistoryItem,
		initialPromptDraft?: string,
	) => void;
	onOpenSessionById?: (
		sessionId: string,
		options?: OpenSessionOptions,
	) => HandoffOpenResult | undefined | Promise<HandoffOpenResult | undefined>;
	onPickRemoteWorkspaceDirectory: (
		environment: RemoteWorkspaceEnvironment,
	) => Promise<string | null>;
	onSelectEnvironment: (environmentId: string) => Promise<void>;
	onOpenSetup?: () => void;
	onOpenModelSettings?: () => void;
	stageNoticeVisible: boolean;
	onOpenLocalModels?: () => void;
	onOpenAccountSettings?: () => void;
	parentSession?: { sessionId: string; title?: string };
	onThreadStarted?: (threadId: string, sessionId?: string) => void;
	handoffUiState: CloudHandoffUiState;
	onHandoffUiAction: (action: CloudHandoffUiAction) => void;
	remoteEnvironment: RemoteWorkspaceEnvironment | null;
	/** Absent when the integrated terminal cannot run (browser mode). */
	terminal?: {
		open: boolean;
		height: number;
		/** Display form of the toggle shortcut; undefined when unbound. */
		shortcut?: string;
		onToggle: () => void;
		onClose: () => void;
		onHeightChange: (height: number) => void;
	};
}) {
	const isLocal = environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID;
	// Today starts in no folder and a project in its own; a reopened
	// conversation brings its folder along.
	const [startFolder] = useState(() =>
		isLocal && !historySession ? (home.project?.folder ?? "") : undefined,
	);
	const {
		sessionId,
		status,
		chatTransportState,
		chatTransportError,
		isHydratingSession,
		historyPreview,
		isCloudSessionExpired,
		activeAssistantMessageId,
		activityLabel,
		isCompacting,
		config,
		messages,
		error,
		summary,
		fileDiffs,
		promptsInQueue,
		pendingToolApprovals,
		pendingAskQuestions,
		setConfig,
		setWorkspacePath,
		sendPrompt,
		steerPromptInQueue,
		updatePromptInQueue,
		removePromptInQueue,
		approveToolApproval,
		rejectToolApproval,
		answerAskQuestion,
		restoreCheckpoint,
		forkSession,
		proceedWhileRunning,
		reset,
		abort,
		hydrateSession,
	} = useChatSession(environmentId, startFolder);
	// Bind the runtime session to the thread so deleting it elsewhere (e.g.
	// the sidebar) can close this pane even when it was not opened from history.
	useEffect(() => {
		if (sessionId) {
			onThreadStarted?.(threadId, sessionId);
		}
	}, [onThreadStarted, sessionId, threadId]);
	const {
		draftRef,
		pendingAttachments,
		setPendingAttachments,
		clearPromptForSend,
		clearDraftForHandoff,
		promptDraft,
		setPromptInput,
		handlePromptInputChange,
	} = usePromptDraft(promptDrafts, threadId);
	const [job, setJob] = useState<number | null>(null);
	const [replyToSend, setReplyToSend] = useState<string | null>(null);
	/** A Polish request, sent once this page has moved to its project's folder. */
	const [polishToSend, setPolishToSend] = useState<{
		folder: string;
		prompt: string;
	} | null>(null);
	const preparingPolish = useRef(false);
	// A document, the Changes pane and the Files + Git panel share the right-hand column.
	const [workspacePanel, setWorkspacePanel] = useState<
		"changes" | "files" | "document" | null
	>(null);
	const [openDocument, setOpenDocument] = useState<{
		projectId: string;
		path: string;
	} | null>(null);
	const showDocument = useCallback((projectId: string, path: string) => {
		setOpenDocument({ projectId, path });
		setWorkspacePanel("document");
	}, []);
	const closeDocument = useCallback(() => setWorkspacePanel(null), []);
	const [changesScope, setChangesScope] = useState<ChangesScope>("session");
	const [changesPath, setChangesPath] = useState<string | null>(null);
	const toggleFilesPanel = useCallback(
		() =>
			setWorkspacePanel((current) => (current === "files" ? null : "files")),
		[],
	);
	const toggleChangesPanel = useCallback(() => {
		setChangesScope("session");
		setChangesPath(null);
		setWorkspacePanel((current) => (current === "changes" ? null : "changes"));
	}, []);
	const reviewLastTurn = useCallback((path?: string) => {
		setChangesScope("last-turn");
		setChangesPath(path ?? null);
		setWorkspacePanel("changes");
	}, []);
	const [deletingSession, setDeletingSession] = useState(false);
	const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
	const [renamingSession, setRenamingSession] = useState(false);
	const [manualTitle, setManualTitle] = useState("");
	const [dismissedHistorySessionId, setDismissedHistorySessionId] = useState<
		string | null
	>(null);
	// Branch name, "no-git" once the folder is confirmed to not be a git
	// repository, or null while branch discovery is pending.
	const [gitBranch, setGitBranch] = useState<string | null>(null);
	// Wait for the flag before falling back from remembered Cloud to Local.
	const [cloudAgentsFlagEnabled, setCloudAgentsFlagEnabled] = useState<
		boolean | null
	>(null);
	const cloudAgentsEnabled =
		cloudAgentsFlagEnabled === true &&
		environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID;
	const sourceSessionId = sessionId ?? historySession?.sessionId;
	// Handoff state is keyed by local session id; another environment may reuse the id.
	const handoffUi =
		sourceSessionId && environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID
			? handoffUiState[sourceSessionId]
			: undefined;
	const { user: accountUser, activeOrganization } = useAccount();
	const accountUserId = accountUser?.id ?? null;
	const openGitHubConnect = useCallback(
		async (fallbackUrl: string) => {
			if (activeOrganization) {
				await openExternalUrl(fallbackUrl);
				return;
			}
			await openPersonalGitHubInstallUrl(fallbackUrl);
		},
		[activeOrganization],
	);
	useEffect(() => {
		void accountUserId;
		let cancelled = false;
		let retryTimer: number | undefined;
		let attempts = 0;
		const fetchFlags = () => {
			desktopClient
				.invoke("get_feature_flags", {})
				.then((flags) => {
					if (!cancelled) {
						setCloudAgentsFlagEnabled(
							Boolean((flags as { cloudAgents?: boolean })?.cloudAgents),
						);
					}
				})
				.catch(() => {
					attempts += 1;
					if (cancelled) {
						return;
					}
					if (attempts < 10) {
						retryTimer = window.setTimeout(fetchFlags, 2_000);
					} else {
						setCloudAgentsFlagEnabled(false);
					}
				});
		};
		fetchFlags();
		return () => {
			cancelled = true;
			if (retryTimer !== undefined) window.clearTimeout(retryTimer);
		};
	}, [accountUserId]);
	// Worktrees are cut by the local sidecar's git, so they are only offered
	// for the local environment. The choice also only holds while the
	// workspace is a git repo; a plain folder (or pending discovery) silently
	// falls back to running locally.
	const [providerCredentials, setProviderCredentials] = useState<
		Record<string, { apiKey: string; auth?: ProviderAuthInfo }>
	>(() => readProviderCatalogSnapshot()?.credentials ?? {});
	const [providerModelContextWindows, setProviderModelContextWindows] =
		useState<Record<string, Record<string, number>>>(
			() => readProviderCatalogSnapshot()?.contextWindows ?? {},
		);
	const [providersLoaded, setProvidersLoaded] = useState(
		() => readProviderCatalogSnapshot() !== null,
	);
	// null = unknown (catalog unavailable): never nag in that case.
	const [hasConnectedProvider, setHasConnectedProvider] = useState<
		boolean | null
	>(null);
	// History paths lead each merge: they are ordered by session recency, so
	// stored or stale entries only append after them.
	const [workspaces, setWorkspaces] = useState<string[]>(() =>
		filterWorkspacePaths(
			mergeWorkspacePaths(
				knownWorkspacePaths,
				readWorkspaceSelectionFromWindow(environmentId).workspaces,
			),
		),
	);
	const [workspacesLoaded, setWorkspacesLoaded] = useState(
		() => workspacesLoadedOnce,
	);
	const hydratedSessionRef = useRef<string | null>(null);
	const resetThreadRef = useRef<string | null>(null);
	const manualTitleSessionRef = useRef<string | null>(null);
	const workspaceSelectionRequestRef = useRef(0);
	const gitBranchRequestGateRef = useRef(createLatestSuccessfulRequestGate());
	const workspaceRef = useRef({
		cwd: config.cwd,
		workspaceRoot: config.workspaceRoot,
	});
	workspaceRef.current = {
		cwd: config.cwd,
		workspaceRoot: config.workspaceRoot,
	};
	const isCloudSession =
		config.executionTarget === "cloud" || historySession?.origin === "cloud";
	const liveHistoryStatus = historySession
		? (liveHistorySession?.status ?? historySession.status)
		: undefined;
	const headerStatus = resolveSessionHeaderStatus({
		chatStatus: status,
		isCloudSession,
		liveHistoryStatus,
	});
	const [liveProvisioningPhase, setLiveProvisioningPhase] =
		useState<CloudProvisioningPhase>();
	useEffect(() => {
		setLiveProvisioningPhase(undefined);
		return desktopClient.subscribe("chat_session_status", (payload) => {
			if (
				payload &&
				typeof payload === "object" &&
				"sessionId" in payload &&
				payload.sessionId === sessionId &&
				"phase" in payload
			) {
				setLiveProvisioningPhase(
					payload.phase === "ready"
						? undefined
						: readCloudProvisioningPhase(payload.phase),
				);
			}
		});
	}, [sessionId]);
	const isProvisioningCloudSession =
		isCloudSession &&
		status === "starting" &&
		(liveHistoryStatus === "provisioning" ||
			liveProvisioningPhase !== undefined);
	const provisioningPhase = useCloudProvisioningPhase(
		config.repoUrl || historySession?.repoUrl,
		isCloudSession && status === "starting",
		liveProvisioningPhase ??
			readCloudProvisioningPhase(
				liveHistorySession?.metadata?.provisioningPhase,
			) ??
			readCloudProvisioningPhase(historySession?.metadata?.provisioningPhase),
		historySession?.startedAt,
	);
	const activeWorkspaceCwd = isCloudSession
		? ""
		: (config.cwd || config.workspaceRoot || "").trim();
	// The allow list lives on this machine, so only local folders are gated.
	const workspaceTrust = useWorkspaceTrust(
		environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID ? activeWorkspaceCwd : "",
	);
	// Shells are spawned by the native app on this machine, so only local
	// sessions get a terminal; cloud sandboxes and SSH hosts do not.
	const terminalEnabled =
		terminal !== undefined &&
		!isCloudSession &&
		environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID;
	// Threads opened on Cloud have no captured Local config.
	const localConfigRef = useRef<Pick<
		ChatSessionConfig,
		"provider" | "model" | "apiKey" | "workspaceRoot" | "cwd"
	> | null>(
		config.executionTarget === "cloud"
			? null
			: {
					provider: config.provider,
					model: config.model,
					apiKey: config.apiKey,
					workspaceRoot: config.workspaceRoot,
					cwd: config.cwd,
				},
	);

	useEffect(() => {
		setWorkspaces((current) => {
			const stored = readWorkspaceSelectionFromWindow(environmentId);
			const merged = filterWorkspacePaths(
				mergeWorkspacePaths(knownWorkspacePaths, stored.workspaces),
			);
			return current.length === merged.length &&
				current.every((workspace, index) => workspace === merged[index])
				? current
				: merged;
		});
	}, [environmentId, knownWorkspacePaths]);

	useEffect(() => {
		// Do not persist a sandbox's synthetic path as the local workspace.
		if (
			config.executionTarget === "cloud" ||
			(config.environmentId ?? LOCAL_WORKSPACE_ENVIRONMENT_ID) !== environmentId
		) {
			return;
		}
		const active = (config.workspaceRoot || config.cwd || "").trim();
		// A task worktree is transient: keep remembering the repo it was cut
		// from, so the next thread (and next launch) start back on that repo.
		const lastWorkspace = isTaskWorktreePath(active)
			? readWorkspaceSelectionFromWindow(environmentId).lastWorkspace
			: active;
		writeWorkspaceSelectionToWindow(environmentId, {
			lastWorkspace,
			workspaces: mergeWorkspacePaths(workspaces, [lastWorkspace]),
		});
	}, [
		config.cwd,
		config.environmentId,
		config.executionTarget,
		config.workspaceRoot,
		environmentId,
		workspaces,
	]);

	const providerCredentialsRequestRef = useRef(0);
	const loadProviderCredentials = useCallback(async () => {
		const requestId = ++providerCredentialsRequestRef.current;
		try {
			const payload = await fetchProviderCatalog();
			if (providerCredentialsRequestRef.current !== requestId) {
				return;
			}
			const next: Record<string, { apiKey: string; auth?: ProviderAuthInfo }> =
				{};
			const nextContextWindows: Record<string, Record<string, number>> = {};
			let anyConnected = false;
			for (const provider of payload.providers ?? []) {
				const id = provider.id?.trim();
				if (!id) {
					continue;
				}
				next[id] = {
					apiKey: provider.apiKey?.trim() ?? "",
					auth: provider.auth,
				};
				if (isProviderConnected(provider)) {
					anyConnected = true;
				}
				const contextWindows: Record<string, number> = {};
				for (const model of provider.modelList ?? []) {
					if (
						model.id &&
						typeof model.contextWindow === "number" &&
						Number.isFinite(model.contextWindow) &&
						model.contextWindow > 0
					) {
						contextWindows[model.id] = model.contextWindow;
					}
				}
				nextContextWindows[id] = contextWindows;
			}
			writeProviderCatalogSnapshot({
				credentials: next,
				contextWindows: nextContextWindows,
			});
			setProviderCredentials(next);
			setProviderModelContextWindows(nextContextWindows);
			setHasConnectedProvider(anyConnected);
		} catch {
			// Keep current config if provider catalog cannot be read.
		} finally {
			if (providerCredentialsRequestRef.current === requestId) {
				setProvidersLoaded(true);
			}
		}
	}, []);

	useEffect(() => {
		void loadProviderCredentials();
		// Credentials saved elsewhere (settings, onboarding, OAuth) invalidate
		// the catalog cache; reload so the setup notice reflects reality
		// without waiting for a pane remount.
		return subscribeToProviderCatalogInvalidation(() => {
			void loadProviderCredentials();
		});
	}, [loadProviderCredentials]);

	const modelContextWindow =
		providerModelContextWindows[config.provider.trim()]?.[config.model.trim()];

	useEffect(() => {
		const selected = providerCredentials[config.provider];
		if (!selected) {
			return;
		}
		const nextApiKey = selected.apiKey;
		if (config.apiKey === nextApiKey && config.providerAuth === selected.auth) {
			return;
		}
		setConfig((prev) => ({
			...prev,
			apiKey: nextApiKey,
			providerAuth: selected?.auth,
		}));
	}, [
		config.apiKey,
		config.provider,
		config.providerAuth,
		providerCredentials,
		setConfig,
	]);

	const getWorkspaceCwd = useCallback(
		() =>
			workspaceRef.current.cwd ||
			workspaceRef.current.workspaceRoot ||
			undefined,
		[],
	);

	const refreshGitBranch = useCallback(async () => {
		const requestId = gitBranchRequestGateRef.current.begin();
		const cwd = getWorkspaceCwd();
		if (!cwd) {
			if (gitBranchRequestGateRef.current.commit(requestId)) {
				setGitBranch("no-git");
			}
			return;
		}
		try {
			const payload = await desktopClient.invoke<{
				environmentId: string;
				branch?: string;
			}>("get_git_branch", { cwd, environmentId });
			if (payload.environmentId !== environmentId) {
				return;
			}
			if (!gitBranchRequestGateRef.current.commit(requestId)) {
				return;
			}
			const branch = payload?.branch?.trim();
			setGitBranch(branch && branch.length > 0 ? branch : "no-git");
		} catch {
			// Preserve the latest successful branch through transient failures.
		}
	}, [environmentId, getWorkspaceCwd]);

	const invalidateGitBranch = useCallback(() => {
		gitBranchRequestGateRef.current.invalidate();
		// Back to pending: the next workspace hasn't been classified yet, so
		// don't report it as a confirmed non-repo in the meantime.
		setGitBranch(null);
	}, []);

	const listGitBranches = useCallback(async (): Promise<{
		current: string;
		branches: string[];
	}> => {
		const cwd = getWorkspaceCwd();
		if (!cwd) {
			return { current: "no-git", branches: [] };
		}
		try {
			const payload = await desktopClient.invoke<{
				environmentId: string;
				current?: string;
				branches?: string[];
			}>("list_git_branches", { cwd, environmentId });
			if (payload.environmentId !== environmentId) {
				return { current: "no-git", branches: [] };
			}
			const current = payload?.current?.trim() || "no-git";
			const branches = Array.isArray(payload?.branches)
				? payload.branches.filter((item) => item.trim().length > 0)
				: [];
			return { current, branches };
		} catch {
			return { current: "no-git", branches: [] };
		}
	}, [environmentId, getWorkspaceCwd]);

	const switchGitBranch = useCallback(
		async (nextBranch: string): Promise<boolean> => {
			const cwd = getWorkspaceCwd();
			if (!cwd) {
				return false;
			}
			try {
				const payload = await desktopClient.invoke<{
					environmentId: string;
					branch?: string;
				}>("checkout_git_branch", {
					cwd,
					branch: nextBranch,
					environmentId,
				});
				if (payload.environmentId !== environmentId) {
					return false;
				}
				invalidateGitBranch();
				await refreshGitBranch();
				return true;
			} catch {
				return false;
			}
		},
		[environmentId, getWorkspaceCwd, invalidateGitBranch, refreshGitBranch],
	);

	const listWorkspaces = useCallback(
		async (preferredWorkspace?: string): Promise<string[]> => {
			const preferred = (preferredWorkspace || "").trim();
			const current = (
				workspaceRef.current.workspaceRoot ||
				workspaceRef.current.cwd ||
				""
			).trim();
			// The active workspace can be an excluded path (restored session,
			// process cwd fallback); it renders via its own registration in the
			// selector and welcome screen instead of joining the catalog.
			return filterWorkspacePaths(
				mergeWorkspacePaths(
					knownWorkspacePaths,
					readWorkspaceSelectionFromWindow(environmentId).workspaces,
					[preferred, current],
				),
			);
		},
		[environmentId, knownWorkspacePaths],
	);

	const refreshWorkspaces = useCallback(
		async (preferredWorkspace?: string) => {
			try {
				const results = await listWorkspaces(preferredWorkspace);
				setWorkspaces((current) => {
					const merged = results;
					return current.length === merged.length &&
						current.every((workspace, index) => workspace === merged[index])
						? current
						: merged;
				});
			} finally {
				workspacesLoadedOnce = true;
				setWorkspacesLoaded(true);
			}
		},
		[listWorkspaces],
	);

	useEffect(() => {
		void refreshWorkspaces();
	}, [refreshWorkspaces]);

	const switchWorkspace = useCallback(
		async (workspacePath: string): Promise<boolean> => {
			const nextWorkspace = workspacePath.trim();
			if (!nextWorkspace) {
				return false;
			}
			const requestId = ++workspaceSelectionRequestRef.current;
			const normalizedNext = normalizeWorkspacePath(nextWorkspace);
			const normalizedCurrent = normalizeWorkspacePath(
				workspaceRef.current.workspaceRoot || workspaceRef.current.cwd || "",
			);
			if (normalizedNext === normalizedCurrent) {
				return true;
			}
			const validation = await desktopClient
				.invoke<{
					valid?: boolean;
					path?: string;
				}>("validate_workspace_directory", {
					environmentId,
					path: nextWorkspace,
				})
				.catch(() => ({ valid: false, path: undefined }));
			if (validation.valid !== true) {
				return false;
			}
			if (requestId !== workspaceSelectionRequestRef.current) {
				return false;
			}

			// The sidecar may resolve shorthand input (e.g. "~/projects/app")
			// into an absolute path; adopt the resolved form.
			const resolvedWorkspace =
				typeof validation.path === "string" && validation.path.trim()
					? validation.path.trim()
					: nextWorkspace;

			invalidateGitBranch();
			setWorkspacePath(resolvedWorkspace);
			setWorkspaces((prev) =>
				filterWorkspacePaths(mergeWorkspacePaths(prev, [resolvedWorkspace])),
			);

			// Refresh the merged history, stored, and current workspace catalog.
			void refreshWorkspaces(resolvedWorkspace);

			return true;
		},
		[environmentId, invalidateGitBranch, refreshWorkspaces, setWorkspacePath],
	);

	const selectChat = useCallback(async (): Promise<boolean> => {
		workspaceSelectionRequestRef.current += 1;
		invalidateGitBranch();
		setWorkspacePath("");
		return true;
	}, [invalidateGitBranch, setWorkspacePath]);
	const pickWorkspaceDirectory = useCallback(
		async (initialPath?: string): Promise<string | null> => {
			// Resolves to null when the user cancels; rethrows picker failures
			// (e.g. no zenity/kdialog on Linux) so callers can surface an error
			// and offer manual path entry instead of a silent no-op.
			if (remoteEnvironment) {
				return await onPickRemoteWorkspaceDirectory(remoteEnvironment);
			}
			try {
				const selected = await desktopClient.invoke<string | null>(
					"pick_workspace_directory",
					{
						environmentId,
						initialPath: initialPath?.trim() || undefined,
					},
				);
				if (typeof selected !== "string") {
					return null;
				}
				const trimmed = selected.trim();
				return trimmed.length > 0 ? trimmed : null;
			} catch (error) {
				throw new Error(
					error instanceof Error && error.message.trim()
						? error.message
						: "The folder picker could not be opened.",
				);
			}
		},
		[environmentId, onPickRemoteWorkspaceDirectory, remoteEnvironment],
	);

	useEffect(() => {
		void refreshGitBranch();
		if (!activeWorkspaceCwd) {
			return;
		}

		const refreshVisibleBranch = () => {
			if (document.visibilityState === "visible") {
				void refreshGitBranch();
			}
		};
		const intervalId = window.setInterval(
			refreshVisibleBranch,
			environmentId === LOCAL_WORKSPACE_ENVIRONMENT_ID
				? GIT_BRANCH_REFRESH_INTERVAL_MS
				: REMOTE_GIT_BRANCH_REFRESH_INTERVAL_MS,
		);
		window.addEventListener("focus", refreshVisibleBranch);
		document.addEventListener("visibilitychange", refreshVisibleBranch);
		return () => {
			window.clearInterval(intervalId);
			window.removeEventListener("focus", refreshVisibleBranch);
			document.removeEventListener("visibilitychange", refreshVisibleBranch);
		};
	}, [activeWorkspaceCwd, environmentId, refreshGitBranch]);

	useEffect(() => {
		setDismissedHistorySessionId(null);
	}, []);

	useEffect(() => {
		if (historySession) {
			resetThreadRef.current = null;
			const nextSessionId = historySession.sessionId;
			const metadataTitle = getSessionMetadataTitle(historySession.metadata);
			const hasSessionChanged = manualTitleSessionRef.current !== nextSessionId;
			if (hasSessionChanged) {
				manualTitleSessionRef.current = nextSessionId;
				setManualTitle(metadataTitle);
				return;
			}
			// Keep locally renamed title for this session unless metadata now contains one.
			if (!manualTitle && metadataTitle) {
				setManualTitle(metadataTitle);
			}
			return;
		}
		if (resetThreadRef.current === threadId) {
			return;
		}
		resetThreadRef.current = threadId;
		hydratedSessionRef.current = null;
		manualTitleSessionRef.current = null;
		setManualTitle("");
		void reset();
	}, [historySession, manualTitle, reset, threadId]);

	useEffect(() => {
		if (!historySession) {
			return;
		}
		const hasInitialComposerState =
			initialPromptDraft !== undefined || initialAttachments !== undefined;
		if (hasInitialComposerState) {
			if (sendInitialPrompt && initialPromptDraft)
				setReplyToSend(initialPromptDraft);
			// A reply is sent on its own and leaves the request box alone.
			const preserveComposer =
				(sendInitialPrompt || historySession.origin === "cloud") &&
				Boolean(
					draftRef.current.text.trim() || draftRef.current.attachments.length,
				);
			if (!preserveComposer) {
				setPromptInput(sendInitialPrompt ? "" : (initialPromptDraft ?? ""));
				setPendingAttachments(
					initialAttachments ? [...initialAttachments] : [],
				);
			}
			onInitialPromptDraftConsumed?.(threadId);
		}
		if (hydratedSessionRef.current === historySession.sessionId) {
			return;
		}
		hydratedSessionRef.current = historySession.sessionId;
		if (!hasInitialComposerState) {
			// Opening the current live session's sidebar row now reuses this pane.
			// Don't reset its stream/attachments just to hydrate the same session.
			if (historySession.sessionId === sessionId) return;
		}
		setManualTitle(getSessionMetadataTitle(historySession.metadata));
		void hydrateSession(historySession);
	}, [
		historySession,
		hydrateSession,
		draftRef,
		initialAttachments,
		initialPromptDraft,
		onInitialPromptDraftConsumed,
		sendInitialPrompt,
		sessionId,
		setPendingAttachments,
		setPromptInput,
		threadId,
	]);
	const canSendReply =
		replyToSend !== null &&
		!isHydratingSession &&
		// A card starts a new conversation, which has neither yet.
		(sessionId ?? undefined) === historySession?.sessionId &&
		chatTransportState === "connected" &&
		workspaceTrust.status === "trusted";
	useEffect(() => {
		if (!canSendReply || replyToSend === null) return;
		setReplyToSend(null);
		void sendPrompt(replyToSend, []).then((taken) => {
			if (taken) return;
			// Hand the reply back beside anything already being written.
			const written = draftRef.current.text.trim();
			setPromptInput(written ? `${written}\n\n${replyToSend}` : replyToSend);
		});
	}, [canSendReply, draftRef, replyToSend, sendPrompt, setPromptInput]);

	const projectFolder = home.project?.folder;
	useEffect(() => {
		// "Find the folder" moves the page to the project's new place.
		if (projectFolder) setWorkspacePath(projectFolder);
	}, [projectFolder, setWorkspacePath]);

	const isNewThread = startsNewThread(sessionId, messages);

	const handleAttachFiles = useCallback(
		(files: File[]) => {
			const supportedFiles = files.filter((file) =>
				isCloudSession
					? isSupportedImageAttachment(file)
					: !isUnsupportedImageAttachment(file),
			);
			if (supportedFiles.length !== files.length) {
				toast({
					title: isCloudSession
						? "Unsupported cloud attachment"
						: "Unsupported image format",
					description: isCloudSession
						? "Choose PNG, JPEG, GIF, or WebP images, or switch to Local to attach other files."
						: "Convert the image to PNG, JPEG, GIF, or WebP before attaching it.",
				});
			}
			setPendingAttachments((current) => {
				const existing = new Set(
					current.map(
						(file) => `${file.name}:${file.size}:${file.lastModified}`,
					),
				);
				const next = [...current];
				for (const file of supportedFiles) {
					const key = `${file.name}:${file.size}:${file.lastModified}`;
					if (!existing.has(key)) {
						existing.add(key);
						next.push(file);
					}
				}
				const error = isCloudSession && cloudImageAttachmentError(next);
				if (error) {
					toast({ title: "Cloud attachment limit", description: error });
					return current;
				}
				return next;
			});
		},
		[isCloudSession, setPendingAttachments],
	);

	const handleRestoreHandoffDraft = useCallback(
		async (destination: "local" | "cloud") => {
			if (!sourceSessionId) return;
			if (
				destination === "cloud" &&
				handoffUi?.status === "complete" &&
				handoffUi.unsentDraft
			) {
				const opened = await onOpenSessionById?.(handoffUi.sessionId, {
					draft: handoffUi.unsentDraft,
					expectedActiveThreadId: threadId,
				});
				if (opened?.opened) {
					onHandoffUiAction({
						type: "cloud_draft_restored",
						sourceSessionId,
						draft: handoffUi.unsentDraft,
					});
				}
				return;
			}
			const draft =
				handoffUi?.preparationFailure?.draft ??
				(handoffUi?.status === "failed"
					? {
							text: handoffUi.retryDraft,
							attachments: handoffUi.retryAttachments,
						}
					: undefined);
			if (!draft) return;
			if (draftRef.current.text.trim() || draftRef.current.attachments.length) {
				toast({
					title: "Your current draft is unchanged",
					description: "Send or clear it before restoring the /cloud draft.",
				});
				return;
			}
			setPromptInput(draft.text ? `/cloud ${draft.text}` : "/cloud");
			setPendingAttachments([...draft.attachments]);
			onHandoffUiAction({
				type:
					handoffUi?.status === "failed"
						? "dismiss"
						: "preparation_draft_restored",
				sourceSessionId,
			});
		},
		[
			draftRef,
			setPromptInput,
			setPendingAttachments,
			handoffUi,
			onHandoffUiAction,
			onOpenSessionById,
			threadId,
			sourceSessionId,
		],
	);

	const prepareHandoff = useCallback(
		async (nextCommand: string) => {
			const sourceSessionId = sessionId ?? historySession?.sessionId;
			const commandDraft = nextCommand ? `/cloud ${nextCommand}` : "/cloud";
			if (isCloudSession) {
				setPromptInput(commandDraft);
				toast({
					title: "Already in Nimble Cloud",
					description: "Handoff is available from local sessions.",
				});
				return;
			}
			if (!sourceSessionId) {
				setPromptInput(commandDraft);
				toast({
					title: "Start the local session first",
					description: "Send at least one message before handing off to cloud.",
				});
				return;
			}
			if (
				status === "starting" ||
				status === "running" ||
				status === "stopping" ||
				promptsInQueue.length > 0
			) {
				setPromptInput(commandDraft);
				toast({
					title: "Wait for the current turn",
					description:
						"Handoff can start once the local agent is idle and its prompt queue is empty.",
				});
				return;
			}
			const attachmentError = validateHandoffAttachments(pendingAttachments);
			if (attachmentError) {
				setPromptInput(commandDraft);
				toast({
					title: "Handoff is not ready",
					description: attachmentError,
					variant: "destructive",
				});
				return;
			}

			const signal =
				handoffUi?.status === "progress"
					? undefined
					: handoffLifecycle.onPreparationStarted(sourceSessionId);
			if (!signal) {
				setPromptInput(commandDraft);
				toast({
					title: "Handoff is already starting",
					description: "Wait for the current handoff request to finish.",
				});
				return;
			}
			const sourceAttachments = [...pendingAttachments];
			let handoffAttemptId: string | undefined;
			const restoreDraft = clearDraftForHandoff(commandDraft);
			try {
				onHandoffUiAction({
					type: "prepare",
					sourceSessionId,
				});
				const attachments = await serializeAttachments(sourceAttachments);
				if (signal.aborted) return;
				const preparation = await desktopClient.invoke<PrepareHandoffResult>(
					"chat_session_command",
					{
						request: {
							action: "handoff",
							operation: "prepare",
							sessionId: sourceSessionId,
							completedHandoffAttemptId:
								handoffLifecycle.getCompletedAttemptId(sourceSessionId),
							config,
						},
					},
					{ timeoutMs: HANDOFF_STAGE_TIMEOUT_MS, signal },
				);
				if (signal.aborted) return;
				if ("cancelled" in preparation) {
					handoffLifecycle.reset();
					return;
				}
				if ("previousHandoff" in preparation) {
					handoffLifecycle.onPreparationRejected(sourceSessionId, {
						error: new Error(
							"Your earlier cloud task completed. Check it before starting another task.",
						),
						nextCommand,
						sourceAttachments,
						silent: true,
					});
					handoffLifecycle.onRecovered(
						sourceSessionId,
						preparation.previousHandoff,
					);
					return;
				}
				const { gitPreparation } = preparation;
				const approved = await confirmHandoffGit(gitPreparation);
				if (signal.aborted) return;
				if (!approved) {
					await desktopClient.invoke("chat_session_command", {
						request: {
							action: "handoff",
							operation: "discard",
							sessionId: sourceSessionId,
							config: { environmentId },
							gitPreparationId: gitPreparation.id,
						},
					});
					if (signal.aborted) return;
					handoffLifecycle.onPreparationRejected(sourceSessionId, {
						error: new Error("Cloud preparation cancelled."),
						nextCommand,
						sourceAttachments,
						silent: true,
					});
					return;
				}
				handoffAttemptId = handoffLifecycle.onRpcStarted(
					sourceSessionId,
					sourceAttachments,
				);
				onHandoffUiAction({ type: "start", sourceSessionId });
				onHandoffUiAction({
					type: "progress",
					sourceSessionId,
					phase: "checking",
					message: "Publishing the approved Git checkpoint...",
				});
				const result = await desktopClient.invoke<HandoffResponse>(
					"chat_session_command",
					{
						request: {
							action: "handoff",
							operation: "launch",
							sessionId: sourceSessionId,
							config: { environmentId },
							handoffAttemptId,
							gitPreparationId: gitPreparation.id,
							nextCommand: nextCommand || undefined,
							attachments: attachments.userImages.length
								? attachments
								: undefined,
						},
					},
					{ timeoutMs: 2 * HANDOFF_STAGE_TIMEOUT_MS, signal },
				);
				if (signal.aborted) return;
				if ("cancelled" in result) {
					handoffLifecycle.reset();
					return;
				}
				await handoffLifecycle.onRpcResolved(sourceSessionId, {
					handoffAttemptId,
					result,
				});
			} catch (error) {
				if (signal.aborted) return;
				if (handoffAttemptId) {
					await handoffLifecycle.onRpcRejected(sourceSessionId, {
						handoffAttemptId,
						error,
						nextCommand,
						sourceAttachments,
					});
				} else {
					handoffLifecycle.onPreparationRejected(sourceSessionId, {
						error,
						nextCommand,
						sourceAttachments,
					});
				}
			} finally {
				if (signal.aborted && !handoffAttemptId) restoreDraft();
			}
		},
		[
			clearDraftForHandoff,
			confirmHandoffGit,
			config,
			environmentId,
			handoffLifecycle,
			historySession?.sessionId,
			isCloudSession,
			handoffUi?.status,
			pendingAttachments,
			promptsInQueue.length,
			sessionId,
			setPromptInput,
			status,
			onHandoffUiAction,
		],
	);

	const handleAddFiles = useProjectAttachments(
		home.project?.folderFound ? home.project.id : undefined,
		handleAttachFiles,
	);
	const handleSend = useCallback(
		async (prompt: string) => {
			const trimmed = prompt.trim();
			const handoff = parseHandoffCommand(trimmed);
			if (handoff && cloudAgentsEnabled) {
				await prepareHandoff(handoff.nextCommand);
				return;
			}
			if (!trimmed && pendingAttachments.length === 0) {
				return;
			}
			if (isCloudSession && !sessionId && !config.repoUrl?.trim()) {
				return;
			}
			onThreadStarted?.(threadId);
			// Also clear the injected draft: the composer cleared its local copy,
			// but a stale non-empty draft would repopulate the input if the
			// composer remounts (e.g. a transport blip re-showing the loader).
			const toSend = [...pendingAttachments];
			setPendingAttachments([]);
			const restorePrompt = clearPromptForSend();
			const promptTaken = await sendPrompt(trimmed, toSend);
			// The prompt never reached the runtime (e.g. the provider connection
			// failed): hand it back so the user can fix the provider and resend
			// without retyping, but only if this pane still owns the unchanged draft.
			if (!promptTaken && restorePrompt(trimmed)) {
				handleAttachFiles(toSend);
			}
		},
		[
			clearPromptForSend,
			config.repoUrl,
			handleAttachFiles,
			isCloudSession,
			onThreadStarted,
			pendingAttachments,
			prepareHandoff,
			sendPrompt,
			sessionId,
			setPendingAttachments,
			threadId,
			cloudAgentsEnabled,
		],
	);

	const handleReasoningChange = useCallback(
		(next: Pick<ChatSessionConfig, "thinking" | "reasoningEffort">) => {
			setConfig((prev) => {
				if (
					prev.thinking === next.thinking &&
					prev.reasoningEffort === next.reasoningEffort
				) {
					return prev;
				}
				return {
					...prev,
					thinking: next.thinking,
					reasoningEffort:
						next.thinking === false ? undefined : next.reasoningEffort,
				};
			});
		},
		[setConfig],
	);

	const handleRemoveQueuedPrompt = useCallback(
		async (promptId: string) => {
			await removePromptInQueue(promptId);
		},
		[removePromptInQueue],
	);
	const handleApproveToolApproval = useCallback(
		(requestId: string, forConversation: boolean) => {
			void approveToolApproval(requestId, forConversation);
		},
		[approveToolApproval],
	);
	const handleRejectToolApproval = useCallback(
		(requestId: string) => {
			void rejectToolApproval(requestId);
		},
		[rejectToolApproval],
	);
	const handleAnswerAskQuestion = useCallback(
		(requestId: string, answer: string) => {
			return answerAskQuestion(requestId, answer);
		},
		[answerAskQuestion],
	);
	const handleRestoreCheckpoint = useCallback(
		(runCount: number) => restoreCheckpoint(runCount),
		[restoreCheckpoint],
	);

	const openForkedSession = useCallback(
		(
			result: Awaited<ReturnType<typeof forkSession>>,
			editedPrompt?: string,
		) => {
			if (!onOpenSession) {
				return;
			}
			const workspaceRoot = config.workspaceRoot;
			const cwd = config.cwd ?? workspaceRoot;
			const forkedHistorySession: SessionHistoryItem = {
				sessionId: result.newSessionId,
				environmentId: config.environmentId,
				status: "completed",
				provider: config.provider,
				model: config.model,
				cwd,
				workspaceRoot,
				startedAt: new Date().toISOString(),
				metadata: {
					fork: {
						forkedFromSessionId: result.forkedFromSessionId,
						forkedAt: new Date().toISOString(),
					},
				},
			};
			onOpenSession(forkedHistorySession, editedPrompt);
		},
		[config, onOpenSession],
	);

	const handleForkSession = useCallback(async () => {
		const result = await forkSession();
		openForkedSession(result);
	}, [forkSession, openForkedSession]);
	const handleFixCredentials = useCallback(
		(target: "account" | "models") => {
			if (target === "account") {
				onOpenAccountSettings?.();
			} else {
				onOpenModelSettings?.();
			}
		},
		[onOpenAccountSettings, onOpenModelSettings],
	);

	const handleEditMessage = useCallback(
		async (_messageId: string, content: string, runCount: number) => {
			const result = await forkSession({ beforeRunCount: runCount });
			openForkedSession(result, content);
		},
		[forkSession, openForkedSession],
	);

	const visibleHistorySession =
		historySession?.sessionId &&
		historySession.sessionId === dismissedHistorySessionId
			? undefined
			: historySession;
	const hideDeletedSessionUi = Boolean(
		dismissedHistorySessionId &&
			(sessionId === dismissedHistorySessionId ||
				historySession?.sessionId === dismissedHistorySessionId),
	);
	const activeSessionToDelete = hideDeletedSessionUi
		? null
		: (sessionId ?? visibleHistorySession?.sessionId ?? null);

	const requestDeleteSession = useCallback(() => {
		if (!activeSessionToDelete || deletingSession) {
			return;
		}
		setDeleteConfirmOpen(true);
	}, [activeSessionToDelete, deletingSession]);

	const handleDeleteSession = useCallback(async () => {
		if (!activeSessionToDelete || deletingSession) {
			return;
		}
		setDeletingSession(true);
		try {
			const deleted = await desktopClient.invoke<boolean>(
				"delete_chat_session",
				{
					sessionId: activeSessionToDelete,
					environmentId,
				},
			);
			if (!deleted) {
				toast({
					variant: "destructive",
					title: "Delete failed",
					description: "The session could not be removed from local history.",
				});
				return;
			}
			setDismissedHistorySessionId(activeSessionToDelete);
			setManualTitle("");
			hydratedSessionRef.current = null;
			manualTitleSessionRef.current = null;
			window.dispatchEvent(
				new CustomEvent("cline:session-deleted", {
					detail: {
						sessionId: activeSessionToDelete,
						environmentId,
					},
				}),
			);
			onDeleteSession?.(activeSessionToDelete, threadId);
			setPromptInput("");
			setPendingAttachments([]);
			void reset();
		} catch (error) {
			const description =
				error instanceof Error
					? error.message
					: "The session could not be removed from local history.";
			toast({
				variant: "destructive",
				title: "Delete failed",
				description,
			});
		} finally {
			setDeleteConfirmOpen(false);
			setDeletingSession(false);
		}
	}, [
		activeSessionToDelete,
		deletingSession,
		environmentId,
		onDeleteSession,
		reset,
		threadId,
		setPendingAttachments,
		setPromptInput,
	]);

	const handleExecutionTargetChange = useCallback(
		(target: "local" | "cloud") => {
			if (target === "cloud" && !cloudAgentsEnabled) {
				return;
			}
			setConfig((prev) => {
				if (target === prev.executionTarget) return prev;
				if (target === "cloud") {
					localConfigRef.current = {
						provider: prev.provider,
						model: prev.model,
						apiKey: prev.apiKey,
						workspaceRoot: prev.workspaceRoot,
						cwd: prev.cwd,
					};
					return {
						...prev,
						executionTarget: "cloud",
						provider: "cline",
						model: getInitialCloudModel(prev.provider, prev.model),
						apiKey: providerCredentials.cline?.apiKey ?? "",
						workspaceRoot: "",
						cwd: "",
					};
				}
				const captured = localConfigRef.current;
				const local =
					captured ??
					getInitialChatConfig(environmentId, { executionTarget: "local" });
				return {
					...prev,
					provider: local.provider,
					model: local.model,
					apiKey: local.apiKey,
					// Prefer a validated workspace; retain the saved path while discovery
					// is pending so persistence does not overwrite it with an empty value.
					workspaceRoot:
						captured?.workspaceRoot ||
						prev.workspaceRoot ||
						local.workspaceRoot,
					cwd: captured?.cwd || prev.cwd || local.cwd,
					executionTarget: "local",
					repoUrl: undefined,
					branch: undefined,
				};
			});
			if (target === "cloud") {
				setPendingAttachments([]);
			}
		},
		[
			environmentId,
			providerCredentials.cline?.apiKey,
			setConfig,
			cloudAgentsEnabled,
			setPendingAttachments,
		],
	);
	// Automatic fallbacks must not overwrite the user's preference.
	const handleSelectExecutionTarget = useCallback(
		(target: "local" | "cloud") => {
			if (target === "cloud" && !cloudAgentsEnabled) {
				return;
			}
			writeExecutionTargetToWindow(target);
			handleExecutionTargetChange(target);
		},
		[cloudAgentsEnabled, handleExecutionTargetChange],
	);

	// Reset only new composers when the flag turns off; existing sessions attach.
	useEffect(() => {
		if (
			cloudAgentsFlagEnabled !== null &&
			!cloudAgentsEnabled &&
			config.executionTarget === "cloud" &&
			!historySession &&
			!sessionId
		) {
			handleExecutionTargetChange("local");
		}
	}, [
		cloudAgentsEnabled,
		cloudAgentsFlagEnabled,
		config.executionTarget,
		historySession,
		handleExecutionTargetChange,
		sessionId,
	]);

	const handleCloudRepoUrlChange = useCallback(
		(repoUrl: string) => {
			setConfig((prev) =>
				prev.repoUrl === repoUrl ? prev : { ...prev, repoUrl },
			);
		},
		[setConfig],
	);

	const handleCloudBranchChange = useCallback(
		(branch: string) => {
			setConfig((prev) =>
				prev.branch === branch ? prev : { ...prev, branch },
			);
		},
		[setConfig],
	);

	const attachmentList = useMemo(
		() =>
			pendingAttachments.map((file, index) => ({
				id: `${file.name}:${file.size}:${file.lastModified}:${index}`,
				name: file.name,
				isImage: imageAttachmentMediaType(file) !== undefined,
				size: file.size,
			})),
		[pendingAttachments],
	);
	const handleRemoveAttachment = useCallback(
		(id: string) => {
			setPendingAttachments((prev) =>
				prev.filter((file, index) => {
					const fileId = `${file.name}:${file.size}:${file.lastModified}:${index}`;
					return fileId !== id;
				}),
			);
		},
		[setPendingAttachments],
	);
	const handleAbort = useCallback(() => {
		void abort();
	}, [abort]);
	const handleModelChange = useCallback(
		(nextModel: string) => {
			setConfig((prev) =>
				prev.model === nextModel ? prev : { ...prev, model: nextModel },
			);
		},
		[setConfig],
	);
	const handleModeToggle = useCallback(
		() =>
			setConfig((prev) => ({
				...prev,
				mode: prev.mode === "plan" ? "act" : "plan",
			})),
		[setConfig],
	);
	const handleProviderChange = useCallback(
		(nextProvider: string) =>
			setConfig((prev) => {
				const selected = providerCredentials[nextProvider];
				const nextApiKey = selected?.apiKey ?? "";
				if (
					prev.provider === nextProvider &&
					prev.apiKey === nextApiKey &&
					prev.providerAuth === selected?.auth
				) {
					return prev;
				}
				return {
					...prev,
					provider: nextProvider,
					apiKey: nextApiKey,
					providerAuth: selected?.auth,
				};
			}),
		[providerCredentials, setConfig],
	);
	const handleSendPrompt = useCallback(
		(prompt: string) => void handleSend(prompt),
		[handleSend],
	);
	const canSendPolish =
		polishToSend !== null &&
		sameFolder(polishToSend.folder, activeWorkspaceCwd) &&
		chatTransportState === "connected" &&
		workspaceTrust.status === "trusted";
	useEffect(() => {
		if (!canSendPolish || !polishToSend) return;
		setPolishToSend(null);
		void handleSend(polishToSend.prompt);
	}, [canSendPolish, handleSend, polishToSend]);
	// A card's job goes out the way a reply does, once the page is ready.
	const card = home.cardToStart;
	const onCardStarted = home.onCardStarted;
	// Never before the page has moved to the card's own folder.
	const cardFolderReady = sameFolder(
		home.project?.folder ?? "",
		activeWorkspaceCwd,
	);
	useEffect(() => {
		if (!card || !home.visible || card.projectId !== projectId) return;
		if (!cardFolderReady) return;
		onCardStarted();
		setReplyToSend(card.prompt);
	}, [card, cardFolderReady, home.visible, onCardStarted, projectId]);
	const handleOpenHandoffProgressLink = useCallback(() => {
		if (!handoffUi || !("dashboardUrl" in handoffUi) || !handoffUi.dashboardUrl)
			return;
		const { dashboardUrl, sessionId: targetSessionId } = handoffUi;
		void (async () => {
			if (cloudAgentsEnabled && targetSessionId && onOpenSessionById) {
				const opened = await onOpenSessionById(targetSessionId, {
					silent: true,
					expectedActiveThreadId: threadId,
				});
				if (!opened || opened.opened) return;
			}
			await openExternalUrl(dashboardUrl);
		})().catch(() =>
			toast({
				title: "Unable to open the browser",
				description: `Open the cloud task: ${dashboardUrl}`,
				variant: "destructive",
			}),
		);
	}, [handoffUi, cloudAgentsEnabled, onOpenSessionById, threadId]);

	const firstUserMessage = messages.find(
		(message) => message.role === "user",
	)?.content;
	const metadataTitle =
		(isCloudSession && getSessionMetadataTitle(liveHistorySession?.metadata)) ||
		manualTitle ||
		getSessionMetadataTitle(visibleHistorySession?.metadata);
	const threadTitle = toThreadTitle({
		title: hideDeletedSessionUi ? undefined : metadataTitle,
		prompt: hideDeletedSessionUi
			? undefined
			: (visibleHistorySession?.prompt ?? firstUserMessage),
	});
	const activeSessionForTitle = hideDeletedSessionUi
		? null
		: (sessionId ?? visibleHistorySession?.sessionId ?? null);
	const showingHistoryPreview =
		isCloudSession &&
		isHydratingSession &&
		messages.length === 0 &&
		historyPreview.length > 0;
	const displayedMessages = hideDeletedSessionUi
		? []
		: showingHistoryPreview
			? historyPreview
			: messages;
	const displayedError = hideDeletedSessionUi ? null : error;
	const cloudSessionError = isCloudSession
		? parseCloudSessionError(displayedError)
		: null;
	const importedFromTool = readImportedFromTool(
		visibleHistorySession?.metadata,
	);
	const displayedStatus = hideDeletedSessionUi ? "idle" : status;
	const displayedSessionId = hideDeletedSessionUi ? null : sessionId;
	const displayedIsSwitching = hideDeletedSessionUi
		? false
		: isHydratingSession;
	// Existing empty sessions are loading or empty, never a fresh prompt.
	const isWelcomeState =
		displayedMessages.length === 0 &&
		!displayedIsSwitching &&
		!displayedError &&
		!isProvisioningCloudSession &&
		!historySession;
	const isSessionActive =
		displayedStatus === "starting" ||
		displayedStatus === "running" ||
		displayedStatus === "stopping";
	const derivedAgentActivity = useMemo(
		() =>
			buildSessionAgentActivity(
				showingHistoryPreview ? [] : displayedMessages,
				{
					sessionActive: isSessionActive,
				},
			),
		[displayedMessages, isSessionActive, showingHistoryPreview],
	);
	// The roster is read for every displayed session, not gated on the tally
	// above: that tally only sees the newest messages, so gating on it would hide
	// the agents of exactly the long sessions this is most useful for. Opening the
	// panel re-reads; polling is what the active check gates.
	const [agentPanelOpen, setAgentPanelOpen] = useState(false);
	const {
		agents,
		loading: agentsLoading,
		error: agentsError,
	} = useSessionAgents({
		environmentId,
		sessionId: isCloudSession ? null : displayedSessionId,
		panelOpen: agentPanelOpen,
		sessionActive: isSessionActive,
	});
	const agentActivity = useMemo(
		() =>
			mergeAgentActivity(agents, derivedAgentActivity, {
				sessionActive: isSessionActive,
			}),
		[agents, derivedAgentActivity, isSessionActive],
	);
	// A child agent has its own session row, so opening it goes through the same
	// path as any other session — it is just never listed in the sidebar.
	const onOpenAgentSession = useCallback(
		async (agentSessionId: string) => {
			await onOpenSessionById?.(agentSessionId, { environmentId });
		},
		[environmentId, onOpenSessionById],
	);

	const handleRenameTitle = useCallback(
		async (nextTitle: string) => {
			if (!activeSessionForTitle || renamingSession) {
				return;
			}
			setRenamingSession(true);
			try {
				await desktopClient.invoke("update_chat_session_title", {
					sessionId: activeSessionForTitle,
					environmentId,
					title: nextTitle,
				});
				const normalizedTitle = nextTitle.trim();
				setManualTitle(normalizedTitle);
				onUpdateSessionMetadata?.(activeSessionForTitle, {
					...(historySession?.metadata ?? {}),
					title: normalizedTitle || undefined,
				});
				window.dispatchEvent(
					new CustomEvent("cline:session-title-updated", {
						detail: {
							sessionId: activeSessionForTitle,
							environmentId,
							title: normalizedTitle,
						},
					}),
				);
			} catch (error) {
				toast({
					title: "Rename failed",
					description: humanizeCloudSessionError(
						error instanceof Error ? error.message : String(error),
					),
					variant: "destructive",
				});
			} finally {
				setRenamingSession(false);
			}
		},
		[
			activeSessionForTitle,
			environmentId,
			historySession?.metadata,
			onUpdateSessionMetadata,
			renamingSession,
		],
	);

	const resolvedWorkspaceRoot = config.workspaceRoot || config.cwd || "";
	const workspaceContextValue = useMemo(
		() => ({
			workspaceRoot: resolvedWorkspaceRoot,
			workspaces,
			listWorkspaces,
			refreshWorkspaces,
			switchWorkspace,
			pickWorkspaceDirectory,
			selectChat,
		}),
		[
			resolvedWorkspaceRoot,
			workspaces,
			listWorkspaces,
			refreshWorkspaces,
			switchWorkspace,
			pickWorkspaceDirectory,
			selectChat,
		],
	);

	const pullRequestSource = useMemo(
		() => ({ cwd: resolvedWorkspaceRoot, branch: gitBranch }),
		[resolvedWorkspaceRoot, gitBranch],
	);

	// Fetch the panel's code as soon as a session could show it, so the first
	// toggle opens it without waiting on the chunk.
	const mayBrowseFiles =
		!isCloudSession && Boolean(resolvedWorkspaceRoot) && !isWelcomeState;
	useEffect(() => {
		if (mayBrowseFiles) {
			void loadProjectFilesPanel();
			void loadChangesPanel();
		}
	}, [mayBrowseFiles]);

	// Each turn adds a user message and each tool call a tool message, so the
	// key changes with every turn and every edit mid-turn.
	const activityKey = useMemo(() => {
		let users = 0;
		let tools = 0;
		for (const message of messages) {
			if (message.role === "user") users++;
			else if (message.role === "tool") tools++;
		}
		return `${users}:${tools}`;
	}, [messages]);
	const jobUndo = useJobUndo({
		enabled: mayBrowseFiles && !isSessionActive,
		environmentId,
		sessionId,
		refreshKey: `${status}:${activityKey}`,
	});
	const { changes: sessionChanges, current: sessionChangesCurrent } =
		useSessionChanges({
			enabled: mayBrowseFiles,
			environmentId,
			sessionId,
			cwd: config.cwd || resolvedWorkspaceRoot,
			// Tool calls and turn boundaries both move the working tree; the tool-event
			// diff only refreshes when a turn ends, so it can't drive this.
			refreshKey: `${status}:${activityKey}:${jobUndo.state?.state ?? ""}`,
		});
	// Git checkpoints when the workspace has them, otherwise the tool-event
	// reconstruction.
	const headerDiff = useMemo(
		() =>
			sessionChanges?.session
				? sumChanges(sessionChanges.session.files)
				: { additions: summary.additions, deletions: summary.deletions },
		[sessionChanges, summary.additions, summary.deletions],
	);

	const isAppReady =
		chatTransportState === "connected" &&
		providersLoaded &&
		workspacesLoaded &&
		workspaceTrust.status !== "checking";

	if (!isAppReady) {
		return (
			<div className="flex h-full flex-1 flex-col items-center justify-center gap-3 bg-background text-foreground">
				<div className="h-5 w-5 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
				<p className="text-sm text-muted-foreground">
					{chatTransportState === "unavailable"
						? "Desktop backend unavailable"
						: chatTransportState !== "connected"
							? "Connecting..."
							: "Loading..."}
				</p>
				{chatTransportError ? (
					<p className="max-w-xl px-6 text-center text-xs text-muted-foreground">
						{chatTransportError}
					</p>
				) : null}
			</div>
		);
	}

	if (workspaceTrust.status === "untrusted") {
		return (
			<WorkspaceTrustGate
				onDecline={
					sessionId || historySession
						? undefined
						: projectId
							? home.onShowProjects
							: () => void selectChat()
				}
				onTrust={workspaceTrust.trust}
				path={activeWorkspaceCwd}
			/>
		);
	}

	const project = home.project;
	// Folder, repository and branch controls remain for other computers.
	const isHome = isWelcomeState && isLocal && !isCloudSession;
	const chooseProjectFolder = (folder: string) => {
		if (!folder) return void selectChat();
		void switchWorkspace(folder).then((found) => {
			if (!found)
				toast({
					title: "Nimble could not find that folder",
					description: "It may have been moved, renamed or disconnected.",
					variant: "destructive",
				});
		});
	};
	const writeExample = (request: string) => {
		const written = draftRef.current.text.trim();
		const replace =
			!written || JOBS.some(({ examples }) => examples.includes(written));
		setPromptInput(replace ? request : `${written}\n${request}`);
		setJob((current) => jobForExample(request, current));
		requestPromptInputFocus();
	};
	const askAbout = (passage: string) => {
		const written = draftRef.current.text.trimEnd();
		setPromptInput(written ? `${written}\n${passage}\n` : `${passage}\n`);
		requestPromptInputFocus();
	};
	// A receipt names files from the top of the folder Nimble keeps copies of.
	const conversationProject = isLocal
		? home.projects.projects.find(
				({ folder }) => folder === (project?.folder ?? resolvedWorkspaceRoot),
			)
		: undefined;
	const openReceiptDocument = (path: string) => {
		if (!conversationProject) return reviewLastTurn(path);
		const root = sessionChanges?.root ?? conversationProject.folder;
		const local = `${root}/${path}`.slice(
			`${conversationProject.folder}/`.length,
		);
		showDocument(conversationProject.id, local);
	};
	const polishing = isHome && !project && job === POLISH;
	const pickedProject = projectForFolder(
		home.projects.projects,
		resolvedWorkspaceRoot,
	);
	const startsPolish = polishing && Boolean(fileToPolish(pendingAttachments));
	const analysing =
		isHome &&
		!project &&
		job === ANALYSE &&
		Boolean(fileToAnalyse(pendingAttachments));
	const startNote = polishing
		? polishNote(pendingAttachments, pickedProject, resolvedWorkspaceRoot)
		: analysing
			? analyseNote(pendingAttachments, pickedProject, resolvedWorkspaceRoot)
			: undefined;
	/** Keeps the added files in a project, then sends from there. */
	const startWithFile = async (words: string) => {
		if (preparingPolish.current) return;
		preparingPolish.current = true;
		try {
			const ready = await (analysing ? prepareAnalyse : preparePolish)({
				files: pendingAttachments,
				project: pickedProject,
				folder: resolvedWorkspaceRoot,
				words: words.trim(),
				create: home.projects.create,
			});
			setPendingAttachments([]);
			// Kept in the box until it is sent, so nothing is lost on the way.
			setPromptInput(ready.prompt);
			setWorkspacePath(ready.folder);
			setPolishToSend(ready);
			if ("projectId" in ready) showDocument(ready.projectId, ready.path);
		} catch (cause) {
			setPromptInput(words);
			toast({
				title: "Nimble could not add your file",
				description: plainError(cause, "Try again."),
				variant: "destructive",
			});
		} finally {
			preparingPolish.current = false;
		}
	};
	const chatComposer = (
		<ChatInputBar
			sessionId={sessionId}
			acceptDrops={home.visible}
			readOnly={
				isCloudSessionExpired ||
				showingHistoryPreview ||
				project?.folderFound === false
			}
			startControl={
				isHome && !project ? (
					<ProjectPicker
						folder={resolvedWorkspaceRoot}
						onChange={chooseProjectFolder}
						onChooseFolder={() =>
							void pickWorkspaceDirectory()
								.then((folder) => folder && chooseProjectFolder(folder))
								.catch((cause) =>
									toast({
										title: "Nimble could not open your folders",
										description:
											cause instanceof Error ? cause.message : String(cause),
										variant: "destructive",
									}),
								)
						}
						projects={home.projects.projects}
					/>
				) : undefined
			}
			attachments={attachmentList}
			filesAreEnough={startsPolish}
			cloudHandoffAvailable={cloudAgentsEnabled}
			environmentId={environmentId}
			hasRunningAgents={agentActivity.running > 0}
			onAbort={handleAbort}
			onAttachFiles={handleAddFiles}
			onListGitBranches={listGitBranches}
			onRemoveAttachment={handleRemoveAttachment}
			onSwitchGitBranch={switchGitBranch}
			onModelChange={handleModelChange}
			onModeToggle={handleModeToggle}
			onPromptInputChange={handlePromptInputChange}
			onOpenModelSettings={onOpenModelSettings}
			onOpenLocalModels={onOpenLocalModels}
			onReasoningChange={handleReasoningChange}
			onSteerPromptInQueue={steerPromptInQueue}
			onEditPromptInQueue={updatePromptInQueue}
			onRemovePromptInQueue={handleRemoveQueuedPrompt}
			onProviderChange={handleProviderChange}
			onSend={
				startsPolish || analysing
					? (words) => void startWithFile(words)
					: handleSendPrompt
			}
			gitBranch={gitBranch}
			cloudBranch={config.branch}
			executionTarget={isCloudSession ? "cloud" : "local"}
			hasActiveSession={Boolean(sessionId)}
			repoUrl={config.repoUrl}
			model={config.model}
			modelContextWindow={modelContextWindow}
			mode={config.mode}
			promptsInQueue={promptsInQueue}
			promptDraft={promptDraft}
			provider={config.provider}
			reasoningEffort={config.reasoningEffort}
			status={status}
			placeholder={
				showingHistoryPreview
					? "Opening the conversation…"
					: !isWelcomeState
						? undefined
						: project
							? `Ask for the next thing on ${project.name}`
							: job === null
								? "Ask for anything, or drop a file anywhere in this window"
								: JOBS[job]?.placeholder
			}
			isCompacting={isCompacting}
			summary={summary}
			thinking={config.thinking}
			variant={isWelcomeState ? "welcome" : "conversation"}
		/>
	);
	const composer = (
		<div className="w-full">
			{handoffUi && sourceSessionId && (
				<CloudHandoffStatus
					state={handoffUi}
					onOpenCloud={handleOpenHandoffProgressLink}
					onRestoreDraft={handleRestoreHandoffDraft}
					onConnectGitHub={openGitHubConnect}
					onDismiss={() =>
						onHandoffUiAction({ type: "dismiss", sourceSessionId })
					}
				/>
			)}
			{/* Always wrapped, so the request box is never remounted. */}
			<div className={isWelcomeState ? "n-start" : undefined}>
				{isWelcomeState ? (
					<StartPanelTop
						hasFiles={pendingAttachments.length > 0}
						job={job}
						onExample={writeExample}
						onSelectJob={setJob}
						showJobs={!project}
					/>
				) : null}
				{chatComposer}
				{startNote ? (
					<p
						aria-live="polite"
						className="px-4 pb-3 text-[12.5px] text-muted-foreground"
					>
						{startNote}
					</p>
				) : null}
			</div>
		</div>
	);

	const { history, needsYou } = home;
	const historyReady = history.hasLoadedHistory && !home.projects.isLoading;
	const firstDay =
		historyReady &&
		history.threads.length === 0 &&
		home.projects.projects.length === 0 &&
		!home.projects.error;
	const scoped = project
		? forProject(project, history.threads, needsYou.items)
		: { threads: history.threads, items: needsYou.items };
	const waiting = (
		<NeedsYou
			emptyText={
				project ? undefined : "When Nimble needs a decision, it appears here."
			}
			error={needsYou.error}
			items={scoped.items}
			onAllow={needsYou.allow}
			onAnswer={needsYou.answer}
			onDismiss={needsYou.dismiss}
			onOpen={home.onOpenItem}
			projects={project ? undefined : home.projects.projects}
			threads={history.threads}
		/>
	);
	const heading = project ? (
		<>
			<ProjectHeading
				onBack={home.onShowProjects}
				onPickFolder={pickLocalFolder}
				onTab={(tab) => {
					if (tab === "board") home.onShowBoard(project.id);
				}}
				onUpdate={(patch) => home.projects.update(project.id, patch)}
				project={project}
			/>
			{scoped.items.length > 0 || needsYou.error ? (
				<div className="mt-7">{waiting}</div>
			) : null}
		</>
	) : (
		<TodayHeading firstDay={firstDay} waiting={needsYou.items.length} />
	);
	const panels = project ? (
		<ProjectPanels
			key={project.id}
			mayHaveOlder={history.mayHaveMoreSessions}
			onLoadOlder={home.onLoadOlder}
			onOpenThread={home.onOpenThread}
			onOpenDocument={(path) => showDocument(project.id, path)}
			onRemove={() => home.projects.remove(project.id)}
			onUpdate={(patch) => home.projects.update(project.id, patch)}
			project={project}
			threads={scoped.threads}
			waiting={scoped.items}
		/>
	) : historyReady ? (
		<>
			{home.projects.error ? (
				<p className="mt-6 text-sm text-destructive" role="alert">
					{home.projects.error}
				</p>
			) : null}
			<TodayPanels
				continueList={
					history.threads.length > 0 ? (
						<ContinueList
							onOpen={home.onOpenThread}
							projects={home.projects.projects}
							threads={history.threads}
							waiting={home.needsYou.items}
						/>
					) : (
						<p className="text-sm text-muted-foreground">
							Conversations you start appear here.
						</p>
					)
				}
				firstDay={firstDay}
				needsYou={
					<div>
						{waiting}
						<NextTasks
							onOpen={home.onShowBoard}
							projects={home.projects.projects}
							waiting={waitingSessions(home.needsYou.items)}
						/>
					</div>
				}
				onCreateProject={home.onCreateProject}
			/>
		</>
	) : null;

	const cloudConnectUrl =
		cloudSessionError?.code === "github_not_connected"
			? cloudSessionError.connectUrl
			: undefined;
	// Cloud runs have no reachable workspace, and the welcome state has no
	// session to browse alongside yet.
	const canBrowseFiles = mayBrowseFiles;
	const filesPanelVisible = canBrowseFiles && workspacePanel === "files";
	const changesPanelVisible = canBrowseFiles && workspacePanel === "changes";
	const documentVisible = isLocal && workspacePanel === "document";

	return (
		<WorkspaceProvider value={workspaceContextValue}>
			<ClineProviderStageNotice
				provider={config.provider}
				visible={stageNoticeVisible && !isCloudSession}
				onConfigure={() => onOpenModelSettings?.()}
			/>
			{/* Requires `dragDropEnabled: false` on the Tauri window so the native shell does not swallow OS file drags. */}
			<AttachmentDropZone
				className={
					isWelcomeState
						? documentVisible
							? "grid h-full min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)] overflow-hidden"
							: "grid h-full min-h-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden"
						: filesPanelVisible || changesPanelVisible || documentVisible
							? // The panel is placed explicitly in column 2 spanning both
								// rows, so the transcript and composer auto-flow into column 1.
								"grid h-full min-h-0 flex-1 grid-cols-[minmax(0,1fr)_auto] grid-rows-[minmax(0,1fr)_auto] overflow-hidden"
							: "grid h-full min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] overflow-hidden"
				}
				disabled={
					isCloudSessionExpired ||
					showingHistoryPreview ||
					!home.visible ||
					project?.folderFound === false
				}
				description={
					isCloudSession
						? "Images will be added to your next message"
						: undefined
				}
				onAttachFiles={handleAddFiles}
			>
				{!isWelcomeState ? (
					<WindowTitleBarContent>
						<div className="cline-view-enter z-20">
							<AgentHeader
								agentActivity={isCloudSession ? undefined : agentActivity}
								agents={isCloudSession ? undefined : agents}
								agentsError={agentsError}
								agentsLoading={agentsLoading}
								onAgentsOpenChange={setAgentPanelOpen}
								onOpenAgentSession={onOpenAgentSession}
								onOpenParentSession={onOpenAgentSession}
								parentSession={hideDeletedSessionUi ? undefined : parentSession}
								canEditTitle={
									Boolean(activeSessionForTitle) && !isProvisioningCloudSession
								}
								canDeleteSession={Boolean(activeSessionToDelete)}
								deletingSession={deletingSession}
								diff={isCloudSession ? undefined : headerDiff}
								onDeleteSession={requestDeleteSession}
								onNewThread={onNewThread}
								onToggleFiles={canBrowseFiles ? toggleFilesPanel : undefined}
								filesOpen={filesPanelVisible}
								pullRequest={isCloudSession ? undefined : pullRequestSource}
								onToggleChanges={
									canBrowseFiles ? toggleChangesPanel : undefined
								}
								changesOpen={changesPanelVisible}
								onRenameTitle={handleRenameTitle}
								renamingTitle={renamingSession}
								status={headerStatus}
								title={threadTitle}
								onToggleTerminal={
									terminalEnabled ? terminal?.onToggle : undefined
								}
								terminalOpen={terminalEnabled && terminal?.open}
								terminalShortcut={terminal?.shortcut}
							/>
						</div>
					</WindowTitleBarContent>
				) : null}
				<WelcomeScreen
					active={isWelcomeState}
					body={
						isCloudSession &&
						displayedIsSwitching &&
						displayedMessages.length === 0 ? (
							// Keep opening an existing cloud session visually continuous.
							<CloudProvisioningPane phase="Opening session..." />
						) : (
							<ChatMessages
								onAnswerAskQuestion={handleAnswerAskQuestion}
								onApproveToolApproval={handleApproveToolApproval}
								onRejectToolApproval={handleRejectToolApproval}
								chatTransportState={chatTransportState}
								activityLabel={activityLabel}
								error={cloudSessionError?.message ?? displayedError}
								errorAction={
									cloudConnectUrl
										? {
												label: "Connect GitHub",
												onClick: () => openGitHubConnect(cloudConnectUrl),
											}
										: undefined
								}
								importedFromTool={importedFromTool}
								messages={displayedMessages}
								onEditMessage={isCloudSession ? undefined : handleEditMessage}
								onRestoreCheckpoint={
									isCloudSession ? undefined : handleRestoreCheckpoint
								}
								onForkSession={isCloudSession ? undefined : handleForkSession}
								onProceedWhileRunning={
									isCloudSession ? undefined : proceedWhileRunning
								}
								startingLabel={
									isProvisioningCloudSession
										? provisioningPhase
										: isCloudSession && !displayedSessionId
											? provisioningPhase
											: undefined
								}
								onFixCredentials={handleFixCredentials}
								lastTurnChanges={
									canBrowseFiles && sessionChangesCurrent
										? sessionChanges?.lastTurn
										: undefined
								}
								jobUndo={jobUndo}
								afterLastTurn={
									conversationProject && displayedSessionId ? (
										<PolishOffer
											onAgain={(name) => handleSendPrompt(`Polish "${name}".`)}
											onOpenDocument={showDocument}
											sessionId={displayedSessionId}
											working={isSessionActive}
										/>
									) : undefined
								}
								onOpenDocument={
									conversationProject ? openReceiptDocument : undefined
								}
								onReviewLastTurn={canBrowseFiles ? reviewLastTurn : undefined}
								pendingToolApprovals={pendingToolApprovals}
								pendingAskQuestions={pendingAskQuestions}
								sessionId={displayedSessionId}
								streamingMessageId={activeAssistantMessageId}
								isHistoryPreview={showingHistoryPreview}
								isSessionSwitching={
									displayedIsSwitching && !showingHistoryPreview
								}
								status={
									isProvisioningCloudSession ? "starting" : displayedStatus
								}
							/>
						)
					}
					composer={composer}
					heading={heading}
					panels={panels}
					showFolderControls={!isHome}
					environmentSelector={
						project ||
						(isHome && environmentProfiles.length === 0) ? undefined : (
							<EnvironmentSelector
								activeEnvironmentId={environmentId}
								cloudEnabled={cloudAgentsEnabled}
								executionTarget={isCloudSession ? "cloud" : "local"}
								onSelectExecutionTarget={handleSelectExecutionTarget}
								loading={environmentProfilesLoading}
								onAddSshHost={onAddSshHost}
								onSelectEnvironment={onSelectEnvironment}
								profiles={environmentProfiles}
							/>
						)
					}
					gitBranch={gitBranch}
					notice={
						providersLoaded &&
						hasConnectedProvider === false &&
						onOpenSetup &&
						onOpenModelSettings ? (
							<WelcomeSetupNotice
								onOpenModelSettings={onOpenModelSettings}
								onOpenSetup={onOpenSetup}
							/>
						) : undefined
					}
					onListGitBranches={listGitBranches}
					onOpenSession={
						onOpenSessionById
							? async (sessionId) => {
									await onOpenSessionById(sessionId);
								}
							: undefined
					}
					onSwitchGitBranch={switchGitBranch}
					executionTarget={isCloudSession ? "cloud" : "local"}
					repoUrl={config.repoUrl ?? ""}
					cloudBranch={config.branch ?? ""}
					onRepoUrlChange={handleCloudRepoUrlChange}
					onCloudBranchChange={handleCloudBranchChange}
					cloudAgentsEnabled={
						cloudAgentsEnabled ||
						(cloudAgentsFlagEnabled === null &&
							config.executionTarget === "cloud")
					}
					bottomInset={terminalEnabled && terminal?.open ? terminal.height : 0}
				/>
				{documentVisible &&
				openDocument &&
				SPREADSHEET.test(openDocument.path) ? (
					<SheetPanel
						key={`${openDocument.projectId}:${openDocument.path}`}
						onClose={closeDocument}
						path={openDocument.path}
						projectId={openDocument.projectId}
					/>
				) : documentVisible &&
					openDocument &&
					!/\.docx$/i.test(openDocument.path) ? (
					<FilePanel
						key={`${openDocument.projectId}:${openDocument.path}`}
						onClose={closeDocument}
						onOpen={(path) => showDocument(openDocument.projectId, path)}
						path={openDocument.path}
						projectId={openDocument.projectId}
					/>
				) : documentVisible && openDocument ? (
					<DocumentPanel
						key={`${openDocument.projectId}:${openDocument.path}`}
						onAsk={askAbout}
						onClose={closeDocument}
						path={openDocument.path}
						projectId={openDocument.projectId}
						working={isSessionActive}
					/>
				) : null}
				{changesPanelVisible ? (
					<ChangesPanel
						changes={sessionChanges}
						cwd={config.cwd || resolvedWorkspaceRoot}
						environmentId={environmentId}
						fallbackFileDiffs={fileDiffs}
						onClose={toggleChangesPanel}
						onOpenGit={() => setWorkspacePanel("files")}
						onScopeChange={(scope) => {
							setChangesScope(scope);
							setChangesPath(null);
						}}
						onSelectPath={setChangesPath}
						scope={changesScope}
						selectedPath={changesPath}
					/>
				) : null}
				{filesPanelVisible ? (
					<ProjectFilesPanel
						cwd={config.cwd || config.workspaceRoot}
						environmentId={environmentId}
						fileDiffs={fileDiffs}
						onClose={toggleFilesPanel}
						workspaceRoot={resolvedWorkspaceRoot}
					/>
				) : null}
			</AttachmentDropZone>
			{terminalEnabled && terminal?.open ? (
				<TerminalPanel
					cwd={activeWorkspaceCwd}
					height={terminal.height}
					onClose={terminal.onClose}
					onHeightChange={terminal.onHeightChange}
				/>
			) : null}
			<AlertDialog
				open={deleteConfirmOpen}
				onOpenChange={(open) => {
					if (deletingSession) {
						return;
					}
					setDeleteConfirmOpen(open);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete this conversation?</AlertDialogTitle>
						<AlertDialogDescription>
							{isCloudSession
								? "This online conversation and its files will be deleted."
								: "It will be removed from History. Files it made stay where they are."}
							{!isCloudSession &&
							isTaskWorktreePath(config.workspaceRoot || config.cwd || "")
								? ` ${TASK_WORKTREE_DELETE_WARNING}`
								: null}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel disabled={deletingSession}>
							Cancel
						</AlertDialogCancel>
						<AlertDialogAction
							className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
							disabled={deletingSession}
							onClick={() => void handleDeleteSession()}
						>
							{deletingSession ? "Deleting..." : "Delete"}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</WorkspaceProvider>
	);
}
