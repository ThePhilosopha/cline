import { isLocalRuntime } from "@cline/shared/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { useAccount } from "@/contexts/account-context";
import { useFeatureFlags } from "@/hooks/use-feature-flags";
import {
	isClineManagedProvider,
	isPausedProvider,
} from "@/lib/cline-provider-stage";
import { desktopClient } from "@/lib/desktop-client";
import {
	getProviderAuthKind,
	runProviderOAuthLogin,
} from "@/lib/provider-connection";
import {
	invalidateProviderCatalogCache,
	notifyVoiceInputSettingsChanged,
	publishProviderModels,
} from "@/lib/provider-model-catalog";
import type {
	Provider,
	ProviderCatalogResponse,
	ProviderModelsResponse,
	ProviderSettingsUpdate,
} from "@/lib/provider-schema";
import {
	MarketplaceExplorerView,
	type MarketplaceTypeFilter,
} from "../marketplace-explorer-view";
import { AboutContent } from "./about-view";
import { AccountView } from "./account-view";
import { AddProviderContent, type AddProviderPayload } from "./add-provider";
import { ChannelsContent } from "./channels-view";
import { CustomizeView } from "./customize-view";
import { DebugContent } from "./debug-view";
import { GeneralSettingsContent } from "./general-view";
import { ImportContent } from "./import-view";
import { KeybindingsContent } from "./keybindings-view";
import { LocalModelsContent, RUNTIME_STORAGE_KEY } from "./local-models-view";
import {
	ProviderDetailContent,
	ProviderListContent,
} from "./provider-list-view";
import { RemoteEnvironmentsContent } from "./remote-environments-view";
import { RoutineSchedulesContent } from "./routine-view";
import type { SettingsSection } from "./sections";
import { toSettingsPatch } from "./settings-patch";
import { VoiceInputContent } from "./voice-input-view";

// Nav categories live in ./sections so the always-mounted sidebar can import
// them without pulling this module graph into the initial bundle.
export {
	CUSTOMIZATION_SECTIONS,
	SETTINGS_SECTIONS,
	type SettingsSection,
} from "./sections";

const PROVIDER_CATALOG_CACHE_TTL_MS = 60_000;

let providerCatalogCache: {
	providers: Provider[];
	fetchedAt: number;
} | null = null;

// -----------------------------------------------------------
// Component
// -----------------------------------------------------------

