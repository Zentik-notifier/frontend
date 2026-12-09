/**
 * Onboarding status: what the persisted flags say, and what the account
 * actually owns. Pure — no React, no storage — so it can be unit tested.
 *
 * Legacy note: older builds persisted a skip as `hasCompletedOnboarding: true`,
 * indistinguishable from finishing. For those accounts the resources decide:
 * a flag with no bucket / no token behind it is an incomplete setup.
 */

export type PushPrimerChoice = "accepted" | "deferred";

export interface OnboardingPersisted {
  hasCompletedOnboarding: boolean;
  /** ISO timestamp of an explicit "Skip for now" press. */
  skippedAt?: string | null;
  /** ISO timestamp of finishing the flow. */
  completedAt?: string | null;
  /** Answer to the in-app push explainer shown before the OS prompt. */
  pushPrimer?: PushPrimerChoice | null;
}

export type OnboardingStatus =
  | "not_started"
  | "skipped"
  | "completed"
  | "unknown";

export interface SetupResources {
  /** False while the bucket / token queries have not answered yet. */
  loaded: boolean;
  hasBucket: boolean;
  hasToken: boolean;
}

const isIsoString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0;

/** Reads whatever is stored (possibly `{}` or a legacy shape) into the typed form. */
export function normalizeOnboarding(raw: unknown): OnboardingPersisted {
  const source =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>)
      : {};
  const primer = source.pushPrimer;
  return {
    hasCompletedOnboarding: source.hasCompletedOnboarding === true,
    skippedAt: isIsoString(source.skippedAt) ? source.skippedAt : null,
    completedAt: isIsoString(source.completedAt) ? source.completedAt : null,
    pushPrimer: primer === "accepted" || primer === "deferred" ? primer : null,
  };
}

export function resolveOnboardingStatus(
  persisted: OnboardingPersisted,
  resources: SetupResources
): OnboardingStatus {
  if (persisted.completedAt) return "completed";
  if (persisted.skippedAt) return "skipped";
  if (!persisted.hasCompletedOnboarding) return "not_started";

  // Legacy: the flag is set but carries no timestamp. Judge by what exists.
  if (!resources.loaded) return "unknown";
  return resources.hasBucket && resources.hasToken ? "completed" : "skipped";
}

/** Mirrors the auto-open rule: a first run opens the flow, a skip does not. */
export function shouldAutoOpenOnboarding(persisted: OnboardingPersisted): boolean {
  return !persisted.hasCompletedOnboarding;
}

/** The home "Resume setup" button: skipped or never finished. Unknown shows nothing. */
export function shouldOfferResume(status: OnboardingStatus): boolean {
  return status === "skipped" || status === "not_started";
}

export function markSkipped(
  persisted: OnboardingPersisted,
  now: Date
): OnboardingPersisted {
  return {
    ...persisted,
    hasCompletedOnboarding: true,
    skippedAt: now.toISOString(),
    completedAt: null,
  };
}

export function markCompleted(
  persisted: OnboardingPersisted,
  now: Date
): OnboardingPersisted {
  return {
    ...persisted,
    hasCompletedOnboarding: true,
    skippedAt: null,
    completedAt: now.toISOString(),
  };
}
