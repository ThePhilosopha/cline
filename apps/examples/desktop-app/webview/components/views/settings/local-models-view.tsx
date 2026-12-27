"use client";

import {
	DEFAULT_LOCAL_CONTEXT_WINDOW,
	describeModelPlacement,
	describeUnloadTime,
	evaluateLocalModelFit,
	formatContext,
	formatGb,
	formatMemory,
	getLocalContextWindowOptions,
	getLocalMemoryBudget,
	getLocalModelPageUrl,
	getLocalModelToUnload,
	getMachineMemoryBytes,
	getRecommendedLocalModel,
	isLocalRuntime,
	LOCAL_MODEL_CATALOG,
	LOCAL_MODEL_PULL_PROGRESS_EVENT,
	LOCAL_RUNTIMES,
	type LocalHardwareInfo,
	type LocalModelCatalogEntry,
	type LocalModelFit,
	type LocalModelPullProgress,
	type LocalModelsStatus,
	type LocalRuntime,
	normalizeLocalModelName,
	toLocalModelDownloadName,
} from "@cline/shared/browser";
import {
	CircleStop,
	Download,
	Loader2,
	Play,
	SlidersHorizontal,
	Trash2,
	X,
} from "lucide-react";
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Slider } from "@/components/ui/slider";
import { desktopClient, openExternalUrl } from "@/lib/desktop-client";
import {
	readModelSelectionStorageFromWindow,
	selectChatModel,
} from "@/lib/model-selection";
import {
	loadProviderModels,
	publishProviderModels,
} from "@/lib/provider-model-catalog";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "../page-layout";
import { LocalModelDetailsDialog } from "./local-model-details-dialog";
import { LocalRuntimeSetup } from "./local-runtime-setup";
import { SettingsGroup } from "./settings-blocks";

type ModelAction = "using" | "loading" | "unloading" | "deleting";
type InstalledModel = LocalModelsStatus["installed"][number];
type RunningModel = LocalModelsStatus["running"][number];

/** Ollama lists online models beside downloaded ones: "name:120b-cloud" or "name:cloud". */
const isOllamaCloudModel = (name: string) => /[-:]cloud$/.test(name);

const FIT_LABELS: Record<LocalModelFit, { text: string; className: string }> = {
	great: {
		text: "Runs well on this computer",
		className: "text-[var(--n-ok)]",
	},
	slow: {
		text: "Will run slowly on this computer",
		className: "text-foreground",
	},
	"too-large": {
		text: "Too large for this computer",
		className: "",
	},
};

const CAPABILITY_LABELS: Record<string, string> = {
	tools: "Tools",
	thinking: "Thinking",
	vision: "Vision",
};

/** Polling is quicker while waiting for the user to install or start the runtime. */
const WAITING_FOR_RUNTIME_POLL_MS = 3000;
const POLL_MS = 10_000;
const ONLINE_LABEL = "Runs online through Ollama";
export const RUNTIME_STORAGE_KEY = "cline.local-models.runtime.v1";

const RUNTIME_BLURBS: Record<LocalRuntime, string> = {
	ollama: "Lightweight and open source. Runs quietly in the background.",
	lmstudio:
		"Desktop app with its own model browser. Runs MLX models for extra speed on Apple Silicon.",
};

/** The runtime picked here before, else the one Cline is chatting with. */
function readPreferredRuntime(): LocalRuntime | undefined {
	if (typeof window === "undefined") {
		return undefined;
	}
	const saved = window.localStorage.getItem(RUNTIME_STORAGE_KEY);
	if (isLocalRuntime(saved)) {
		return saved;
	}
	const { lastProvider } = readModelSelectionStorageFromWindow();
	return isLocalRuntime(lastProvider) ? lastProvider : undefined;
}

function readChatSelection(): { provider: string; model?: string } {
	const selection = readModelSelectionStorageFromWindow();
	return {
		provider: selection.lastProvider,
		model: selection.lastModelByProvider[selection.lastProvider],
	};
}

function describeHardware(hardware: LocalHardwareInfo): string {
	const memory = `${Math.round(hardware.totalMemoryGb)} GB`;
	if (hardware.unifiedMemory) {
		return `${hardware.cpuModel} · ${memory} unified memory`;
	}
	if (hardware.gpus.length > 0) {
		const gpus = hardware.gpus
			.map((gpu) => `${gpu.name} (${Math.round(gpu.memoryGb)} GB)`)
			.join(", ");
		return `${gpus} · ${memory} RAM`;
	}
	return `${hardware.cpuModel} · ${memory} RAM · No supported GPU detected`;
}

