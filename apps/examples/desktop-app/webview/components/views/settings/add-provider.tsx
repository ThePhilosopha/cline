"use client";

import { Copy, Eye, EyeOff, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { ModelIdInput } from "./model-id-input";

const CAPABILITY_OPTIONS = [
	"streaming",
	"tools",
	"reasoning",
	"vision",
	"prompt-cache",
] as const;

type Capability = (typeof CAPABILITY_OPTIONS)[number];

const CAPABILITY_TEXT: Record<Capability, string> = {
	streaming: "Shows replies as they are written",
	tools: "Can use actions",
	reasoning: "Thinks before replying",
	vision: "Reads images",
	"prompt-cache": "Reuses earlier text",
};

const FIELD_CLASS =
	"w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground/50 outline-none focus:ring-1 focus:ring-ring";

export interface AddProviderPayload {
	providerId: string;
	name: string;
	baseUrl: string;
	apiKey?: string;
	headers?: Record<string, string>;
	timeoutMs?: number;
	models: string[];
	defaultModelId?: string;
	modelsSourceUrl?: string;
	capabilities?: Capability[];
}

interface NewProviderForm {
	providerId: string;
	name: string;
	models: string[];
	defaultModel: string;
	apiKey: string;
	baseUrl: string;
	modelsSourceUrl: string;
	headers: Record<string, string>;
	timeoutMs: string;
	capabilities: Capability[];
}

export function AddProviderContent({
	onBack,
	onSave,
	existingProviderIds,
}: {
	onBack: () => void;
	onSave: (payload: AddProviderPayload) => Promise<void>;
	existingProviderIds: string[];
}) {
	const [form, setForm] = useState<NewProviderForm>({
		providerId: "",
		name: "",
		models: [],
		defaultModel: "",
		apiKey: "",
		baseUrl: "",
		modelsSourceUrl: "",
		headers: {},
		timeoutMs: "",
		capabilities: ["streaming", "tools"],
	});
	const [showApiKey, setShowApiKey] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const normalizedProviderId = useMemo(
		() => form.providerId.trim().toLowerCase().replace(/\s+/g, "-"),
		[form.providerId],
	);

	const duplicateProviderId =
		existingProviderIds.includes(normalizedProviderId);
	const hasManualModels = form.models.length > 0;
	const hasModelsSource = form.modelsSourceUrl.trim().length > 0;
	const canSave =
		normalizedProviderId.length > 0 &&
		form.name.trim().length > 0 &&
		form.baseUrl.trim().length > 0 &&
		(hasManualModels || hasModelsSource) &&
		!duplicateProviderId;

	const updateModels = (nextModels: string[]) => {
		setForm((prev) => {
			return {
				...prev,
				models: nextModels,
				defaultModel: !nextModels.includes(prev.defaultModel)
					? (nextModels[0] ?? "")
					: prev.defaultModel || nextModels[0] || "",
			};
		});
	};

	const toggleCapability = (cap: Capability) => {
		setForm((prev) => ({
			...prev,
			capabilities: prev.capabilities.includes(cap)
				? prev.capabilities.filter((c) => c !== cap)
				: [...prev.capabilities, cap],
		}));
	};

	const addHeader = () => {
		setForm((prev) => ({ ...prev, headers: { ...prev.headers, "": "" } }));
	};

	const updateHeaderKey = (oldKey: string, newKey: string, idx: number) => {
		const entries = Object.entries(form.headers);
		const next: Record<string, string> = {};
		entries.forEach(([key, value], index) => {
			next[index === idx ? newKey : key] = value;
		});
		if (oldKey !== newKey) {
			delete next[oldKey];
		}
		setForm((prev) => ({ ...prev, headers: next }));
	};

	const updateHeaderValue = (key: string, value: string) => {
		setForm((prev) => ({
			...prev,
			headers: { ...prev.headers, [key]: value },
		}));
	};

	const removeHeader = (key: string) => {
		const next = { ...form.headers };
		delete next[key];
		setForm((prev) => ({ ...prev, headers: next }));
	};

	const handleSave = async () => {
		if (!canSave || saving) {
			return;
		}
		setSaving(true);
		setError(null);
		try {
			await onSave({
				providerId: normalizedProviderId,
				name: form.name.trim(),
				baseUrl: form.baseUrl.trim(),
				apiKey: form.apiKey.trim() || undefined,
				headers: Object.fromEntries(
					Object.entries(form.headers)
						.map(([key, value]) => [key.trim(), value])
						.filter(([key]) => key.length > 0),
				),
				timeoutMs:
					form.timeoutMs.trim().length > 0
						? Number.parseInt(form.timeoutMs.trim(), 10)
						: undefined,
				models: form.models,
				defaultModelId: form.defaultModel || form.models[0],
				modelsSourceUrl: form.modelsSourceUrl.trim() || undefined,
				capabilities:
					form.capabilities.length > 0 ? form.capabilities : undefined,
			});
		} catch (saveError) {
			setError(
				saveError instanceof Error ? saveError.message : String(saveError),
			);
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="flex flex-col gap-4">
			<label className="flex flex-col gap-1 text-[13px] font-semibold">
				Name
				<input
					className={FIELD_CLASS}
					onChange={(e) =>
						setForm((prev) => ({ ...prev, name: e.target.value }))
					}
					placeholder="My service"
					type="text"
					value={form.name}
				/>
			</label>
			<div>
				<label className="flex flex-col gap-1 text-[13px] font-semibold">
					Short name
					<input
						className={FIELD_CLASS}
						onChange={(e) =>
							setForm((prev) => ({ ...prev, providerId: e.target.value }))
						}
						placeholder="my-service"
						type="text"
						value={form.providerId}
					/>
				</label>
				<p className="mt-1 text-xs text-muted-foreground">
					Nimble uses this to tell services apart.
				</p>
				{duplicateProviderId ? (
					<p className="mt-1 text-xs text-destructive" role="alert">
						That short name is taken. Choose another.
					</p>
				) : null}
			</div>
			<label className="flex flex-col gap-1 text-[13px] font-semibold">
				Web address
				<input
					className={FIELD_CLASS}
					onChange={(e) =>
						setForm((prev) => ({ ...prev, baseUrl: e.target.value }))
					}
					placeholder="https://api.example.com/v1"
					type="url"
					value={form.baseUrl}
				/>
			</label>
			<div>
				<Label className="mb-1 block text-[13px] font-semibold">
					Key (if it needs one)
				</Label>
				<div className="relative">
					<input
						aria-label="Key"
						className={cn(FIELD_CLASS, "pr-20 font-mono")}
						onChange={(e) =>
							setForm((prev) => ({ ...prev, apiKey: e.target.value }))
						}
						type={showApiKey ? "text" : "password"}
						value={form.apiKey}
					/>
					<div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
						<Button
							aria-label={showApiKey ? "Hide key" : "Show key"}
							className="rounded-md p-1 transition-colors"
							onClick={() => setShowApiKey(!showApiKey)}
							variant="ghost"
						>
							{showApiKey ? (
								<EyeOff className="h-4 w-4" />
							) : (
								<Eye className="h-4 w-4" />
							)}
						</Button>
						<Button
							aria-label="Copy key"
							className="rounded-md p-1 transition-colors"
							onClick={() => navigator.clipboard.writeText(form.apiKey)}
							variant="ghost"
						>
							<Copy className="h-4 w-4" />
						</Button>
					</div>
				</div>
			</div>
			<div>
				<Label className="mb-1 block text-[13px] font-semibold">Models</Label>
				<ModelIdInput models={form.models} onChange={updateModels} />
				<p className="mt-1 text-xs text-muted-foreground">
					Add at least one model name, or give the address of the model list
					under More options.
				</p>
			</div>

			{form.models.length > 1 ? (
				<label className="flex flex-col gap-1 text-[13px] font-semibold">
					Model to use first
					<select
						className={FIELD_CLASS}
						onChange={(e) =>
							setForm((prev) => ({ ...prev, defaultModel: e.target.value }))
						}
						value={form.defaultModel}
					>
						{form.models.map((model) => (
							<option key={model} value={model}>
								{model}
							</option>
						))}
					</select>
				</label>
			) : null}

			<details>
				<summary className="w-fit cursor-pointer text-[13px] text-muted-foreground hover:text-foreground">
					More options
				</summary>
				<div className="mt-3 flex flex-col gap-4">
					<div>
						<label className="flex flex-col gap-1 text-[13px] font-semibold">
							Address of the model list
							<input
								className={FIELD_CLASS}
								onChange={(e) =>
									setForm((prev) => ({
										...prev,
										modelsSourceUrl: e.target.value,
									}))
								}
								placeholder="https://api.example.com/v1/models"
								type="url"
								value={form.modelsSourceUrl}
							/>
						</label>
						<p className="mt-1 text-xs text-muted-foreground">
							The list must be in the same form as OpenAI's /models reply.
						</p>
					</div>
					<fieldset>
						<legend className="mb-2 text-[13px] font-semibold">
							What its models can do
						</legend>
						<div className="flex flex-wrap gap-2">
							{CAPABILITY_OPTIONS.map((cap) => (
								<label
									className="flex cursor-pointer items-center gap-2 text-[13px]"
									key={cap}
								>
									<input
										checked={form.capabilities.includes(cap)}
										onChange={() => toggleCapability(cap)}
										type="checkbox"
									/>
									{CAPABILITY_TEXT[cap]}
								</label>
							))}
						</div>
					</fieldset>
					<label className="flex flex-col gap-1 text-[13px] font-semibold">
						How long to wait for a reply (milliseconds)
						<input
							className={FIELD_CLASS}
							onChange={(e) =>
								setForm((prev) => ({ ...prev, timeoutMs: e.target.value }))
							}
							placeholder="30000"
							type="number"
							value={form.timeoutMs}
						/>
					</label>
					<div className="flex flex-col gap-2">
						<p className="text-[13px] font-semibold">Extra headers</p>
						{Object.entries(form.headers).map(([key, value], idx) => (
							<div className="flex items-center gap-2" key={key}>
								<input
									aria-label="Header name"
									className={cn(FIELD_CLASS, "flex-1 font-mono text-xs")}
									onChange={(e) => updateHeaderKey(key, e.target.value, idx)}
									placeholder="Header name"
									type="text"
									value={key}
								/>
								<input
									aria-label="Header value"
									className={cn(FIELD_CLASS, "flex-1 font-mono text-xs")}
									onChange={(e) => updateHeaderValue(key, e.target.value)}
									placeholder="Value"
									type="text"
									value={value}
								/>
								<Button
									aria-label="Remove header"
									className="rounded-md p-2 text-muted-foreground hover:text-destructive transition-colors"
									onClick={() => removeHeader(key)}
									variant="ghost"
								>
									<Trash2 className="h-4 w-4" />
								</Button>
							</div>
						))}
						<Button
							className="w-fit"
							onClick={addHeader}
							size="sm"
							type="button"
							variant="ghost"
						>
							<Plus className="h-3 w-3" />
							Add header
						</Button>
					</div>
				</div>
			</details>

			{error ? (
				<div role="alert">
					<p className="text-[13px] text-destructive">
						Nimble could not add this service. Check the web address and key,
						then try again.
					</p>
					<p className="break-words text-xs text-muted-foreground">{error}</p>
				</div>
			) : null}

			<div className="flex items-center justify-end gap-3 pt-2">
				<Button onClick={onBack} size="sm" type="button" variant="outline">
					Cancel
				</Button>
				<Button
					disabled={!canSave || saving}
					onClick={() => void handleSave()}
					size="sm"
					type="button"
				>
					{saving ? "Saving..." : "Add service"}
				</Button>
			</div>
		</div>
	);
}
