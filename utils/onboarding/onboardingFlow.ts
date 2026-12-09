/**
 * Onboarding flow: which resources to reuse or create, and the screen state
 * machine. Pure — React and the network live in the components.
 */

export const DEFAULT_BUCKET_NAME = "Default";
export const BUCKET_SCOPE_PREFIX = "message-bucket-creation:";

export interface PlanBucket {
  id: string;
  name: string;
  isOrphan?: boolean | null;
  isProtected?: boolean | null;
  /** Shared with me / public buckets the user cannot write to are excluded. */
  userPermissions?: { canWrite: boolean; isOwner: boolean } | null;
  magicCode?: string | null;
}

export interface PlanToken {
  id: string;
  name: string;
  token: string | null;
  isExpired: boolean;
  scopes: string[] | null;
}

export type BucketPlan =
  | { kind: "reuse"; bucket: PlanBucket }
  | { kind: "create"; name: string };

export type TokenPlan =
  | { kind: "reuse"; token: PlanToken }
  | { kind: "create" };

export interface ProvisioningPlan {
  bucket: BucketPlan;
  token: TokenPlan;
  /** Nothing to create: the flow skips the naming screen. */
  needsInput: boolean;
}

export function cleanBucketName(name: string): string {
  return name.trim() || DEFAULT_BUCKET_NAME;
}

export function isReusableBucket(bucket: PlanBucket): boolean {
  if (bucket.isOrphan || bucket.isProtected) return false;
  const permissions = bucket.userPermissions;
  // Missing permissions (older cache rows) are treated as writable.
  return permissions ? permissions.canWrite || permissions.isOwner : true;
}

/** A stored, live token that can address this bucket and is not a device/system token. */
export function isReusableToken(token: PlanToken, bucketId: string): boolean {
  if (!token.token || token.isExpired) return false;
  const scopes = token.scopes ?? [];
  if (scopes.some((s) => s === "watch" || s === "passthrough")) return false;
  const bucketScopes = scopes.filter((s) => s.startsWith(BUCKET_SCOPE_PREFIX));
  if (bucketScopes.length === 0) return true;
  return bucketScopes.includes(`${BUCKET_SCOPE_PREFIX}${bucketId}`);
}

/**
 * Reuse what the account already has (the backend may have created a default
 * bucket and token at registration); create only what is missing.
 */
export function planProvisioning(input: {
  buckets: PlanBucket[];
  tokens: PlanToken[];
  bucketName: string;
}): ProvisioningPlan {
  const bucket = input.buckets.find(isReusableBucket);
  if (!bucket) {
    return {
      bucket: { kind: "create", name: cleanBucketName(input.bucketName) },
      token: { kind: "create" },
      needsInput: true,
    };
  }
  const token = input.tokens.find((t) => isReusableToken(t, bucket.id));
  return {
    bucket: { kind: "reuse", bucket },
    token: token ? { kind: "reuse", token } : { kind: "create" },
    // An existing bucket with no token still needs no typing: the token is created silently.
    needsInput: false,
  };
}

// ---------------------------------------------------------------------------
// Screen state machine
// ---------------------------------------------------------------------------

export type FlowPhase = "loading" | "setup" | "advanced" | "done";
export type AdvancedSection = "server" | "appearance" | "retention";

export type TestStatus = "idle" | "sending" | "sent" | "failed";

export interface FlowState {
  phase: FlowPhase;
  /** Where the Advanced screen returns to. */
  returnPhase: Exclude<FlowPhase, "advanced" | "loading">;
  advancedSection: AdvancedSection;
  bucketName: string;
  provisioning: "idle" | "running" | "failed";
  test: TestStatus;
}

export type FlowEvent =
  | { type: "RESOURCES_RESOLVED"; needsInput: boolean }
  | { type: "SET_BUCKET_NAME"; name: string }
  | { type: "OPEN_ADVANCED"; section?: AdvancedSection }
  | { type: "SELECT_ADVANCED_SECTION"; section: AdvancedSection }
  | { type: "CLOSE_ADVANCED" }
  | { type: "PROVISION_START" }
  | { type: "PROVISION_SUCCESS" }
  | { type: "PROVISION_FAILURE" }
  | { type: "TEST_START" }
  | { type: "TEST_RESULT"; ok: boolean };

export const initialFlowState: FlowState = {
  phase: "loading",
  returnPhase: "setup",
  advancedSection: "server",
  bucketName: DEFAULT_BUCKET_NAME,
  provisioning: "idle",
  test: "idle",
};

export function flowReducer(state: FlowState, event: FlowEvent): FlowState {
  switch (event.type) {
    case "RESOURCES_RESOLVED":
      // Only the first answer routes; later refetches must not yank the user around.
      if (state.phase !== "loading") return state;
      return { ...state, phase: event.needsInput ? "setup" : "done" };
    case "SET_BUCKET_NAME":
      return { ...state, bucketName: event.name };
    case "OPEN_ADVANCED":
      if (state.phase !== "setup" && state.phase !== "done") return state;
      return {
        ...state,
        phase: "advanced",
        returnPhase: state.phase,
        advancedSection: event.section ?? state.advancedSection,
      };
    case "SELECT_ADVANCED_SECTION":
      return state.phase === "advanced"
        ? { ...state, advancedSection: event.section }
        : state;
    case "CLOSE_ADVANCED":
      return state.phase === "advanced"
        ? { ...state, phase: state.returnPhase }
        : state;
    case "PROVISION_START":
      return state.phase === "setup" ? { ...state, provisioning: "running" } : state;
    case "PROVISION_SUCCESS":
      return state.phase === "setup"
        ? { ...state, phase: "done", provisioning: "idle" }
        : state;
    case "PROVISION_FAILURE":
      // Stay on the naming screen: the typed name is kept and the button retries.
      return state.phase === "setup" ? { ...state, provisioning: "failed" } : state;
    case "TEST_START":
      return state.phase === "done" ? { ...state, test: "sending" } : state;
    case "TEST_RESULT":
      return state.phase === "done"
        ? { ...state, test: event.ok ? "sent" : "failed" }
        : state;
  }
}