function describeRunning(running: RunningModel) {
	const placement = describeModelPlacement(running);
	return [
		placement ? `Loaded ${placement}` : "Loaded",
		formatMemory(running.sizeBytes),
		running.contextLength > 0 ? formatContext(running.contextLength) : "",
		describeUnloadTime(running.expiresAtMs) ?? "",
	]
		.filter(Boolean)
		.join(" · ");
}

function describeInstalled(model: InstalledModel) {
	return [
		formatGb(model.sizeBytes),
		model.parameterSize,
		model.quantization,
		...model.capabilities
			.map((capability) => CAPABILITY_LABELS[capability])
			.filter(Boolean),
		model.contextLength > 0
			? `up to ${formatContext(model.contextLength)}`
			: "",
	]
		.filter(Boolean)
		.join(" · ");
}

function RuntimePicker({
	value,
	runtimes,
	onChange,
}: {
	value: LocalRuntime | undefined;
	runtimes: LocalModelsStatus["runtimes"] | undefined;
	onChange: (runtime: LocalRuntime) => void;
}) {
	return (
		<RadioGroup
			aria-label="Runs with"
			className="gap-0 divide-y divide-border"
			onValueChange={(next) => {
				if (isLocalRuntime(next)) onChange(next);
			}}
			value={value ?? ""}
		>
			{(Object.keys(LOCAL_RUNTIMES) as LocalRuntime[]).map((runtime) => {
				const summary = runtimes?.[runtime];
				return (
					<label
						className="flex cursor-pointer items-start gap-3 px-4 py-3.5 transition-colors hover:bg-surface-hover"
						htmlFor={`local-runtime-${runtime}`}
						key={runtime}
					>
						<RadioGroupItem
							className="mt-0.5"
							id={`local-runtime-${runtime}`}
							value={runtime}
						/>
						<span className="flex min-w-0 flex-1 flex-col gap-1.5">
							<span className="flex items-center justify-between gap-2">
								<span className="text-sm font-semibold text-foreground">
									{LOCAL_RUNTIMES[runtime].name}
								</span>
								{summary ? (
									<span className="flex items-center gap-1.5 text-xs text-muted-foreground">
										<span
											className={cn(
												"inline-block size-2 rounded-full",
												summary.reachable
													? "bg-[var(--n-ok)]"
													: summary.installed
														? "bg-[var(--n-err)]"
														: "bg-muted-foreground/40",
											)}
										/>
										{summary.reachable
											? "Running"
											: summary.installed
												? "Not running"
												: "Not installed"}
									</span>
								) : null}
							</span>
							<span className="text-xs text-muted-foreground">
								{RUNTIME_BLURBS[runtime]}
							</span>
						</span>
					</label>
				);
			})}
		</RadioGroup>
	);
}

/** The runtime's server address and key. */
function ServerSettings({
	runtime,
	baseUrl,
	busy,
	onSave,
}: {
	runtime: LocalRuntime;
	baseUrl: string | undefined;
	/** A model action is running; it would finish against the new address. */
	busy: boolean;
	onSave: (settings: { base_url: string; api_key?: string }) => Promise<void>;
}) {
	const [editing, setEditing] = useState(false);
	const [url, setUrl] = useState("");
	const [apiKey, setApiKey] = useState("");
	const [error, setError] = useState<string>();
	const { name, defaultBaseUrl } = LOCAL_RUNTIMES[runtime];
	const urlId = useId();
	const apiKeyId = useId();

	if (!editing) {
		return (
			<p className="text-xs text-muted-foreground">
				Server address: {baseUrl || defaultBaseUrl} ·{" "}
				<button
					className="cursor-pointer underline underline-offset-2 hover:text-foreground"
					onClick={() => {
						setUrl(baseUrl ?? "");
						setApiKey("");
						setError(undefined);
						setEditing(true);
					}}
					type="button"
				>
					Change
				</button>
			</p>
		);
	}
	return (
		<form
			className="flex max-w-xl flex-col gap-3"
			onSubmit={(event) => {
				event.preventDefault();
				if (busy) {
					return;
				}
				if (url.trim() && !URL.canParse(url.trim())) {
					setError(`${url.trim()} is not a web address.`);
					return;
				}
				onSave({ base_url: url.trim(), ...(apiKey ? { api_key: apiKey } : {}) })
					.then(() => setEditing(false))
					.catch((saveError) =>
						setError(
							saveError instanceof Error
								? saveError.message
								: String(saveError),
						),
					);
			}}
		>
			<label
				className="flex flex-col gap-1 text-xs text-muted-foreground"
				htmlFor={urlId}
			>
				{name} server address
				<Input
					id={urlId}
					onChange={(event) => setUrl(event.target.value)}
					placeholder={`${defaultBaseUrl} (leave empty for the default)`}
					value={url}
				/>
			</label>
			<label
				className="flex flex-col gap-1 text-xs text-muted-foreground"
				htmlFor={apiKeyId}
			>
				Key
				<Input
					id={apiKeyId}
					onChange={(event) => setApiKey(event.target.value)}
					placeholder="Only if the server requires one. Leave empty to keep the saved key."
					type="password"
					value={apiKey}
				/>
			</label>
			{error ? (
				<p className="break-words text-xs text-destructive" role="alert">
					{error}
				</p>
			) : null}
			<div className="flex items-center gap-2">
				<Button
					disabled={busy}
					size="sm"
					title={busy ? "Wait for the current action to finish" : undefined}
					type="submit"
				>
					Save
				</Button>
				<Button
					onClick={() => setEditing(false)}
					size="sm"
					type="button"
					variant="ghost"
				>
					Cancel
				</Button>
			</div>
		</form>
	);
}

