/**
 * Onboarding flow: which resources to reuse or create, and the screen state
 * machine. Pure — React and the network live in the components.
 */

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

/** `fallback` is the localized default bucket name. */
export function cleanBucketName(name: string, fallback: string): string {
  return name.trim() || fallback;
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
  /** Localized default bucket name, used when the typed one is blank. */
  fallbackName: string;
}): ProvisioningPlan {
  const bucket = input.buckets.find(isReusableBucket);
  if (!bucket) {
    return {
      bucket: { kind: "create", name: cleanBucketName(input.bucketName, input.fallbackName) },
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
// Network-answered account resources
// ---------------------------------------------------------------------------

/**
 * What the SERVER said the account owns. A cache-first read cannot stand in
 * for it: on a fresh install the cache is empty while the backend has already
 * made a default bucket and token, so "empty" must never be inferred before
 * the network has answered.
 */
export type NetworkResources =
  | { status: "pending" }
  | { status: "failed" }
  | { status: "answered"; buckets: PlanBucket[]; tokens: PlanToken[] };

export type NetworkEvent =
  | { type: "FETCH_START" }
  | { type: "FETCH_OK"; buckets: PlanBucket[]; tokens: PlanToken[] }
  | { type: "FETCH_FAIL" };

export const initialNetworkResources: NetworkResources = { status: "pending" };

export function networkReducer(
  state: NetworkResources,
  event: NetworkEvent
): NetworkResources {
  switch (event.type) {
    case "FETCH_START":
      return { status: "pending" };
    case "FETCH_OK":
      return { status: "answered", buckets: event.buckets, tokens: event.tokens };
    case "FETCH_FAIL":
      // A refresh that fails keeps an earlier answer; only a first failure is "failed".
      return state.status === "answered" ? state : { status: "failed" };
  }
}

/** The flow event the account resources justify, or null while unanswered. */
export function selectRoutingEvent(
  net: NetworkResources,
  fallbackName: string
): FlowEvent | null {
  switch (net.status) {
    case "pending":
      return null;
    case "failed":
      return { type: "RESOURCES_FAILED" };
    case "answered":
      return {
        type: "RESOURCES_ANSWERED",
        needsInput: planProvisioning({
          buckets: net.buckets,
          tokens: net.tokens,
          bucketName: "",
          fallbackName,
        }).needsInput,
      };
  }
}

// ---------------------------------------------------------------------------
// Screen state machine
// ---------------------------------------------------------------------------

export type FlowPhase = "loading" | "setup" | "advanced" | "done";
export type AdvancedSection = "server" | "appearance" | "retention";

export type TestStatus = "idle" | "sending" | "sent" | "failed";

export interface FlowState {
  phase: FlowPhase;
  /** Loading phase only: the account fetch is in flight or failed (retry). */
  resources: "pending" | "failed" | "answered";
  /** Where the Advanced screen returns to. */
  returnPhase: Exclude<FlowPhase, "advanced" | "loading">;
  advancedSection: AdvancedSection;
  bucketName: string;
  provisioning: "idle" | "running" | "failed";
  test: TestStatus;
}

export type FlowEvent =
  | { type: "RESOURCES_ANSWERED"; needsInput: boolean }
  | { type: "RESOURCES_FAILED" }
  /** The account may have changed (new server): ask again before routing. */
  | { type: "RESOURCES_RELOAD" }
  | { type: "SET_BUCKET_NAME"; name: string }
  | { type: "OPEN_ADVANCED"; section?: AdvancedSection }
  | { type: "SELECT_ADVANCED_SECTION"; section: AdvancedSection }
  | { type: "CLOSE_ADVANCED" }
  | { type: "PROVISION_START" }
  | { type: "PROVISION_SUCCESS" }
  | { type: "PROVISION_FAILURE" }
  | { type: "TEST_START" }
  | { type: "TEST_RESULT"; ok: boolean };

export function createInitialFlowState(defaultBucketName: string): FlowState {
  return {
    phase: "loading",
    resources: "pending",
    returnPhase: "setup",
    advancedSection: "server",
    bucketName: defaultBucketName,
    provisioning: "idle",
    test: "idle",
  };
}

export function flowReducer(state: FlowState, event: FlowEvent): FlowState {
  switch (event.type) {
    case "RESOURCES_ANSWERED": {
      const target = event.needsInput ? "setup" : "done";
      if (state.phase === "loading") {
        return { ...state, phase: target, returnPhase: target, resources: "answered" };
      }
      // Answers that arrive after a route was chosen: a naming screen the
      // server just proved unnecessary gives way, unless Create already ran.
      if (event.needsInput || state.provisioning !== "idle") return state;
      if (state.phase === "setup") return { ...state, phase: "done" };
      if (state.phase === "advanced" && state.returnPhase === "setup") {
        return { ...state, returnPhase: "done" };
      }
      return state;
    }
    case "RESOURCES_FAILED":
      return state.phase === "loading" ? { ...state, resources: "failed" } : state;
    case "RESOURCES_RELOAD":
      if (state.provisioning === "running") return state;
      return { ...state, phase: "loading", resources: "pending", provisioning: "idle", test: "idle" };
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
