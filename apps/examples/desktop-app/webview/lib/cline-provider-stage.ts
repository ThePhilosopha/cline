import {
	type ClineProviderStage,
	clineProviderCapabilities,
	clineProviderStageTitle,
} from "@cline/shared/browser";

export {
	type ClineProviderStage,
	clineProviderCapabilities,
	resolveClineProviderStage,
} from "@cline/shared/browser";

export const CLINE_PROVIDER_STAGE_FLAG = "code-cline-provider-stage";

/**
 * Nimble does not use Cline's hosted services (accounts, credits, Cloud and
 * connectors), which end on January 15, 2027. It always runs in the "removed"
 * stage instead of waiting for Cline's feature flag to say so.
 *
 * Tests of the inherited Cline behaviour mock this to undefined, which hands
 * the decision back to the feature flag.
 */
export const NIMBLE_CLINE_PROVIDER_STAGE: ClineProviderStage | undefined = {
	stage: "removed",
};

export function isClineManagedProvider(provider: string | undefined): boolean {
	return provider === "cline" || provider === "cline-pass";
}

/** The end of every removed-provider message; the transcript matches on it. */
export const CLINE_PROVIDER_REMOVED_GUIDANCE =
	"Choose another provider to continue. Your conversations and settings are not affected.";

/** Led by the PostHog title when one is set, so it names the notice's date. */
export function clineProviderRemovedMessage(
	state?: ClineProviderStage,
): string {
	return `${clineProviderStageTitle("removed", state)}. ${CLINE_PROVIDER_REMOVED_GUIDANCE}`;
}

/** The message without a PostHog title. */
export const CLINE_PROVIDER_REMOVED_MESSAGE = clineProviderRemovedMessage();

export class ClineProviderRemovedError extends Error {
	constructor(state?: ClineProviderStage) {
		super(clineProviderRemovedMessage(state));
		this.name = "ClineProviderRemovedError";
	}
}

/**
 * The Claude subscription route hands each request to Claude Code, which edits
 * files without asking Nimble first and loads its own settings. It stays off
 * until Nimble's approvals cover it. Claude through an API key is unaffected.
 */
export function isPausedProvider(provider: string | undefined): boolean {
	return provider === "claude-code";
}

export function assertClineProviderAvailable(
	state: ClineProviderStage | undefined,
	providerId: string | undefined,
): void {
	if (isPausedProvider(providerId)) {
		throw new Error(
			`Using a Claude subscription is paused in Nimble, but Claude still works with an API key. ${CLINE_PROVIDER_REMOVED_GUIDANCE}`,
		);
	}
	if (
		!clineProviderCapabilities(state).canUseClineProvider &&
		isClineManagedProvider(providerId)
	) {
		throw new ClineProviderRemovedError(state);
	}
}
