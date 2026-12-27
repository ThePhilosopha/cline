"use client";

import { isLocalRuntime } from "@cline/shared/browser";
import { Switch } from "@cline/ui";
import {
	ArrowLeft,
	Brain,
	ChevronDown,
	ChevronRight,
	Copy,
	ExternalLink,
	Eye,
	EyeOff,
	FileIcon,
	ImageIcon,
	Loader2,
	Mic,
	Plus,
	RefreshCw,
	Search,
	Star,
	X,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useOAuthUserCode } from "@/hooks/use-oauth-user-code";
import { openExternalUrl } from "@/lib/desktop-client";
import {
	getProviderAuthKind,
	isProviderConnected,
	type ProviderAuthKind,
} from "@/lib/provider-connection";
import { getProviderApiKeyUrl } from "@/lib/provider-key-urls";
import {
	loadProviderModels,
	supportsAudio,
} from "@/lib/provider-model-catalog";
import type {
	Provider,
	ProviderConfigField,
	ProviderConfigFieldPrimitive,
	ProviderModel,
	ProviderSettingsUpdate,
} from "@/lib/provider-schema";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "../page-layout";
import { AudioModelBadges } from "./audio-model-badges";
import { InUseBadge } from "./in-use-badge";
import { SettingsGroup } from "./settings-blocks";

// Inputs nested inside a composed bordered box (icon + input + buttons in
// one rounded frame) must strip the Input component's own chrome — border,
// dark-mode bg tint, shadow, focus ring — or the inner field reads as a
// mismatched second box inside the frame.
const EMBEDDED_INPUT_CLASS =
	"h-7 flex-1 border-0 bg-transparent px-0 text-sm shadow-none outline-none placeholder:text-muted-foreground dark:bg-transparent focus-visible:ring-0";

const FAVORITE_MODELS_STORAGE_KEY = "cline.favorite-provider-models.v1";

// Providers whose model lists carry recommended-feed tiers (see the SDK's
// applyClineFeaturedModels). Only these are worth a per-card list fetch.
const FEATURED_PROVIDER_IDS = new Set(["cline", "cline-pass"]);

/** Tier + feed tags rendered as small pills next to the model name. */
function featuredBadges(model: ProviderModel): string[] {
	const featured = model.featured;
	if (!featured) {
		return [];
	}
	const badges: string[] = [];
	if (featured.tier === "recommended") {
		badges.push("Recommended");
	} else if (featured.tier === "free") {
		badges.push("Free");
	}
	for (const tag of featured.tags) {
		if (!badges.some((badge) => badge.toLowerCase() === tag.toLowerCase())) {
			badges.push(tag);
		}
	}
	return badges;
}

function readFavoriteModels(): Record<string, string[]> {
	if (typeof window === "undefined") return {};
	try {
		const value = JSON.parse(
			window.localStorage.getItem(FAVORITE_MODELS_STORAGE_KEY) ?? "{}",
		);
		if (!value || typeof value !== "object" || Array.isArray(value)) return {};
		return Object.fromEntries(
			Object.entries(value).filter(
				(entry): entry is [string, string[]] =>
					typeof entry[0] === "string" &&
					Array.isArray(entry[1]) &&
					entry[1].every((modelId) => typeof modelId === "string"),
			),
		);
	} catch {
		return {};
	}
}

function writeFavoriteModels(value: Record<string, string[]>): void {
	if (typeof window === "undefined") return;
	window.localStorage.setItem(
		FAVORITE_MODELS_STORAGE_KEY,
		JSON.stringify(value),
	);
}

// -----------------------------------------------------------
// Shared bits
// -----------------------------------------------------------

const AUTH_KIND_DETAIL: Record<ProviderAuthKind, string> = {
	oauth: "Sign in with your account",
	local: "Uses the sign-in already on this computer",
	"api-key": "Uses a key from the service",
};

/** What a service needs from the person, for its line in the list. */
function connectionDetail(provider: Provider): string {
	if (isLocalRuntime(provider.id)) return "Set up in On this computer";
	if (isProviderConnected(provider)) return "Connected";
	if (provider.id === "openai-compatible") {
		return "Uses a web address and a key";
	}
	const kind = getProviderAuthKind(provider);
	const fields = provider.configFields;
	if (
		kind !== "api-key" ||
		!fields ||
		fields.some((field) => field.path === "apiKey")
	) {
		return AUTH_KIND_DETAIL[kind];
	}
	return fields.length > 0 ? "Needs a few settings" : "Needs no sign-in or key";
}

