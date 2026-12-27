"use client";

import { Switch } from "@cline/ui";
import { Check } from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { Button } from "@/components/ui/button";

import { desktopClient } from "@/lib/desktop-client";
import { isProviderConnected } from "@/lib/provider-connection";
import {
	fetchProviderCatalog,
	isStreamingTranscriptionModel,
	loadTranscriptionModels,
	notifyVoiceInputSettingsChanged,
	readVoiceInputCatalog,
} from "@/lib/provider-model-catalog";
import type {
	Provider,
	ProviderModel,
	VoiceInputSelection,
} from "@/lib/provider-schema";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "../page-layout";
import { AudioModelBadges } from "./audio-model-badges";
import { SettingsGroup, SettingsRow } from "./settings-blocks";

type VoiceProviderEntry = {
	provider: Provider;
	models: ProviderModel[];
};

/** Voice input only offers models that return text while the user speaks. */
export function defaultTranscriptionModel(
	models: ProviderModel[],
): ProviderModel | undefined {
	return models.find(isStreamingTranscriptionModel);
}

export function VoiceInputContent({
	onOpenModelProviders,
}: {
	onOpenModelProviders: () => void;
}) {
	const [initialCatalog] = useState(readVoiceInputCatalog);
	const [providers, setProviders] = useState<Provider[] | null>(
		initialCatalog?.providers ?? null,
	);
	const [voiceInput, setVoiceInput] = useState<VoiceInputSelection | undefined>(
		initialCatalog?.voiceInput,
	);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [modelErrors, setModelErrors] = useState<string[]>([]);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	const selectionRevision = useRef(0);

	useEffect(() => {
		let cancelled = false;
		const revision = selectionRevision.current;
		void fetchProviderCatalog()
			.then(async (payload) => {
				const errors: string[] = [];
				const verifiedProviders = await Promise.all(
					(payload.providers ?? []).map(async (provider) => {
						if (!isProviderConnected(provider)) return provider;
						try {
							return {
								...provider,
								modelList: await loadTranscriptionModels(provider.id),
							};
						} catch {
							errors.push(
								`Nimble could not check the voice models for ${provider.name}.`,
							);
							return { ...provider, modelList: [] };
						}
					}),
				);
				if (cancelled) return;
				setProviders(verifiedProviders);
				setModelErrors(errors);
				if (revision === selectionRevision.current)
					setVoiceInput(payload.voiceInput);
				setLoadError(null);
			})
			.catch((error) => {
				if (cancelled) return;
				setLoadError(error instanceof Error ? error.message : String(error));
				setProviders([]);
			});
		return () => {
			cancelled = true;
		};
	}, []);

	const connectedProviders = (providers ?? []).filter(isProviderConnected);
	const voiceProviders: VoiceProviderEntry[] = connectedProviders
		.map((provider) => ({
			provider,
			models: (provider.modelList ?? []).filter(isStreamingTranscriptionModel),
		}))
		.filter((entry) => entry.models.length > 0);
	// Providers that would qualify once connected, so the empty states can
	// point the user at something actionable.
	const voiceCapableProviderNames = (providers ?? [])
		.filter((provider) =>
			(provider.modelList ?? []).some(isStreamingTranscriptionModel),
		)
		.map((provider) => provider.name);

	const selectedEntry = voiceProviders.find(
		(entry) => entry.provider.id === voiceInput?.providerId,
	);

	const save = useCallback(
		async (selection: VoiceInputSelection | undefined) => {
			selectionRevision.current += 1;
			const previous = voiceInput;
			setVoiceInput(selection);
			setSaving(true);
			setSaveError(null);
			try {
				const result = await desktopClient.invoke<{
					voiceInput?: VoiceInputSelection;
				}>("save_voice_input_settings", {
					provider: selection?.providerId,
					model: selection?.modelId,
				});
				setVoiceInput(result.voiceInput);
				notifyVoiceInputSettingsChanged(result);
			} catch (error) {
				setVoiceInput(previous);
				setSaveError(error instanceof Error ? error.message : String(error));
			} finally {
				setSaving(false);
			}
		},
		[voiceInput],
	);

	const enableWithDefaults = useCallback(() => {
		const entry = voiceProviders[0];
		const model = entry ? defaultTranscriptionModel(entry.models) : undefined;
		if (!entry || !model) return;
		void save({ providerId: entry.provider.id, modelId: model.id });
	}, [save, voiceProviders]);

	const selectProvider = useCallback(
		(providerId: string) => {
			const entry = voiceProviders.find(
				(candidate) => candidate.provider.id === providerId,
			);
			const model = entry ? defaultTranscriptionModel(entry.models) : undefined;
			if (!entry || !model) return;
			void save({ providerId: entry.provider.id, modelId: model.id });
		},
		[save, voiceProviders],
	);

	const page = (children: ReactNode) => (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				description="Speak instead of typing. Words appear as you talk, and Stop ends it."
				title="Voice"
			/>
			{providers !== null &&
			voiceInput &&
			!selectedEntry?.models.some(
				(model) => model.id === voiceInput.modelId,
			) ? (
				<p className="mb-4 text-[13px] text-destructive" role="alert">
					The model saved for voice cannot be used now. Choose another below.
				</p>
			) : null}
			{modelErrors.length > 0 ? (
				<p className="mb-4 text-[13px] text-destructive" role="alert">
					{modelErrors.join(" ")} Open Voice again to retry.
				</p>
			) : null}
			{children}
		</PageFrame>
	);

	if (providers === null) {
		return page(<p className="text-sm text-muted-foreground">Loading...</p>);
	}

	if (loadError) {
		return page(
			<div role="alert">
				<p className="text-[13px] text-destructive">
					Nimble could not check your services. Open Voice again to retry.
				</p>
				<p className="break-words text-xs text-muted-foreground">{loadError}</p>
			</div>,
		);
	}

	if (voiceProviders.length === 0) {
		const examples =
			voiceCapableProviderNames.length > 0
				? ` For example ${voiceCapableProviderNames.slice(0, 4).join(", ")}.`
				: "";
		return page(
			<SettingsGroup title="What you need">
				<SettingsRow
					description={`${
						connectedProviders.length > 0
							? "None of your connected services can turn speech into text as you speak."
							: "Voice needs an online service that can turn speech into text as you speak."
					}${examples}`}
					title="Connect a service"
				>
					<Button onClick={onOpenModelProviders} size="sm" type="button">
						Connect a service
					</Button>
				</SettingsRow>
			</SettingsGroup>,
		);
	}

	const enabled = Boolean(voiceInput);

	return page(
		<>
			<SettingsGroup title="Microphone">
				<SettingsRow
					description="Shows a microphone button in chat."
					error={
						saveError
							? `Nimble could not save this. Try again. ${saveError}`
							: null
					}
					title="Turn on voice input"
				>
					<Switch
						aria-label="Turn on voice input"
						checked={enabled}
						disabled={saving}
						onCheckedChange={(checked) => {
							if (checked) enableWithDefaults();
							else void save(undefined);
						}}
					/>
				</SettingsRow>
			</SettingsGroup>

			{enabled ? (
				<SettingsGroup title="What listens">
					<SettingsRow stacked title="Service">
						<div className="flex flex-wrap gap-2">
							{voiceProviders.map(({ provider }) => {
								const isSelected = voiceInput?.providerId === provider.id;
								return (
									<Button
										aria-pressed={isSelected}
										disabled={saving}
										key={provider.id}
										onClick={() => selectProvider(provider.id)}
										size="sm"
										type="button"
										variant={isSelected ? "secondary" : "outline"}
									>
										{isSelected ? <Check aria-hidden="true" /> : null}
										{provider.name}
									</Button>
								);
							})}
						</div>
					</SettingsRow>
					{selectedEntry ? (
						<SettingsRow stacked title="Model">
							<div
								aria-label="Voice input model"
								className="divide-y divide-border overflow-hidden rounded-lg border"
								role="radiogroup"
							>
								{selectedEntry.models.map((model) => {
									const isSelected = voiceInput?.modelId === model.id;
									const isDefault =
										defaultTranscriptionModel(selectedEntry.models)?.id ===
										model.id;
									return (
										// biome-ignore lint/a11y/useSemanticElements: the model picker is a styled radiogroup of buttons; aria-checked + role convey the semantics, and an <input type="radio"> would need a full restyle.
										<button
											aria-checked={isSelected}
											className={cn(
												"flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-hover-lighter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
												isSelected && "bg-surface-hover",
											)}
											disabled={saving}
											key={model.id}
											onClick={() =>
												void save({
													providerId: selectedEntry.provider.id,
													modelId: model.id,
												})
											}
											role="radio"
											type="button"
										>
											<span
												aria-hidden="true"
												className={cn(
													"grid size-4 shrink-0 place-items-center rounded-full border",
													isSelected
														? "border-primary"
														: "border-muted-foreground/40",
												)}
											>
												{isSelected ? (
													<span className="size-2 rounded-full bg-primary" />
												) : null}
											</span>
											<div className="min-w-0 flex-1">
												<div className="flex min-w-0 items-center gap-2">
													<span className="truncate text-sm text-foreground">
														{model.name}
													</span>
													<AudioModelBadges model={model} />
													{isDefault ? (
														<span className="shrink-0 text-[0.625rem] font-medium uppercase tracking-wide text-muted-foreground">
															Default
														</span>
													) : null}
												</div>
												<p className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
													{model.id}
												</p>
											</div>
										</button>
									);
								})}
							</div>
						</SettingsRow>
					) : null}
				</SettingsGroup>
			) : null}
		</>,
	);
}