export function LocalModelsContent({
	onOpenService,
}: {
	/** Opens the app's connection page, for settings this page does not hold. */
	onOpenService?: (runtime: LocalRuntime) => void;
}) {
	const [runtime, setRuntime] = useState(readPreferredRuntime);
	const runtimeRef = useRef(runtime);
	const refreshGenerationRef = useRef(0);
	const [status, setStatus] = useState<LocalModelsStatus>();
	const [refreshing, setRefreshing] = useState(false);
	const [pulls, setPulls] = useState<Record<string, LocalModelPullProgress>>(
		{},
	);
	const [actions, setActions] = useState<Record<string, ModelAction>>({});
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [chatSelection, setChatSelection] = useState(readChatSelection);
	const [detailsModel, setDetailsModel] = useState<string>();
	const [pendingDelete, setPendingDelete] = useState<InstalledModel>();
	const [customModel, setCustomModel] = useState("");
	/** Context lengths picked here, by model, until they are applied. */
	const [contextChoices, setContextChoices] = useState<Record<string, number>>(
		{},
	);
	const shownRuntime = runtime ?? status?.runtime ?? "ollama";
	const runtimeName = LOCAL_RUNTIMES[shownRuntime].name;
	const normalize = (name: string) =>
		normalizeLocalModelName(shownRuntime, name);
	const activeModel =
		chatSelection.provider === shownRuntime && chatSelection.model
			? normalize(chatSelection.model)
			: undefined;

	const setModelError = useCallback(
		(model: string, message: string | undefined) => {
			setErrors(({ [model]: _, ...rest }) =>
				message ? { ...rest, [model]: message } : rest,
			);
		},
		[],
	);

	const refresh = useCallback(async ({ quiet = false } = {}) => {
		if (!quiet) setRefreshing(true);
		const generation = ++refreshGenerationRef.current;
		try {
			const requested = runtimeRef.current;
			// Without a saved choice, the backend picks whichever runtime is set up.
			const next = await desktopClient.invoke<LocalModelsStatus>(
				"get_local_models_status",
				requested ? { runtime: requested } : undefined,
			);
			if (
				requested !== runtimeRef.current ||
				generation !== refreshGenerationRef.current
			) {
				return;
			}
			if (!requested) {
				runtimeRef.current = next.runtime;
				setRuntime(next.runtime);
			}
			setStatus(next);
			// Downloads keep running in the backend while this page is closed.
			setPulls((prev) =>
				Object.fromEntries(
					next.activePulls.map((pull) => [
						pull.model,
						prev[pull.model] ?? pull,
					]),
				),
			);
		} catch (error) {
			console.error("Failed to read local models status:", error);
		} finally {
			if (!quiet) setRefreshing(false);
		}
	}, []);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(
		() =>
			desktopClient.subscribe(LOCAL_MODEL_PULL_PROGRESS_EVENT, (payload) => {
				const progress = payload as LocalModelPullProgress;
				if (progress.runtime !== runtimeRef.current) {
					return;
				}
				if (!progress.done) {
					setPulls((prev) => ({ ...prev, [progress.model]: progress }));
					return;
				}
				setPulls(({ [progress.model]: _, ...rest }) => rest);
				setModelError(progress.model, progress.error);
				void refresh();
			}),
		[refresh, setModelError],
	);

	const reachable = status?.reachable ?? false;
	// Runtimes can start, stop, load a model for a chat, or unload an idle one at any time.
	useEffect(() => {
		const timer = window.setInterval(
			() => void refresh({ quiet: true }),
			reachable ? POLL_MS : WAITING_FOR_RUNTIME_POLL_MS,
		);
		const onFocus = () => void refresh({ quiet: true });
		window.addEventListener("focus", onFocus);
		return () => {
			window.clearInterval(timer);
			window.removeEventListener("focus", onFocus);
		};
	}, [reachable, refresh]);

	const selectRuntime = (next: LocalRuntime) => {
		window.localStorage.setItem(RUNTIME_STORAGE_KEY, next);
		if (next === runtimeRef.current) {
			return;
		}
		runtimeRef.current = next;
		setRuntime(next);
		setStatus(undefined);
		setPulls({});
		setErrors({});
		void refresh();
	};

	const saveServerSettings = async (settings: {
		base_url: string;
		api_key?: string;
	}) => {
		// Actions go to whichever address is saved, so the old server's models leave the screen first.
		refreshGenerationRef.current++;
		setStatus(undefined);
		setPulls({});
		setErrors({});
		setPendingDelete(undefined);
		try {
			await desktopClient.invoke("save_provider_settings", {
				provider: shownRuntime,
				...settings,
			});
		} finally {
			void refresh();
		}
	};

	const startRuntime = async () => {
		const { started } = await desktopClient.invoke<{ started: boolean }>(
			"start_local_runtime",
			{ runtime: shownRuntime },
			{ timeoutMs: 75_000 },
		);
		await refresh();
		if (!started) {
			throw new Error(
				`${runtimeName} didn't respond in time. Try opening it yourself.`,
			);
		}
	};

	const runAction = useCallback(
		async (model: string, action: ModelAction, run: () => Promise<unknown>) => {
			setActions((prev) => ({ ...prev, [model]: action }));
			setModelError(model, undefined);
			try {
				await run();
			} catch (error) {
				setModelError(
					model,
					error instanceof Error ? error.message : String(error),
				);
			} finally {
				setActions(({ [model]: _, ...rest }) => rest);
				void refresh();
			}
		},
		[refresh, setModelError],
	);

	const startPull = useCallback(
		async (model: string) => {
			setModelError(model, undefined);
			try {
				const progress = await desktopClient.invoke<LocalModelPullProgress>(
					"pull_local_model",
					{ runtime: runtimeRef.current, model },
				);
				setPulls((prev) => ({ ...prev, [model]: prev[model] ?? progress }));
			} catch (error) {
				setModelError(
					model,
					error instanceof Error ? error.message : String(error),
				);
			}
		},
		[setModelError],
	);

	const isOnline = (model: string) =>
		shownRuntime === "ollama" && isOllamaCloudModel(model);
	const titleFor = (name: string, model: InstalledModel) =>
		catalogEntryFor(name)?.name ?? model.displayName ?? model.name;

	const catalogEntryFor = (model: string) =>
		LOCAL_MODEL_CATALOG.find(
			(entry) => normalize(entry.ids[shownRuntime]) === model,
		);

	const contextWindowFor = (model: string) => {
		if (model === activeModel && status?.contextWindow) {
			return status.contextWindow;
		}
		return (
			catalogEntryFor(model)?.contextWindow ?? DEFAULT_LOCAL_CONTEXT_WINDOW
		);
	};

	const loadModel = (model: string, contextWindow: number) =>
		// Loading a large model can take minutes.
		desktopClient.invoke(
			"load_local_model",
			{ runtime: shownRuntime, model, contextWindow },
			{ timeoutMs: null },
		);

	const unloadModel = (model: string) =>
		runAction(model, "unloading", () =>
			desktopClient.invoke("unload_local_model", {
				runtime: shownRuntime,
				model,
			}),
		);

	const switchToModel = (model: string, preferredContextWindow: number) =>
		runAction(model, "using", async () => {
			// Runtimes won't load past the model's own limit, so chat mustn't assume more.
			const limit = installed.get(model)?.contextLength;
			const contextWindow = limit
				? Math.min(preferredContextWindow, limit)
				: preferredContextWindow;
			const provider = shownRuntime;
			const previous = getLocalModelToUnload(chatSelection, {
				runtime: provider,
				model,
			});
			await desktopClient.invoke("save_provider_settings", {
				provider,
				settings: { model, contextWindow },
			});
			// The composer only offers providers whose models it knows about.
			publishProviderModels(provider, await loadProviderModels(provider));
			selectChatModel(provider, model);
			setChatSelection({ provider, model });
			// Freed first, so the two models never have to fit in memory together.
			if (previous) {
				await desktopClient
					.invoke("unload_local_model", previous)
					.catch(() => {});
			}
			// Warm the model up so the first message doesn't wait on a cold load.
			await loadModel(model, contextWindow);
		});

	const installed = useMemo(
		() =>
			new Map(
				(status?.installed ?? []).map((model) => [
					normalizeLocalModelName(status?.runtime ?? "ollama", model.name),
					model,
				]),
			),
		[status],
	);
	const running = useMemo(
		() =>
			new Map(
				(status?.running ?? []).map((model) => [
					normalizeLocalModelName(status?.runtime ?? "ollama", model.name),
					model,
				]),
			),
		[status],
	);
	const hardware = status?.hardware;
	const disk = status?.disk;
	const recommended = hardware ? getRecommendedLocalModel(hardware) : undefined;
	const installedBySize = [...installed.entries()].sort(
		([, a], [, b]) => b.sizeBytes - a.sizeBytes,
	);
	const modelsBytes = installedBySize.reduce(
		(sum, [, model]) => sum + model.sizeBytes,
		0,
	);
	const machineMemoryBytes = hardware ? getMachineMemoryBytes(hardware) : 0;
	const loadedBytes = [...running.values()].reduce(
		(sum, model) => sum + model.sizeBytes,
		0,
	);

	const renderModelRow = (
		model: string,
		{
			title,
			entry,
			section,
		}: {
			title: string;
			entry?: LocalModelCatalogEntry;
			section: "recommended" | "downloaded";
		},
	) => {
		const name = normalize(model);
		const installedModel = installed.get(name);
		const runningModel = running.get(name);
		const pull = pulls[model];
		const action = actions[name];
		const error = errors[model] ?? errors[name];
		const isActive = name === activeModel;
		const online = isOnline(name);
		const fit =
			entry && hardware && !online
				? evaluateLocalModelFit(entry.memoryGb, hardware)
				: undefined;
		// Runtimes won't load past the model's own limit.
		const limit = installedModel?.contextLength ?? 0;
		const savedContext = limit
			? Math.min(contextWindowFor(name), limit)
			: contextWindowFor(name);
		const contextWindow = contextChoices[name] ?? savedContext;
		const contextOptions = getLocalContextWindowOptions(limit);
		const pullPercent =
			pull && pull.total > 0 ? (pull.completed / pull.total) * 100 : 0;
		const notEnoughDisk =
			!!entry && !!disk && entry.sizeGb * 1e9 > disk.freeBytes;
		const diskReason =
			!installedModel && !runningModel && !pull && notEnoughDisk && disk
				? `Not enough disk space (${formatGb(disk.freeBytes)} free)`
				: undefined;

		return (
			<div
				className="flex flex-col gap-2 px-4 py-3.5"
				key={`${section}-${model}`}
			>
				<div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
					<div className="min-w-0 flex-1 basis-56">
						<p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-foreground">
							{title}
							{section === "recommended" && entry && entry === recommended ? (
								<Badge>Recommended for you</Badge>
							) : null}
						</p>
						<p className="text-[13px] text-muted-foreground">
							{online
								? ONLINE_LABEL
								: installedModel
									? `${formatGb(installedModel.sizeBytes)} on disk`
									: runningModel
										? "Loaded"
										: entry
											? `${entry.sizeGb} GB download`
											: ""}
							{installedModel && runningModel && !online ? " · Loaded" : ""}
							{fit && fit !== "too-large" && !diskReason ? (
								<span className={FIT_LABELS[fit].className}>
									{" "}
									· {FIT_LABELS[fit].text}
								</span>
							) : null}
							{fit === "too-large"
								? ` · ${FIT_LABELS[fit].text}`
								: diskReason
									? ` · ${diskReason}`
									: ""}
						</p>
					</div>
					{installedModel ? (
						isActive ? (
							<span className="shrink-0 text-[13px] font-semibold text-[var(--n-ok)]">
								In use
							</span>
						) : (
							<Button
								aria-label={`Use ${title}`}
								className="shrink-0"
								disabled={!!action}
								onClick={() => void switchToModel(name, contextWindow)}
								size="sm"
								type="button"
								variant="outline"
							>
								{action === "using" ? (
									<Loader2 className="animate-spin" />
								) : null}
								Use
							</Button>
						)
					) : runningModel ? null : !pull ? (
						<Button
							aria-label={`Download ${title}`}
							className="shrink-0"
							disabled={!reachable || notEnoughDisk}
							onClick={() => void startPull(model)}
							size="sm"
							type="button"
							variant={entry === recommended ? "default" : "outline"}
						>
							<Download />
							Download
						</Button>
					) : LOCAL_RUNTIMES[shownRuntime].canCancelDownloads ? (
						<Button
							className="shrink-0"
							onClick={() =>
								void desktopClient.invoke("cancel_local_model_pull", {
									runtime: shownRuntime,
									model,
								})
							}
							size="sm"
							type="button"
							variant="outline"
						>
							<X />
							Cancel
						</Button>
					) : null}
				</div>
				{pull ? (
					<div className="flex max-w-md flex-col gap-1">
						<Progress
							aria-label={`Downloading ${name}`}
							className="h-1.5"
							value={pullPercent}
						/>
						<div className="flex justify-between gap-2 text-xs text-muted-foreground">
							<span className="truncate">
								{pull.total > 0
									? `Downloading ${formatGb(pull.completed)} of ${formatGb(pull.total)}`
									: pull.status}
							</span>
							{pull.total > 0 ? <span>{Math.floor(pullPercent)}%</span> : null}
						</div>
					</div>
				) : null}
				{error ? (
					<p className="break-words text-xs text-destructive" role="alert">
						{error}
					</p>
				) : null}
				<details className="text-xs text-muted-foreground">
					<summary className="w-fit cursor-pointer hover:text-foreground">
						More options<span className="sr-only"> for {title}</span>
					</summary>
					<div className="mt-2 flex flex-col gap-2">
						{section === "recommended" && entry ? (
							<p>{entry.description}</p>
						) : null}
						{installedModel ? (
							<div className="flex max-w-md flex-wrap items-center gap-3">
								<span className="shrink-0">
									How much it can remember at once
								</span>
								<Slider
									aria-label={`How much ${name} can remember at once`}
									className="min-w-32 flex-1"
									max={contextOptions.length - 1}
									min={0}
									onValueChange={([index]) =>
										setContextChoices((prev) => ({
											...prev,
											[name]: contextOptions[index],
										}))
									}
									step={1}
									value={[
										Math.max(
											0,
											contextOptions.findIndex(
												(option) => option >= contextWindow,
											),
										),
									]}
								/>
								<span className="w-10 shrink-0 text-foreground">
									{Math.round(contextWindow / 1024)}K
								</span>
								{isActive && contextWindow !== savedContext ? (
									<Button
										disabled={!!action}
										onClick={() => void switchToModel(name, contextWindow)}
										size="sm"
										type="button"
									>
										{action === "using" ? (
											<Loader2 className="animate-spin" />
										) : null}
										Apply
									</Button>
								) : null}
							</div>
						) : null}
						{runningModel ? (
							<p className="text-foreground">{describeRunning(runningModel)}</p>
						) : null}
						<p className="break-words">
							{installedModel
								? `${installedModel.name} · ${describeInstalled(installedModel)}`
								: entry
									? [
											entry.ids[shownRuntime],
											`needs ~${entry.memoryGb} GB memory`,
											formatContext(entry.contextWindow),
											...entry.tags,
										].join(" · ")
									: model}
						</p>
						<div className="flex flex-wrap items-center gap-2">
							{installedModel && !runningModel ? (
								<Button
									disabled={!!action}
									onClick={() =>
										void runAction(name, "loading", () =>
											loadModel(name, contextWindow),
										)
									}
									size="sm"
									type="button"
									variant="outline"
								>
									{action === "loading" ? (
										<Loader2 className="animate-spin" />
									) : (
										<Play />
									)}
									{action === "loading" ? "Loading…" : "Load"}
								</Button>
							) : null}
							{runningModel ? (
								<Button
									disabled={!!action}
									onClick={() => void unloadModel(name)}
									size="sm"
									type="button"
									variant="outline"
								>
									{action === "unloading" ? (
										<Loader2 className="animate-spin" />
									) : (
										<CircleStop />
									)}
									Unload
								</Button>
							) : null}
							{installedModel ? (
								<Button
									onClick={() => setDetailsModel(name)}
									size="sm"
									type="button"
									variant="ghost"
								>
									<SlidersHorizontal />
									Details
								</Button>
							) : null}
							{entry ? (
								<Button
									onClick={() =>
										void openExternalUrl(
											getLocalModelPageUrl(
												shownRuntime,
												entry.ids[shownRuntime],
											),
										)
									}
									size="sm"
									type="button"
									variant="ghost"
								>
									Model page
								</Button>
							) : null}
							{installedModel ? (
								<Button
									disabled={!!action || !installedModel.deletable}
									onClick={() => setPendingDelete(installedModel)}
									size="sm"
									title={
										installedModel.deletable
											? undefined
											: `Nimble can only delete LM Studio Hub models with one variant, on this computer. Remove this one in ${runtimeName}.`
									}
									type="button"
									variant="ghost"
								>
									{action === "deleting" ? (
										<Loader2 className="animate-spin" />
									) : (
										<Trash2 />
									)}
									Delete
								</Button>
							) : null}
						</div>
					</div>
				</details>
			</div>
		);
	};

	const budget = hardware ? getLocalMemoryBudget(hardware) : undefined;
	const notDownloaded = LOCAL_MODEL_CATALOG.filter((entry) => {
		const name = normalize(entry.ids[shownRuntime]);
		return !installed.has(name) && !running.has(name);
	});
	// A model can be running without being in the downloaded list; it still
	// needs a row, or there is no way to unload it.
	const runningOnly = [...running.keys()].filter(
		(name) => !installed.has(name),
	);
	const isTooLarge = (entry: LocalModelCatalogEntry) =>
		!!hardware &&
		!isOnline(normalize(entry.ids[shownRuntime])) &&
		evaluateLocalModelFit(entry.memoryGb, hardware) === "too-large";
	const tooLarge = notDownloaded.filter(isTooLarge);
	const renderCatalogRow = (entry: LocalModelCatalogEntry) =>
		renderModelRow(entry.ids[shownRuntime], {
			title: entry.name,
			entry,
			section: "recommended",
		});
	// Downloads started by name aren't in either list until they finish.
	const isListed = (model: string) =>
		installed.has(normalize(model)) ||
		running.has(normalize(model)) ||
		notDownloaded.some((entry) => entry.ids[shownRuntime] === model);
	const otherPulls = Object.values(pulls).filter(
		(pull) => !isListed(pull.model),
	);
	const otherErrors = Object.entries(errors).filter(
		([model]) => !isListed(model),
	);
	const customModelName = toLocalModelDownloadName(shownRuntime, customModel);
	const deleteName = pendingDelete ? normalize(pendingDelete.name) : undefined;

	const activeInstalled = activeModel ? installed.get(activeModel) : undefined;
	// The setup help comes first while the chosen app cannot be used.
	const setupFirst = !!status && !status.reachable;

	const runsWith = (
		<SettingsGroup key="runs-with" title="Runs with">
			<RuntimePicker
				onChange={selectRuntime}
				runtimes={status?.runtimes}
				value={runtime}
			/>
			{status?.reachable ? null : (
				<div className="px-4 py-3.5">
					<LocalRuntimeSetup
						key={shownRuntime}
						onRefresh={() => void refresh()}
						onStart={startRuntime}
						refreshing={refreshing}
						runtime={shownRuntime}
						status={status}
					/>
				</div>
			)}
			<details className="px-4 py-3.5">
				<summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">
					Technical details
				</summary>
				<div className="mt-3 flex flex-col gap-3 text-xs text-muted-foreground">
					<ServerSettings
						baseUrl={status?.baseUrl}
						busy={Object.keys(actions).length > 0}
						key={`server-${shownRuntime}`}
						onSave={saveServerSettings}
						runtime={shownRuntime}
					/>
					{hardware ? (
						<div>
							<p className="text-foreground">{describeHardware(hardware)}</p>
							{budget ? (
								<p>
									{budget.gpuGb > 0
										? `Models needing up to ~${Math.floor(budget.gpuGb)} GB run fully on the GPU.`
										: "Without a supported GPU, models run on the CPU and respond slowly."}
								</p>
							) : null}
							{running.size > 0 && machineMemoryBytes > 0 ? (
								<p>
									Loaded now: {formatMemory(loadedBytes)} of{" "}
									{formatMemory(machineMemoryBytes)} memory
								</p>
							) : null}
						</div>
					) : null}
					{onOpenService ? (
						<button
							className="w-fit cursor-pointer underline underline-offset-2 hover:text-foreground"
							onClick={() => onOpenService(shownRuntime)}
							type="button"
						>
							All connection settings for {runtimeName}
						</button>
					) : null}
					<p>
						{shownRuntime === "ollama" ? (
							<>
								Models loaded here stay in memory until you unload them. A model
								Ollama loads on its own, when a message arrives for it, is
								unloaded after a few minutes idle (configurable with{" "}
								<code>OLLAMA_KEEP_ALIVE</code>).
							</>
						) : (
							<>
								Models loaded here stay in memory until you unload them. A model
								LM Studio loads on its own, when a message arrives for it, uses
								LM Studio's default memory setting and is unloaded after an hour
								idle.
							</>
						)}
					</p>
				</div>
			</details>
		</SettingsGroup>
	);

	return (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				description="Models you run through Ollama or LM Studio."
				title="On this computer"
			/>
			{[
				setupFirst ? runsWith : null,
				activeModel && activeInstalled ? (
					<SettingsGroup key="in-use" title="In use now">
						<div className="px-4 py-3.5">
							<p className="text-[13px] font-semibold text-foreground">
								{titleFor(activeModel, activeInstalled)}
							</p>
							<p className="text-[13px] text-muted-foreground">
								{isOnline(activeModel)
									? ONLINE_LABEL
									: `${formatGb(activeInstalled.sizeBytes)} on disk${running.has(activeModel) ? " · Loaded and ready" : ""}`}
							</p>
						</div>
					</SettingsGroup>
				) : null,
				installedBySize.length > 0 || runningOnly.length > 0 ? (
					<SettingsGroup
						description={
							installedBySize.length > 0
								? `${installedBySize.length} ${installedBySize.length === 1 ? "model" : "models"}, ${formatGb(modelsBytes)} used${disk ? `, ${formatGb(disk.freeBytes)} free` : ""}`
								: undefined
						}
						key="yours"
						title="Your models"
					>
						{installedBySize.map(([name, model]) =>
							renderModelRow(name, {
								title: titleFor(name, model),
								entry: catalogEntryFor(name),
								section: "downloaded",
							}),
						)}
						{runningOnly.map((name) =>
							renderModelRow(name, {
								title: catalogEntryFor(name)?.name ?? name,
								entry: catalogEntryFor(name),
								section: "downloaded",
							}),
						)}
					</SettingsGroup>
				) : null,
				reachable || notDownloaded.length > 0 ? (
					<SettingsGroup key="more" title="Get another model">
						{reachable ? (
							<div className="px-4 py-3.5">
								<form
									className="flex items-center gap-2"
									onSubmit={(event) => {
										event.preventDefault();
										if (customModelName) {
											void startPull(customModelName);
											setCustomModel("");
										}
									}}
								>
									<Input
										aria-label="Model name or Hugging Face link"
										onChange={(event) => setCustomModel(event.target.value)}
										placeholder="Model name or Hugging Face link"
										value={customModel}
									/>
									<Button
										disabled={!customModelName || !!pulls[customModelName]}
										size="sm"
										type="submit"
										variant="outline"
									>
										<Download />
										Download
									</Button>
								</form>
								{otherPulls.map((pull) => {
									const percent =
										pull.total > 0 ? (pull.completed / pull.total) * 100 : 0;
									return (
										<div
											className="mt-3 flex max-w-md flex-col gap-1"
											key={pull.model}
										>
											<span className="truncate text-[13px] text-foreground">
												{pull.model}
											</span>
											<Progress
												aria-label={`Downloading ${pull.model}`}
												className="h-1.5"
												value={percent}
											/>
											<div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
												<span className="truncate">
													{pull.total > 0
														? `Downloading ${formatGb(pull.completed)} of ${formatGb(pull.total)}`
														: pull.status}
												</span>
												{LOCAL_RUNTIMES[shownRuntime].canCancelDownloads ? (
													<Button
														onClick={() =>
															void desktopClient.invoke(
																"cancel_local_model_pull",
																{ runtime: shownRuntime, model: pull.model },
															)
														}
														size="sm"
														type="button"
														variant="ghost"
													>
														<X />
														Cancel
													</Button>
												) : null}
											</div>
										</div>
									);
								})}
								{otherErrors.map(([model, message]) => (
									<p
										className="mt-2 break-words text-xs text-destructive"
										key={model}
										role="alert"
									>
										{model}: {message}
									</p>
								))}
							</div>
						) : null}
						{notDownloaded
							.filter((entry) => !isTooLarge(entry))
							.map(renderCatalogRow)}
						{tooLarge.length > 0 ? (
							<details>
								<summary className="cursor-pointer px-4 py-3.5 text-[13px] text-muted-foreground hover:text-foreground">
									Too large for this computer ({tooLarge.length})
								</summary>
								<div className="divide-y divide-border border-t border-border">
									{tooLarge.map(renderCatalogRow)}
								</div>
							</details>
						) : null}
					</SettingsGroup>
				) : null,
				setupFirst ? null : runsWith,
			]}

			<LocalModelDetailsDialog
				contextWindow={detailsModel ? contextWindowFor(detailsModel) : 0}
				model={detailsModel}
				onOpenChange={(open) => {
					if (!open) setDetailsModel(undefined);
				}}
				running={detailsModel ? running.get(detailsModel) : undefined}
				runtime={shownRuntime}
				sizeBytes={
					detailsModel ? (installed.get(detailsModel)?.sizeBytes ?? 0) : 0
				}
			/>

			<AlertDialog
				onOpenChange={(open) => {
					if (!open) setPendingDelete(undefined);
				}}
				open={!!pendingDelete}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete {pendingDelete?.name}?</AlertDialogTitle>
						<AlertDialogDescription>
							This frees {formatGb(pendingDelete?.sizeBytes ?? 0)} on your disk.
							You can download it again anytime.
							{deleteName === activeModel
								? " Nimble is set to use this model, so pick another one before your next message."
								: ""}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							className="bg-destructive text-white hover:bg-destructive/90"
							onClick={() => {
								if (deleteName) {
									void runAction(deleteName, "deleting", async () => {
										const args = { runtime: shownRuntime, model: deleteName };
										if (running.has(deleteName)) {
											await desktopClient.invoke("unload_local_model", args);
										}
										await desktopClient.invoke("delete_local_model", args);
									});
								}
							}}
						>
							Delete
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</PageFrame>
	);
}
