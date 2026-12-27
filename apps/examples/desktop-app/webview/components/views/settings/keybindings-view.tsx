"use client";

import { Kbd, KbdGroup } from "@cline/ui";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { desktopClient } from "@/lib/desktop-client";
import {
	acceleratorFromEvent,
	acceleratorKeys,
	canonicalAccelerator,
	DEFAULT_QUIT_HOLD_MS,
	defaultKeybindings,
	isMacPlatform,
	KEYBINDING_DEFINITIONS,
	type KeybindingActionId,
	type KeybindingEntry,
	type ResolvedKeybindings,
	saveKeybindings,
	suspendShortcuts,
	useKeybindings,
} from "@/lib/keybindings";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "../page-layout";
import { SettingsGroup, SettingsRow } from "./settings-blocks";

/** Plain names for this page; the shared definitions keep their own. */
const SHORTCUT_NAMES: Record<KeybindingActionId, string> = {
	"new-session": "New conversation",
	"command-bar": "Search conversations",
	"open-settings": "Open settings",
	"toggle-terminal": "Show or hide the terminal",
	quit: "Quit Nimble",
};

function ShortcutRecorder({
	value,
	onChange,
}: {
	value: string;
	onChange: (key: string) => void;
}) {
	const [recording, setRecording] = useState(false);
	const [invalidShortcut, setInvalidShortcut] = useState(false);
	const modifierHint = isMacPlatform() ? "⌘, ⌃, or ⌥" : "Ctrl or Alt";

	useEffect(() => {
		if (!recording) return;
		// The keys being recorded must not run their current action meanwhile:
		// holding the quit keys to re-record them would otherwise quit the app.
		const release = suspendShortcuts();
		const onKeyDown = (event: KeyboardEvent) => {
			event.preventDefault();
			event.stopImmediatePropagation();
			if (event.key === "Escape") {
				setRecording(false);
				return;
			}
			if (event.key === "Backspace" || event.key === "Delete") {
				onChange("");
				setRecording(false);
				return;
			}
			const accelerator = acceleratorFromEvent(event);
			if (!accelerator) {
				setInvalidShortcut(true);
				return;
			}
			onChange(accelerator);
			setRecording(false);
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("keydown", onKeyDown, true);
			release();
		};
	}, [onChange, recording]);

	return (
		<Button
			className={cn("min-w-32", recording && "ring-2 ring-primary")}
			onBlur={() => setRecording(false)}
			onClick={() => {
				setInvalidShortcut(false);
				setRecording((current) => !current);
			}}
			size="sm"
			title={`Click, then press a shortcut with ${modifierHint}, or F1–F24. Esc cancels, Backspace removes it.`}
			type="button"
			variant="outline"
		>
			{recording ? (
				invalidShortcut ? (
					`Use ${modifierHint}, or F1–F24`
				) : (
					"Press shortcut…"
				)
			) : value ? (
				<KbdGroup>
					{acceleratorKeys(value).map((part) => (
						<Kbd key={part}>{part}</Kbd>
					))}
				</KbdGroup>
			) : (
				"None"
			)}
		</Button>
	);
}

export function KeybindingsContent() {
	const stored = useKeybindings();
	const [draft, setDraft] = useState<ResolvedKeybindings>(stored);
	const [error, setError] = useState<string | null>(null);
	// Every save is broadcast back as `stored`; while any save is still in
	// flight those broadcasts may predate the current draft, so they are
	// ignored rather than rolling newer edits back.
	const pendingSaves = useRef(0);

	// Follow external changes (file edits, other windows).
	useEffect(() => {
		if (pendingSaves.current === 0) setDraft(stored);
	}, [stored]);

	const persist = (next: ResolvedKeybindings) => {
		setDraft(next);
		setError(null);
		pendingSaves.current += 1;
		void saveKeybindings(next)
			.catch((cause) =>
				setError(cause instanceof Error ? cause.message : String(cause)),
			)
			.finally(() => {
				pendingSaves.current -= 1;
			});
	};

	const update = (id: KeybindingActionId, patch: Partial<KeybindingEntry>) =>
		persist({ ...draft, [id]: { ...draft[id], ...patch } });

	const conflicts = (id: KeybindingActionId) => {
		// Compare platform-resolved shortcuts so "Cmd+N" clashes with "Mod+N".
		const key = canonicalAccelerator(draft[id].key);
		if (!key) return null;
		const other = KEYBINDING_DEFINITIONS.find(
			(other) =>
				other.id !== id && canonicalAccelerator(draft[other.id].key) === key,
		);
		return other ? SHORTCUT_NAMES[other.id] : null;
	};

	return (
		<PageFrame contentClassName="max-w-190">
			<PageHeader
				description="Press a shortcut to change it."
				title="Keyboard shortcuts"
			/>
			{error ? (
				<div className="mb-4" role="alert">
					<p className="text-[13px] text-destructive">
						Nimble could not save that shortcut. Try again.
					</p>
					<p className="break-words text-xs text-muted-foreground">{error}</p>
				</div>
			) : null}
			<SettingsGroup title="Shortcuts">
				{KEYBINDING_DEFINITIONS.map((definition) => {
					const entry = draft[definition.id];
					const conflict = conflicts(definition.id);
					const name = SHORTCUT_NAMES[definition.id];
					return (
						<SettingsRow
							description={
								definition.supportsHold
									? "Holding the keys avoids quitting by accident. Use 0 to quit at once."
									: undefined
							}
							error={
								conflict
									? `Also used for "${conflict}". Choose a different shortcut.`
									: null
							}
							key={definition.id}
							title={name}
						>
							<div className="flex shrink-0 flex-wrap items-center gap-3">
								{definition.supportsHold && entry.key ? (
									<label
										className="flex items-center gap-2 text-xs text-muted-foreground"
										htmlFor={`keybinding-hold-${definition.id}`}
									>
										Hold for (seconds)
										<Input
											aria-label={`${name}: hold for (seconds)`}
											id={`keybinding-hold-${definition.id}`}
											className="h-8 w-16"
											min={0}
											max={5}
											onChange={(event) => {
												const seconds = Number(event.target.value);
												if (!Number.isFinite(seconds)) return;
												update(definition.id, {
													holdMs: Math.round(
														Math.min(5, Math.max(0, seconds)) * 1000,
													),
												});
											}}
											step={0.1}
											type="number"
											value={(entry.holdMs ?? 0) / 1000}
										/>
									</label>
								) : null}
								<ShortcutRecorder
									onChange={(key) =>
										update(definition.id, {
											key,
											...(definition.supportsHold && !entry.holdMs
												? { holdMs: DEFAULT_QUIT_HOLD_MS }
												: {}),
										})
									}
									value={entry.key}
								/>
							</div>
						</SettingsRow>
					);
				})}
			</SettingsGroup>
			<Button
				onClick={() => persist(defaultKeybindings())}
				size="sm"
				type="button"
				variant="outline"
			>
				Put back the originals
			</Button>
			<details className="mt-6 text-[13px] text-muted-foreground">
				<summary className="w-fit cursor-pointer hover:text-foreground">
					Technical details
				</summary>
				<div className="mt-3 flex flex-col items-start gap-2">
					<p>Shortcuts are saved in a file on this computer.</p>
					<Button
						onClick={() =>
							void desktopClient.invoke("open_keybindings_file").catch(() => {})
						}
						size="sm"
						type="button"
						variant="outline"
					>
						Open keybindings.json
					</Button>
				</div>
			</details>
		</PageFrame>
	);
}