export function SettingsView({
	section,
	onNavigateSection,
	onOpenSession,
	onExportDiagnostics,
}: {
	section: SettingsSection;
	onExportDiagnostics: () => void;
	onNavigateSection: (section: SettingsSection) => void;
	onOpenSession?: (sessionId: string) => void | Promise<void>;
}) {
	const activeNav = section;
	const { refreshAccount } = useAccount();
	const [marketplaceInitialFilter, setMarketplaceInitialFilter] =
		useState<MarketplaceTypeFilter | null>(null);
	const [providers, setProviders] = useState<Provider[]>(
		() => providerCatalogCache?.providers ?? [],
	);
	const [providersLoading, setProvidersLoading] = useState(
		() => !providerCatalogCache,
	);
	const [providerCatalogError, setProviderCatalogError] = useState<
		string | null
	>(null);
	const [modelsLoadingByProvider, setModelsLoadingByProvider] = useState<
		Record<string, boolean>
	>({});
	const [modelsErrorByProvider, setModelsErrorByProvider] = useState<
		Record<string, string | null>
	>({});
	const [oauthSigningProviderId, setOauthSigningProviderId] = useState<
		string | null
	>(null);
	const [selectedProviderId, setSelectedProviderId] = useState<string | null>(
		null,
	);
	const [saveError, setSaveError] = useState<{
		providerId: string;
		message: string;
		reason: string;
	} | null>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const openedProviderRef = useRef<string | null>(null);
	const [addingProvider, setAddingProvider] = useState(false);
	// Bumped by every optimistic provider mutation and catalog load. An
	// in-flight catalog response is discarded when the generation moved on,
	// so an older disk snapshot can never overwrite a newer edit.
	const catalogGenerationRef = useRef(0);
	// Bumped when a failed save resyncs the catalog from disk; keys the
	// detail panel so its local field drafts remount from the reloaded
	// props instead of keeping unpersisted values.
	const [detailResetToken, setDetailResetToken] = useState(0);

	useEffect(() => {
		if (section !== "Providers") {
			setSelectedProviderId(null);
			setAddingProvider(false);
		}
	}, [section]);

	const setProvidersWithCache = useCallback(
		(next: Provider[] | ((prev: Provider[]) => Provider[])) => {
			setProviders((prev) => {
				const resolved =
					typeof next === "function"
						? (next as (prev: Provider[]) => Provider[])(prev)
						: next;
				providerCatalogCache = {
					providers: resolved,
					fetchedAt: Date.now(),
				};
				return resolved;
			});
		},
		[],
	);

	/**
	 * Loads the catalog into view state. Resolves to false when the response
	 * was discarded because a newer mutation or load superseded it while in
	 * flight (so an older disk snapshot never overwrites a newer edit);
	 * callers needing an authoritative resync should retry on false.
	 */
	const loadProviderCatalog = useCallback(async (): Promise<boolean> => {
		const now = Date.now();
		if (
			providerCatalogCache &&
			now - providerCatalogCache.fetchedAt < PROVIDER_CATALOG_CACHE_TTL_MS
		) {
			setProviders(providerCatalogCache.providers);
			setProvidersLoading(false);
			setProviderCatalogError(null);
			return true;
		}

		const generation = ++catalogGenerationRef.current;
		setProvidersLoading(true);
		setProviderCatalogError(null);
		try {
			const payload = await desktopClient.invoke<ProviderCatalogResponse>(
				"list_provider_catalog",
			);
			if (generation !== catalogGenerationRef.current) {
				return false;
			}
			setProvidersWithCache(payload.providers);
		} catch (error) {
			if (generation !== catalogGenerationRef.current) {
				return false;
			}
			const message = error instanceof Error ? error.message : String(error);
			setProviderCatalogError(message);
			setProviders([]);
		} finally {
			setProvidersLoading(false);
		}
		return true;
	}, [setProvidersWithCache]);

	useEffect(() => {
		if (activeNav !== "Providers") {
			return;
		}
		const timeoutId = window.setTimeout(() => {
			void loadProviderCatalog();
		}, 0);
		return () => window.clearTimeout(timeoutId);
	}, [activeNav, loadProviderCatalog]);

	/**
	 * Silently refreshes view state from the authoritative catalog after a
	 * successful save, without toggling the loading screen. Optimistic
	 * mutations can't know sidecar-computed fields (`configured`), so the
	 * Configured badge would otherwise stay stale until a remount. Claims a
	 * new generation like loadProviderCatalog, so overlapping resyncs, loads,
	 * and edits always resolve to the newest snapshot: anything older still
	 * in flight is discarded on arrival.
	 */
	const resyncProviderCatalog = useCallback(async () => {
		const generation = ++catalogGenerationRef.current;
		try {
			const payload = await desktopClient.invoke<ProviderCatalogResponse>(
				"list_provider_catalog",
			);
			if (generation !== catalogGenerationRef.current) {
				return;
			}
			setProvidersWithCache(payload.providers);
		} catch {
			// Background refresh only; the optimistic state remains until the
			// next full load.
		}
	}, [setProvidersWithCache]);

	const persistProviderSettings = useCallback(
		async (
			id: string,
			updates: {
				enabled?: boolean;
				apiKey?: string;
				baseUrl?: string;
				configValues?: ProviderSettingsUpdate["configValues"];
			},
		): Promise<boolean> => {
			setSaveError(null);
			try {
				await desktopClient.invoke("save_provider_settings", {
					provider: id,
					enabled: updates.enabled,
					api_key: updates.apiKey,
					base_url: updates.baseUrl,
					settings: updates.configValues
						? toSettingsPatch(updates.configValues)
						: undefined,
				});
				// Pick up sidecar-computed readiness (`configured`) for the
				// just-saved settings so the Configured badge and count update
				// without a remount.
				void resyncProviderCatalog();
				return true;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				setSaveError({
					providerId: id,
					message: "Nimble could not save this. Check the key and try again.",
					reason: message,
				});
				// The optimistic list update no longer matches disk: resync from
				// the authoritative catalog. Retry when a concurrent edit
				// superseded the in-flight response (that edit performs no
				// reload of its own), then remount the detail panel so its
				// field drafts re-seed from the reloaded state — not before,
				// or they would re-capture the unpersisted optimistic values.
				for (let attempt = 0; attempt < 3; attempt++) {
					providerCatalogCache = null;
					if (await loadProviderCatalog()) {
						break;
					}
				}
				setDetailResetToken((token) => token + 1);
				return false;
			} finally {
				// Keep the shared short-lived catalog cache (composer model
				// selector, onboarding) in sync with the just-saved settings.
				invalidateProviderCatalogCache();
			}
		},
		[loadProviderCatalog, resyncProviderCatalog],
	);

	const connectProvider = useCallback(
		(id: string) => {
			// Persist an (empty) settings entry so the provider is enabled with
			// whatever credentials it resolves at runtime (env vars, local CLI,
			// keyless endpoints).
			catalogGenerationRef.current++;
			setProvidersWithCache((prev) =>
				prev.map((p) => (p.id === id ? { ...p, enabled: true } : p)),
			);
			void persistProviderSettings(id, { enabled: true });
		},
		[persistProviderSettings, setProvidersWithCache],
	);

	const disconnectProvider = useCallback(
		async (id: string) => {
			catalogGenerationRef.current++;
			setProvidersWithCache((prev) =>
				prev.map((p) =>
					p.id === id
						? {
								...p,
								enabled: false,
								apiKey: undefined,
								oauthAccessTokenPresent: false,
							}
						: p,
				),
			);
			const saved = await persistProviderSettings(id, { enabled: false });
			if (saved) {
				// Disconnecting removes the persisted entry (and the sidecar drops
				// a voice-input selection pointing at it); reload so the view and
				// the chat microphone reflect the real on-disk state.
				providerCatalogCache = null;
				notifyVoiceInputSettingsChanged();
				await loadProviderCatalog();
			}
		},
		[loadProviderCatalog, persistProviderSettings, setProvidersWithCache],
	);

	const updateProvider = useCallback(
		(id: string, updates: ProviderSettingsUpdate) => {
			const clineKeyChanged =
				(id === "cline" || id === "cline-pass") &&
				Boolean(updates.apiKey) &&
				updates.apiKey !== providers.find((p) => p.id === id)?.apiKey;
			// Saving settings creates the provider's persisted entry, which is
			// what "connected" means for keyless providers — reflect it locally.
			catalogGenerationRef.current++;
			setProvidersWithCache((prev) =>
				prev.map((p) =>
					p.id === id
						? {
								...p,
								...updates,
								enabled: true,
								configValues: updates.configValues
									? {
											...(p.configValues ?? {}),
											...updates.configValues,
										}
									: p.configValues,
							}
						: p,
				),
			);
			void persistProviderSettings(id, {
				apiKey: updates.apiKey,
				baseUrl: updates.baseUrl,
				configValues: updates.configValues,
			}).then((saved) => {
				// A new Cline key may belong to a different account than the
				// stored identity; fetchMe writes the key's own account back
				// (mirrors onboarding's save-then-verify).
				if (saved && clineKeyChanged) {
					void refreshAccount();
				}
			});
		},
		[persistProviderSettings, providers, refreshAccount, setProvidersWithCache],
	);

	const loadProviderModels = useCallback(
		async (id: string) => {
			setModelsLoadingByProvider((prev) => ({ ...prev, [id]: true }));
			setModelsErrorByProvider((prev) => ({ ...prev, [id]: null }));
			try {
				const payload = await desktopClient.invoke<ProviderModelsResponse>(
					"list_provider_models",
					{
						provider: id,
					},
				);
				setProvidersWithCache((prev) =>
					prev.map((provider) =>
						provider.id === id
							? {
									...provider,
									modelList: payload.models,
									models: payload.models.length,
								}
							: provider,
					),
				);
				publishProviderModels(id, payload.models);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				setModelsErrorByProvider((prev) => ({ ...prev, [id]: message }));
			} finally {
				setModelsLoadingByProvider((prev) => ({ ...prev, [id]: false }));
			}
		},
		[setProvidersWithCache],
	);

	const updateProviderModels = useCallback(
		async (id: string, models: string[]) => {
			setModelsLoadingByProvider((prev) => ({ ...prev, [id]: true }));
			setModelsErrorByProvider((prev) => ({ ...prev, [id]: null }));
			try {
				await desktopClient.invoke("update_provider_models", {
					provider: id,
					models,
				});
				await loadProviderModels(id);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				setModelsErrorByProvider((prev) => ({ ...prev, [id]: message }));
			} finally {
				setModelsLoadingByProvider((prev) => ({ ...prev, [id]: false }));
			}
		},
		[loadProviderModels],
	);

	// Hidden only from the list; saved settings and credentials stay untouched.
	const { capabilities } = useFeatureFlags();
	const visibleProviders = providers.filter(
		(provider) =>
			!isPausedProvider(provider.id) &&
			(capabilities.canUseClineProvider ||
				!isClineManagedProvider(provider.id)),
	);
	const selectedProvider =
		visibleProviders.find((p) => p.id === selectedProviderId) ?? null;
	const openedProviderId = selectedProvider?.id ?? null;

	// Focus follows the page: to the heading on opening a service, back to its
	// row on returning to the list.
	useEffect(() => {
		const previous = openedProviderRef.current;
		openedProviderRef.current = openedProviderId;
		if (openedProviderId === previous) {
			return;
		}
		const root = contentRef.current;
		const target = openedProviderId
			? root?.querySelector("h1")
			: Array.from(
					root?.querySelectorAll<HTMLElement>("[data-provider-row]") ?? [],
				).find((row) => row.dataset.providerRow === previous);
		target?.focus();
	}, [openedProviderId]);

	const usesOAuth = (provider: Provider) =>
		getProviderAuthKind(provider) === "oauth";

	const runOAuthProviderLogin = async (id: string) => {
		setOauthSigningProviderId(id);
		setSaveError(null);
		try {
			const result = await runProviderOAuthLogin(id);
			setProvidersWithCache((prev) =>
				prev.map((provider) =>
					provider.id === id
						? {
								...provider,
								enabled: true,
								oauthAccessTokenPresent: result.accessToken.trim().length > 0,
							}
						: provider,
				),
			);
			// The shared catalog cache (composer selector, welcome setup notice)
			// must learn about the new OAuth connection too, not just this
			// view's local provider state.
			invalidateProviderCatalogCache();
			// Fetch the authoritative post-login snapshot. The resync claims a
			// new generation, so an older load or resync still in flight can't
			// arrive late and overwrite the just-connected state, and its own
			// response also covers any provider saved moments earlier.
			void resyncProviderCatalog();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			setSaveError({
				providerId: id,
				message:
					"Nimble could not sign you in. Try again and finish signing in in your browser.",
				reason: message,
			});
		} finally {
			setOauthSigningProviderId(null);
		}
	};

	const openProviderDetail = (id: string) => {
		setSaveError(null);
		onNavigateSection("Providers");
		setSelectedProviderId(id);
	};

	// Models load only once a service's page is open.
	useEffect(() => {
		if (!openedProviderId) {
			return;
		}
		const timeoutId = window.setTimeout(() => {
			void loadProviderModels(openedProviderId);
		}, 0);
		return () => window.clearTimeout(timeoutId);
	}, [loadProviderModels, openedProviderId]);

	// Ollama and LM Studio are set up on their own page.
	const openServiceFromList = (id: string) => {
		if (!isLocalRuntime(id)) {
			openProviderDetail(id);
			return;
		}
		window.localStorage.setItem(RUNTIME_STORAGE_KEY, id);
		onNavigateSection("Local Models");
	};

	const backToProviderList = () => {
		onNavigateSection("Providers");
		setSelectedProviderId(null);
		setAddingProvider(false);
	};

	const saveNewProvider = useCallback(
		async (payload: AddProviderPayload) => {
			await desktopClient.invoke("add_provider", {
				provider_id: payload.providerId,
				name: payload.name,
				base_url: payload.baseUrl,
				api_key: payload.apiKey,
				headers: payload.headers,
				timeout_ms: payload.timeoutMs,
				models: payload.models,
				default_model_id: payload.defaultModelId,
				models_source_url: payload.modelsSourceUrl,
				capabilities: payload.capabilities,
			});
			invalidateProviderCatalogCache();
			await loadProviderCatalog();
			setAddingProvider(false);
			setSelectedProviderId(payload.providerId);
		},
		[loadProviderCatalog],
	);

	const openAddProvider = () => {
		onNavigateSection("Providers");
		setAddingProvider(true);
	};

	const addProviderDialog = (
		<Dialog
			onOpenChange={(open) => {
				if (!open) {
					setAddingProvider(false);
				}
			}}
			open={addingProvider}
		>
			<DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Add another service</DialogTitle>
					<DialogDescription>
						For services that work like OpenAI. You will need its web address
						and a key.
					</DialogDescription>
				</DialogHeader>
				<AddProviderContent
					existingProviderIds={providers.map((provider) => provider.id)}
					onBack={() => setAddingProvider(false)}
					onSave={saveNewProvider}
				/>
			</DialogContent>
		</Dialog>
	);

	const providerContent = providersLoading ? (
		<div className="flex h-full items-center justify-center">
			<p className="text-sm text-muted-foreground">Loading services...</p>
		</div>
	) : providerCatalogError ? (
		<div className="flex h-full items-center justify-center">
			<p className="max-w-xl px-4 text-center text-sm text-destructive">
				Nimble could not load the services. Restart Nimble and try again. (
				{providerCatalogError})
			</p>
		</div>
	) : selectedProvider ? (
		<ProviderDetailContent
			key={`${selectedProvider.id}:${detailResetToken}`}
			modelsError={modelsErrorByProvider[selectedProvider.id] ?? null}
			modelsLoading={modelsLoadingByProvider[selectedProvider.id] ?? false}
			oauthLoginPending={oauthSigningProviderId === selectedProvider.id}
			onBack={backToProviderList}
			onConnect={() => connectProvider(selectedProvider.id)}
			onDisconnect={() => void disconnectProvider(selectedProvider.id)}
			onLoadModels={() => void loadProviderModels(selectedProvider.id)}
			onUpdateModels={(models) =>
				void updateProviderModels(selectedProvider.id, models)
			}
			onOAuthLogin={
				usesOAuth(selectedProvider)
					? () => void runOAuthProviderLogin(selectedProvider.id)
					: undefined
			}
			onUpdate={(updates) => updateProvider(selectedProvider.id, updates)}
			provider={selectedProvider}
			saveError={
				saveError?.providerId === selectedProvider.id ? saveError : null
			}
		/>
	) : (
		<ProviderListContent
			onAddProvider={openAddProvider}
			onConfigure={openServiceFromList}
			providers={visibleProviders}
		/>
	);

	const content =
		activeNav === "Providers" ? (
			<>
				{providerContent}
				{addProviderDialog}
			</>
		) : activeNav === "Local Models" ? (
			<LocalModelsContent onOpenService={openProviderDetail} />
		) : activeNav === "Voice" ? (
			<VoiceInputContent
				onOpenModelProviders={() => onNavigateSection("Providers")}
			/>
		) : activeNav === "Keybindings" ? (
			<KeybindingsContent />
		) : activeNav === "Customize" ? (
			<CustomizeView
				onOpenModelProviders={() => onNavigateSection("Providers")}
				onOpenMarketplace={(filter) => {
					setMarketplaceInitialFilter(filter ?? null);
					onNavigateSection("Marketplace");
				}}
			/>
		) : activeNav === "Marketplace" ? (
			<MarketplaceExplorerView initialTypeFilter={marketplaceInitialFilter} />
		) : activeNav === "Channels" ? (
			<ChannelsContent />
		) : activeNav === "Schedules" ? (
			<RoutineSchedulesContent onOpenSession={onOpenSession} />
		) : activeNav === "Import" ? (
			<ImportContent />
		) : activeNav === "Remote" ? (
			<RemoteEnvironmentsContent />
		) : activeNav === "Account" ? (
			<AccountView />
		) : activeNav === "About" ? (
			<AboutContent onOpenConnectors={() => onNavigateSection("Customize")} />
		) : activeNav === "General" ? (
			<GeneralSettingsContent />
		) : activeNav === "Debug" ? (
			<DebugContent onExportDiagnostics={onExportDiagnostics} />
		) : (
			<div className="flex h-full items-center justify-center">
				<p className="text-sm text-muted-foreground">
					{activeNav} settings coming soon.
				</p>
			</div>
		);

	return (
		<div className="cline-settings-content h-full overflow-hidden">
			<div className="h-full min-h-0 overflow-hidden" ref={contentRef}>
				{content}
			</div>
		</div>
	);
}