/** A model's ID is worth showing only when it says more than its name. */
function idAddsInformation(model: ProviderModel): boolean {
	const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
	const name = plain(model.name);
	return (
		plain(model.id) !== name &&
		plain(model.id.slice(model.id.lastIndexOf("/") + 1)) !== name
	);
}

function getInitialConfigValues(
	provider: Provider,
): Record<string, ProviderConfigFieldPrimitive> {
	const values: Record<string, ProviderConfigFieldPrimitive> = {
		...(provider.configValues ?? {}),
	};
	if (provider.apiKey !== undefined && values.apiKey === undefined) {
		values.apiKey = provider.apiKey;
	}
	if (provider.baseUrl !== undefined && values.baseUrl === undefined) {
		values.baseUrl = provider.baseUrl;
	}
	for (const field of provider.configFields ?? []) {
		if (values[field.path] === undefined && field.defaultValue !== undefined) {
			values[field.path] = field.defaultValue;
		}
	}
	return values;
}

function fieldValueToString(value: ProviderConfigFieldPrimitive | undefined) {
	if (value === undefined || value === null) return "";
	return String(value);
}

function coerceFieldValue(
	field: ProviderConfigField,
	value: string | boolean,
): ProviderConfigFieldPrimitive {
	if (field.type === "boolean") {
		return Boolean(value);
	}
	if (typeof value === "boolean") {
		return value;
	}
	if (field.type === "select") {
		const option = field.options?.find((item) => String(item.value) === value);
		if (option) {
			return option.value;
		}
	}
	const trimmed = value.trim();
	if (trimmed.length === 0) {
		return null;
	}
	if (field.type === "number") {
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return trimmed;
}

// -----------------------------------------------------------
// Provider LIST content
// -----------------------------------------------------------

function ProviderRow({
	provider,
	onConfigure,
}: {
	provider: Provider;
	onConfigure: (id: string) => void;
}) {
	return (
		<button
			className="flex w-full items-center gap-3 px-4 py-3 text-left first:rounded-t-[inherit] last:rounded-b-[inherit] hover:bg-surface-hover-lighter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
			data-provider-row={provider.id}
			onClick={() => onConfigure(provider.id)}
			type="button"
		>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[13px] font-semibold text-foreground">
					{provider.name}
				</span>
				<span className="block text-[13px] text-muted-foreground">
					{connectionDetail(provider)}
				</span>
			</span>
			<ChevronRight
				aria-hidden="true"
				className="size-4 shrink-0 text-muted-foreground"
			/>
		</button>
	);
}

function ProviderSection({
	title,
	expanded,
	onToggle,
	children,
}: {
	title: string;
	expanded: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	const contentId = useId();
	return (
		<div className="mb-8 last:mb-0">
			<h2>
				<button
					aria-controls={contentId}
					aria-expanded={expanded}
					className="flex w-full items-center gap-2 rounded text-left text-[15px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
					onClick={onToggle}
					type="button"
				>
					<ChevronRight
						aria-hidden="true"
						className={cn(
							"size-4 shrink-0 transition-transform",
							expanded && "rotate-90",
						)}
					/>
					{title}
				</button>
			</h2>
			<div
				className="n-card mt-3 divide-y divide-border"
				hidden={!expanded}
				id={contentId}
			>
				{children}
			</div>
		</div>
	);
}

export function ProviderListContent({
	providers,
	onConfigure,
	onAddProvider,
}: {
	providers: Provider[];
	onConfigure: (id: string) => void;
	onAddProvider: () => void;
}) {
	const [providerSearch, setProviderSearch] = useState("");
	const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
		new Set(),
	);
	const toggleSection = (title: string) => {
		setCollapsedSections((current) => {
			const next = new Set(current);
			if (next.has(title)) next.delete(title);
			else next.add(title);
			return next;
		});
	};

	const providerSearchQuery = providerSearch.trim().toLowerCase();
	const filteredProviders = providerSearchQuery
		? providers.filter(
				(provider) =>
					provider.name.toLowerCase().includes(providerSearchQuery) ||
					provider.id.toLowerCase().includes(providerSearchQuery),
			)
		: providers;

	const connectedProviders = filteredProviders.filter(isProviderConnected);
	const availableProviders = filteredProviders.filter(
		(provider) => !isProviderConnected(provider),
	);
	// The catalog arrives sorted by popular rank, then name; "popular" entries
	// surface first so the common providers don't drown in the long tail.
	const popularProviders = availableProviders.filter((provider) =>
		provider.capabilities?.includes("popular"),
	);
	const otherProviders = availableProviders.filter(
		(provider) => !provider.capabilities?.includes("popular"),
	);

	const groups = [
		["Connected", connectedProviders],
		["Popular", popularProviders],
		["All services", otherProviders],
	] as const;

	return (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				actions={
					<Button
						onClick={onAddProvider}
						size="sm"
						type="button"
						variant="ghost"
					>
						<Plus className="size-4" />
						Add another service
					</Button>
				}
				description="Connect an online service you already pay for or have a key for."
				meta={<InUseBadge section="Providers" />}
				title="Other services"
			/>

			<div className="mb-8 flex h-9 items-center gap-2 rounded-lg border bg-background px-3">
				<Search className="size-4 shrink-0 text-muted-foreground" />
				<Input
					aria-label="Search services"
					className={EMBEDDED_INPUT_CLASS}
					onChange={(event) => {
						setProviderSearch(event.target.value);
						setCollapsedSections(new Set());
					}}
					placeholder="Search services"
					value={providerSearch}
				/>
				{providerSearch ? (
					<button
						aria-label="Clear search"
						className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground"
						onClick={() => setProviderSearch("")}
						type="button"
					>
						<X className="size-3.5" />
					</button>
				) : null}
			</div>

			{filteredProviders.length === 0 ? (
				<p className="text-[13px] text-muted-foreground">
					No services match "{providerSearch.trim()}".
				</p>
			) : null}

			{groups.map(([title, entries]) =>
				entries.length > 0 ? (
					<ProviderSection
						expanded={!collapsedSections.has(title)}
						key={title}
						onToggle={() => toggleSection(title)}
						title={title}
					>
						{entries.map((provider) => (
							<ProviderRow
								key={provider.id}
								onConfigure={onConfigure}
								provider={provider}
							/>
						))}
					</ProviderSection>
				) : null,
			)}
		</PageFrame>
	);
}

// -----------------------------------------------------------
// Provider DETAIL content
// -----------------------------------------------------------

function ConfigFieldRow({
	field,
	value,
	provider,
	shown,
	onToggleShown,
	onDraftChange,
	onCommit,
}: {
	field: ProviderConfigField;
	value: ProviderConfigFieldPrimitive | undefined;
	provider: Provider;
	shown: boolean;
	onToggleShown: () => void;
	onDraftChange: (value: string) => void;
	onCommit: (value: string | boolean) => void;
}) {
	const valueText = fieldValueToString(value);
	const isSecret = field.type === "password" || field.secret;
	const providerKeyUrl = getProviderApiKeyUrl(provider);
	return (
		<div className="flex flex-col gap-2 px-4 py-3.5">
			<header>
				<h3 className="text-[13px] font-semibold text-foreground">
					{field.label}
				</h3>
				{field.description ? (
					<p className="text-[13px] text-muted-foreground">
						{field.description}
					</p>
				) : null}
				{field.path === "apiKey" && providerKeyUrl ? (
					<button
						className="mt-1 inline-flex items-center gap-1 text-[13px] text-primary underline-offset-2 transition-colors hover:underline"
						onClick={() => void openExternalUrl(providerKeyUrl)}
						type="button"
					>
						{provider.docLabel || `Get a key from ${provider.name}`}
						<ExternalLink className="size-3.5" />
					</button>
				) : null}
			</header>
			{field.type === "boolean" ? (
				<div className="flex items-center gap-3">
					<span className="text-sm text-muted-foreground">{field.label}</span>
					<Switch
						aria-label={field.label}
						checked={Boolean(value)}
						onCheckedChange={(checked) => onCommit(checked)}
					/>
				</div>
			) : field.type === "select" ? (
				<select
					aria-label={field.label}
					className="h-9 w-full rounded border border-border bg-background px-3 text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
					onChange={(event) => onCommit(event.target.value)}
					value={valueText}
				>
					<option value="">Not set</option>
					{field.options?.map((option) => (
						<option key={String(option.value)} value={String(option.value)}>
							{option.label}
						</option>
					))}
				</select>
			) : (
				<div className="flex h-9 items-center gap-2 rounded border border-border bg-background px-3">
					<Input
						aria-label={field.label}
						className={EMBEDDED_INPUT_CLASS}
						onBlur={() => onCommit(valueText)}
						onChange={(event) => onDraftChange(event.target.value)}
						placeholder={field.placeholder}
						spellCheck={false}
						type={
							isSecret && !shown
								? "password"
								: field.type === "number"
									? "number"
									: field.type === "url"
										? "url"
										: "text"
						}
						value={valueText}
					/>
					{isSecret ? (
						<>
							<Button
								aria-label={shown ? "Hide secret" : "Show secret"}
								className="rounded-md p-1 text-muted-foreground hover:text-foreground "
								onClick={onToggleShown}
								variant="ghost"
							>
								{shown ? (
									<EyeOff className="h-4 w-4" />
								) : (
									<Eye className="h-4 w-4" />
								)}
							</Button>
							<Button
								aria-label={`Copy ${field.label}`}
								className="rounded-md p-1 text-muted-foreground hover:text-foreground "
								onClick={() => navigator.clipboard.writeText(valueText)}
								variant="ghost"
							>
								<Copy className="h-4 w-4" />
							</Button>
						</>
					) : null}
				</div>
			)}
		</div>
	);
}

export function ProviderDetailContent({
	provider,
	onBack,
	onUpdate,
	onLoadModels,
	onUpdateModels,
	modelsLoading = false,
	modelsError,
	onOAuthLogin,
	oauthLoginPending = false,
	onConnect,
	onDisconnect,
	saveError,
}: {
	provider: Provider;
	onBack: () => void;
	onUpdate: (updates: ProviderSettingsUpdate) => void;
	onLoadModels?: () => void;
	onUpdateModels?: (models: string[]) => void;
	modelsLoading?: boolean;
	modelsError?: string | null;
	onOAuthLogin?: () => void;
	oauthLoginPending?: boolean;
	onConnect?: () => void;
	onDisconnect?: () => void;
	/** A plain sentence about what failed, with the raw reason. */
	saveError?: { message: string; reason: string } | null;
}) {
	const deviceUserCode = useOAuthUserCode(oauthLoginPending);
	const [shownSecrets, setShownSecrets] = useState<Record<string, boolean>>({});
	const [localConfigValues, setLocalConfigValues] = useState<
		Record<string, ProviderConfigFieldPrimitive>
	>(() => getInitialConfigValues(provider));
	const [manualKeyExpanded, setManualKeyExpanded] = useState(false);
	const [modelSearchState, setModelSearchState] = useState<{
		providerId: string;
		value: string;
	} | null>(null);
	const [copiedModelState, setCopiedModelState] = useState<{
		modelId: string;
		providerId: string;
	} | null>(null);
	const [addModelState, setAddModelState] = useState<{
		providerId: string;
		value: string;
	} | null>(null);
	const [favoriteModels, setFavoriteModels] = useState(readFavoriteModels);
	const copiedModelTimeoutRef = useRef<number | undefined>(undefined);

	const authKind = getProviderAuthKind(provider);
	const connected = isProviderConnected(provider);
	const configFields = provider.configFields ?? [];
	const apiKeyField = configFields.find((field) => field.path === "apiKey");
	const apiKeyValue = fieldValueToString(localConfigValues.apiKey);
	// The catalog's modelList is fetched without the recommended-feed overlay
	// (the catalog must not block on the feed); featured providers refresh
	// their list here so tier badges and live entries can render. The result
	// is scoped to the provider AND the modelList revision it was fetched
	// for: an unscoped copy kept shadowing the next provider's models after
	// a switch (even when its own request failed) and masked membership
	// updates — adding a model would then submit the stale list as the
	// complete configuration and drop earlier additions.
	const [featuredModelList, setFeaturedModelList] = useState<{
		providerId: string;
		baseModelList: Provider["modelList"];
		models: ProviderModel[];
	} | null>(null);
	useEffect(() => {
		if (!FEATURED_PROVIDER_IDS.has(provider.id)) {
			return;
		}
		let cancelled = false;
		loadProviderModels(provider.id)
			.then((models) => {
				if (!cancelled && models.length > 0) {
					setFeaturedModelList({
						providerId: provider.id,
						baseModelList: provider.modelList,
						models,
					});
				}
			})
			.catch(() => {
				// Keep the catalog snapshot when the refresh fails.
			});
		return () => {
			cancelled = true;
		};
	}, [provider.id, provider.modelList]);
	const modelList =
		featuredModelList &&
		featuredModelList.providerId === provider.id &&
		featuredModelList.baseModelList === provider.modelList
			? featuredModelList.models
			: (provider.modelList ?? []);
	const modelSearch =
		modelSearchState?.providerId === provider.id ? modelSearchState.value : "";
	const copiedModelId =
		copiedModelState?.providerId === provider.id
			? copiedModelState.modelId
			: null;
	const isAddingModel = addModelState?.providerId === provider.id;
	const newModelId = isAddingModel ? addModelState.value : "";
	const modelSearchQuery = modelSearch.trim().toLowerCase();
	const matchingModelList = modelSearchQuery
		? modelList.filter(
				(model) =>
					model.name.toLowerCase().includes(modelSearchQuery) ||
					model.id.toLowerCase().includes(modelSearchQuery),
			)
		: modelList;
	const favoriteModelIds = new Set(favoriteModels[provider.id] ?? []);
	const filteredModelList = [...matchingModelList].sort(
		(a, b) =>
			Number(favoriteModelIds.has(b.id)) - Number(favoriteModelIds.has(a.id)),
	);
	useEffect(
		() => () => {
			if (copiedModelTimeoutRef.current !== undefined) {
				window.clearTimeout(copiedModelTimeoutRef.current);
			}
		},
		[],
	);

	const commitField = (
		field: ProviderConfigField,
		rawValue: string | boolean,
	) => {
		const value = coerceFieldValue(field, rawValue);
		const nextConfigValues = {
			...localConfigValues,
			[field.path]: value,
		};
		setLocalConfigValues(nextConfigValues);

		const updates: ProviderSettingsUpdate = {
			configValues: { [field.path]: value },
		};
		if (field.path === "apiKey") {
			updates.apiKey = fieldValueToString(value);
		}
		if (field.path === "baseUrl") {
			updates.baseUrl = fieldValueToString(value);
		}
		onUpdate(updates);
	};

	const handleDisconnect = () => {
		// The persisted entry is being removed; clear the local drafts so
		// stale secrets don't linger in the inputs.
		setShownSecrets({});
		setManualKeyExpanded(false);
		setLocalConfigValues(
			getInitialConfigValues({
				...provider,
				apiKey: undefined,
				configValues: undefined,
			}),
		);
		onDisconnect?.();
	};

	const renderConfigFieldRow = (field: ProviderConfigField) => (
		<ConfigFieldRow
			field={field}
			key={field.path}
			onCommit={(value) => commitField(field, value)}
			onDraftChange={(value) =>
				setLocalConfigValues((current) => ({
					...current,
					[field.path]: value,
				}))
			}
			onToggleShown={() =>
				setShownSecrets((current) => ({
					...current,
					[field.path]: !(current[field.path] ?? false),
				}))
			}
			provider={provider}
			shown={shownSecrets[field.path] ?? false}
			value={localConfigValues[field.path]}
		/>
	);

	const copyModelId = (modelId: string) => {
		if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
			return;
		}
		void navigator.clipboard.writeText(modelId).then(() => {
			setCopiedModelState({ modelId, providerId: provider.id });
			if (copiedModelTimeoutRef.current !== undefined) {
				window.clearTimeout(copiedModelTimeoutRef.current);
			}
			copiedModelTimeoutRef.current = window.setTimeout(
				() => setCopiedModelState(null),
				1600,
			);
		});
	};

	const addModel = () => {
		const modelId = newModelId.trim();
		// Submit the union of the displayed and configured lists: the update
		// replaces the provider's complete model configuration, so basing it
		// on the displayed list alone could silently drop configured entries
		// whenever the two diverge.
		const baseIds = [
			...new Set([
				...modelList.map((model) => model.id),
				...(provider.modelList ?? []).map((model) => model.id),
			]),
		];
		if (!modelId || baseIds.includes(modelId)) {
			return;
		}
		onUpdateModels?.([...baseIds, modelId]);
		setAddModelState(null);
	};

	const toggleFavoriteModel = (modelId: string) => {
		setFavoriteModels((current) => {
			const providerFavorites = new Set(current[provider.id] ?? []);
			if (providerFavorites.has(modelId)) providerFavorites.delete(modelId);
			else providerFavorites.add(modelId);
			const next = {
				...current,
				[provider.id]: Array.from(providerFavorites),
			};
			writeFavoriteModels(next);
			return next;
		});
	};

	const oauthConnected = Boolean(provider.oauthAccessTokenPresent);
	// The key and anything the service requires sit under Connect; the rest
	// (address, headers and so on) under More options.
	const isConnectField = (field: ProviderConfigField) =>
		field.path === "apiKey" || Boolean(field.required);
	const connectFields = configFields.filter(isConnectField);
	const otherFields = configFields.filter((field) => !isConnectField(field));

	const connectionRows =
		authKind === "oauth" ? (
			oauthConnected ? (
				<div className="px-4 py-3.5">
					<p className="text-[13px] font-semibold text-foreground">
						Signed in via browser
					</p>
					<p className="text-[13px] text-muted-foreground">
						This service uses your account. No key is needed.
					</p>
				</div>
			) : connected && apiKeyValue ? (
				<>
					<p className="px-4 py-3.5 text-[13px] text-muted-foreground">
						Connected with a key.
					</p>
					{apiKeyField ? renderConfigFieldRow(apiKeyField) : null}
				</>
			) : (
				<>
					<div className="px-4 py-3.5">
						<p className="text-[13px] font-semibold text-foreground">
							Sign in to {provider.name}
						</p>
						<p className="text-[13px] text-muted-foreground">
							Opens your browser. No key is needed.
						</p>
						{onOAuthLogin ? (
							<Button
								className="mt-3 inline-flex items-center gap-2"
								disabled={oauthLoginPending}
								onClick={onOAuthLogin}
								size="sm"
								type="button"
							>
								{oauthLoginPending ? (
									<Loader2 className="h-4 w-4 animate-spin" />
								) : null}
								<span>
									{oauthLoginPending
										? "Waiting for browser..."
										: "Sign in with browser"}
								</span>
							</Button>
						) : null}
						{oauthLoginPending && deviceUserCode ? (
							<p className="mt-3 text-xs text-muted-foreground">
								Confirm this code in your browser:{" "}
								<span className="font-mono font-medium text-foreground">
									{deviceUserCode}
								</span>
							</p>
						) : null}
						{apiKeyField ? (
							<Button
								aria-expanded={manualKeyExpanded}
								className="mt-2 -ml-2 flex"
								onClick={() => setManualKeyExpanded((open) => !open)}
								size="sm"
								type="button"
								variant="ghost"
							>
								Use a key instead
								<ChevronDown
									aria-hidden="true"
									className={cn(
										"size-3.5 transition-transform",
										manualKeyExpanded && "rotate-180",
									)}
								/>
							</Button>
						) : null}
					</div>
					{apiKeyField && manualKeyExpanded
						? renderConfigFieldRow(apiKeyField)
						: null}
				</>
			)
		) : authKind === "local" ? (
			<div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
				<div className="min-w-0 flex-1 basis-56">
					<p className="text-[13px] font-semibold text-foreground">
						Uses the sign-in already on this computer
					</p>
					<p className="text-[13px] text-muted-foreground">
						Sign in with the service's own app first. No key is needed.
					</p>
				</div>
				{!connected && onConnect && (
					<Button
						className="shrink-0"
						onClick={onConnect}
						size="sm"
						type="button"
					>
						Connect
					</Button>
				)}
			</div>
		) : (
			<>
				{connectFields.map(renderConfigFieldRow)}
				{!connected ? (
					<div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
						<p className="min-w-0 flex-1 basis-56 text-[13px] text-muted-foreground">
							Saving a key connects the service. Press Connect if it does not
							need one here.
						</p>
						{onConnect ? (
							<Button
								className="shrink-0"
								onClick={onConnect}
								size="sm"
								type="button"
								variant="outline"
							>
								Connect
							</Button>
						) : null}
					</div>
				) : connectFields.length === 0 ? (
					<p className="px-4 py-3.5 text-[13px] text-muted-foreground">
						Connected.
					</p>
				) : null}
			</>
		);

	return (
		<PageFrame contentClassName="max-w-190">
			<Button
				className="-ml-2 mb-4"
				onClick={onBack}
				size="sm"
				type="button"
				variant="ghost"
			>
				<ArrowLeft className="size-4" />
				Back to other services
			</Button>
			<div className="mb-8">
				<h1
					className="text-2xl font-semibold tracking-[-0.02em] text-foreground"
					tabIndex={-1}
				>
					{provider.name}
				</h1>
				<p className="mt-2 text-sm text-muted-foreground">
					{connected ? "Connected" : "Not connected"}
					{connected && authKind !== "oauth" && authKind !== "local"
						? ". Changes below are saved automatically."
						: ""}
				</p>
				{saveError ? (
					<div className="mt-3" role="alert">
						<p className="text-[13px] text-destructive">{saveError.message}</p>
						<p className="break-words text-xs text-muted-foreground">
							{saveError.reason}
						</p>
					</div>
				) : null}
			</div>

			<SettingsGroup title="Connect">{connectionRows}</SettingsGroup>

			<SettingsGroup title="Models">
				<div className="flex flex-wrap items-center gap-2 px-4 py-3">
					<div className="flex h-9 min-w-48 flex-1 items-center gap-2 rounded-lg border bg-background px-3">
						<Search className="size-4 shrink-0 text-muted-foreground" />
						<Input
							aria-label="Search models"
							className={EMBEDDED_INPUT_CLASS}
							onChange={(event) =>
								setModelSearchState({
									providerId: provider.id,
									value: event.target.value,
								})
							}
							placeholder="Search models"
							spellCheck={false}
							value={modelSearch}
						/>
					</div>
					<Button
						aria-label="Refresh models"
						disabled={modelsLoading}
						onClick={onLoadModels}
						size="sm"
						type="button"
						variant="ghost"
					>
						<RefreshCw
							className={cn("size-4", modelsLoading && "animate-spin")}
						/>
						Refresh
					</Button>
					{onUpdateModels ? (
						<Button
							aria-label="Add model"
							disabled={modelsLoading}
							onClick={() =>
								setAddModelState({ providerId: provider.id, value: "" })
							}
							size="sm"
							type="button"
							variant="ghost"
						>
							<Plus className="size-4" />
							Add model
						</Button>
					) : null}
				</div>
				{isAddingModel ? (
					<div className="flex items-center gap-2 px-4 py-3">
						<Input
							aria-label="New model ID"
							autoFocus
							className="h-9 flex-1 font-mono"
							onChange={(event) =>
								setAddModelState({
									providerId: provider.id,
									value: event.target.value,
								})
							}
							onKeyDown={(event) => {
								if (event.key === "Enter") addModel();
								if (event.key === "Escape") setAddModelState(null);
							}}
							placeholder="Model name as the service writes it"
							value={newModelId}
						/>
						<Button disabled={!newModelId.trim()} onClick={addModel} size="sm">
							Add
						</Button>
						<Button
							onClick={() => setAddModelState(null)}
							size="sm"
							variant="ghost"
						>
							Cancel
						</Button>
					</div>
				) : null}

				{modelsError ? (
					<div className="px-4 py-3">
						<p className="text-[13px] text-destructive">
							Nimble could not get the list of models. Check the connection and
							press Refresh.
						</p>
						<p className="break-words text-xs text-muted-foreground">
							{modelsError}
						</p>
					</div>
				) : /* A failed refresh means the endpoint's list is unknown; the
				    bundled placeholder models would only read as a fallback. */
				modelList.length === 0 ? (
					<p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
						{modelsLoading
							? "Loading models..."
							: "No models yet. Press Refresh to load them."}
					</p>
				) : filteredModelList.length === 0 ? (
					<p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
						No models match "{modelSearch.trim()}".
					</p>
				) : (
					<section
						aria-label="Models"
						className="max-h-112 divide-y divide-border overflow-y-auto overscroll-contain"
						// biome-ignore lint/a11y/noNoninteractiveTabindex: Allow keyboard scrolling of the model list.
						tabIndex={0}
					>
						{filteredModelList.map((model) => (
							<div
								className="group flex items-center gap-3 px-4 py-3 hover:bg-surface-hover-lighter"
								key={model.id}
							>
								<div className="min-w-0 flex-1">
									<div className="flex min-w-0 items-center gap-1.5 px-1 text-[13px] font-semibold text-foreground">
										<span className="truncate">{model.name}</span>
										{featuredBadges(model).map((badge) => (
											<span
												className="inline-flex shrink-0 items-center rounded bg-surface-hover px-1 py-px font-sans text-[0.625rem] font-medium uppercase tracking-wide text-muted-foreground"
												key={badge}
											>
												{badge}
											</span>
										))}
										{/* Capability icons */}
										{model.supportsAttachments && (
											<span
												aria-label="File support"
												role="img"
												title="File support"
											>
												<FileIcon
													aria-hidden="true"
													className="h-3.5 w-3.5 text-muted-foreground"
												/>
											</span>
										)}
										{model.supportsVision && (
											<span
												aria-label="Image support"
												role="img"
												title="Image support"
											>
												<ImageIcon
													aria-hidden="true"
													className="h-3.5 w-3.5 text-muted-foreground"
												/>
											</span>
										)}
										<AudioModelBadges model={model} />
										{supportsAudio(model) &&
											model.operation !== "transcription" &&
											model.operation !== "realtime" && (
												<span
													aria-label="Audio support"
													role="img"
													title="Audio support"
												>
													<Mic
														aria-hidden="true"
														className="h-3.5 w-3.5 text-muted-foreground"
													/>
												</span>
											)}
										{model.supportsReasoning && (
											<span
												aria-label="Reasoning support"
												role="img"
												title="Reasoning support"
											>
												<Brain
													aria-hidden="true"
													className="h-3.5 w-3.5 text-muted-foreground"
												/>
											</span>
										)}
									</div>
									{model.description ? (
										<p className="mt-0.5 truncate px-1 font-sans text-xs text-muted-foreground">
											{model.description}
										</p>
									) : null}
									{idAddsInformation(model) ? (
										<p className="mt-0.5 truncate px-1 font-mono text-xs text-muted-foreground">
											{model.id}
										</p>
									) : null}
								</div>

								<button
									aria-label={`Copy model ID ${model.id}`}
									className="flex shrink-0 items-center gap-1 rounded-md p-1.5 text-xs text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
									onClick={() => copyModelId(model.id)}
									title={`Copy model ID ${model.id}`}
									type="button"
								>
									<Copy className="size-3.5 shrink-0" />
									{copiedModelId === model.id ? (
										<span className="text-foreground">Copied</span>
									) : null}
								</button>

								<Button
									aria-label={
										favoriteModelIds.has(model.id)
											? `Unfavorite ${model.name}`
											: `Favorite ${model.name}`
									}
									className={cn(
										"shrink-0 rounded-md p-1.5 transition-colors hover:bg-surface-hover hover:text-foreground",
										favoriteModelIds.has(model.id)
											? "text-amber-400"
											: "text-muted-foreground",
									)}
									onClick={() => toggleFavoriteModel(model.id)}
									variant="ghost"
								>
									<Star
										className={cn(
											"size-4",
											favoriteModelIds.has(model.id) && "fill-current",
										)}
									/>
								</Button>
							</div>
						))}
					</section>
				)}
			</SettingsGroup>

			{authKind === "api-key" && otherFields.length > 0 ? (
				<details className="mb-8">
					<summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">
						More options
					</summary>
					<div className="n-card mt-3 divide-y divide-border">
						{otherFields.map(renderConfigFieldRow)}
					</div>
				</details>
			) : null}

			{connected && onDisconnect ? (
				<Button
					onClick={handleDisconnect}
					size="sm"
					type="button"
					variant="outline"
				>
					{authKind === "oauth" && oauthConnected ? "Sign out" : "Disconnect"}
				</Button>
			) : null}
		</PageFrame>
	);
}
