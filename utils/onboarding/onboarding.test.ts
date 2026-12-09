import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  markCompleted,
  markSkipped,
  normalizeOnboarding,
  resolveOnboardingStatus,
  shouldAutoOpenOnboarding,
  shouldOfferResume,
} from "./onboardingStatus";
import {
  FlowState,
  createInitialFlowState,
  flowReducer,
  initialNetworkResources,
  networkReducer,
  planProvisioning,
  selectRoutingEvent,
  type PlanBucket,
  type PlanToken,
} from "./onboardingFlow";
import {
  buildMagicCodeCurl,
  buildTokenCurl,
  messageEndpoint,
} from "./curlBuilder";
import { runProvision, type ProvisionDeps, type ProvisionMemo } from "./provision";
import { decidePushPrimer, detectWebInstallGuide } from "./pushPrimer";

const FALLBACK = "My First Bucket";
const initialFlowState = createInitialFlowState(FALLBACK);
const none = { loaded: true, hasBucket: false, hasToken: false };
const all = { loaded: true, hasBucket: true, hasToken: true };
const now = new Date("2026-12-09T10:00:00.000Z");

describe("onboarding status", () => {
  it("normalises an empty or legacy stored object", () => {
    assert.deepEqual(normalizeOnboarding({}), {
      hasCompletedOnboarding: false,
      skippedAt: null,
      completedAt: null,
      pushPrimer: null,
    });
    assert.equal(normalizeOnboarding(undefined).hasCompletedOnboarding, false);
    assert.equal(normalizeOnboarding({ hasCompletedOnboarding: true }).hasCompletedOnboarding, true);
    assert.equal(normalizeOnboarding({ pushPrimer: "bogus" }).pushPrimer, null);
  });

  it("a fresh account is not_started and auto-opens", () => {
    const p = normalizeOnboarding({});
    assert.equal(resolveOnboardingStatus(p, none), "not_started");
    assert.equal(shouldAutoOpenOnboarding(p), true);
  });

  it("an explicit skip is resumable and does not auto-open again", () => {
    const p = markSkipped(normalizeOnboarding({}), now);
    assert.equal(resolveOnboardingStatus(p, all), "skipped");
    assert.equal(shouldAutoOpenOnboarding(p), false);
    assert.equal(shouldOfferResume(resolveOnboardingStatus(p, all)), true);
  });

  it("finishing clears the skip", () => {
    const p = markCompleted(markSkipped(normalizeOnboarding({}), now), now);
    assert.equal(p.skippedAt, null);
    assert.equal(resolveOnboardingStatus(p, none), "completed");
    assert.equal(shouldOfferResume("completed"), false);
  });

  it("legacy flag without timestamps is judged by the resources", () => {
    const legacy = normalizeOnboarding({ hasCompletedOnboarding: true });
    assert.equal(resolveOnboardingStatus(legacy, none), "skipped");
    assert.equal(resolveOnboardingStatus(legacy, { ...all, hasToken: false }), "skipped");
    assert.equal(resolveOnboardingStatus(legacy, all), "completed");
  });

  it("unanswered queries never claim the setup is incomplete", () => {
    const legacy = normalizeOnboarding({ hasCompletedOnboarding: true });
    const status = resolveOnboardingStatus(legacy, { loaded: false, hasBucket: false, hasToken: false });
    assert.equal(status, "unknown");
    assert.equal(shouldOfferResume(status), false);
  });
});

const bucket = (over: Partial<PlanBucket> = {}): PlanBucket => ({
  id: "b1",
  name: "Home",
  ...over,
});
const token = (over: Partial<PlanToken> = {}): PlanToken => ({
  id: "t1",
  name: "tok",
  token: "secret-1",
  isExpired: false,
  scopes: null,
  ...over,
});

describe("provisioning plan", () => {
  it("creates both and asks for a name on a bare account", () => {
    const plan = planProvisioning({ buckets: [], tokens: [], bucketName: "  ", fallbackName: FALLBACK });
    assert.deepEqual(plan.bucket, { kind: "create", name: FALLBACK });
    assert.equal(plan.token.kind, "create");
    assert.equal(plan.needsInput, true);
  });

  it("reuses an existing bucket and token and asks for nothing", () => {
    const plan = planProvisioning({ buckets: [bucket()], tokens: [token()], bucketName: "x", fallbackName: FALLBACK });
    assert.equal(plan.bucket.kind, "reuse");
    assert.equal(plan.token.kind, "reuse");
    assert.equal(plan.needsInput, false);
  });

  it("creates only the token when a bucket exists without one", () => {
    const plan = planProvisioning({ buckets: [bucket()], tokens: [], bucketName: "x", fallbackName: FALLBACK });
    assert.equal(plan.bucket.kind, "reuse");
    assert.equal(plan.token.kind, "create");
    assert.equal(plan.needsInput, false);
  });

  it("skips orphan, protected and read-only buckets", () => {
    const plan = planProvisioning({
      buckets: [
        bucket({ id: "o", isOrphan: true }),
        bucket({ id: "p", isProtected: true }),
        bucket({ id: "r", userPermissions: { canWrite: false, isOwner: false } }),
      ],
      tokens: [token()],
      bucketName: "Mine",
      fallbackName: FALLBACK,
    });
    assert.deepEqual(plan.bucket, { kind: "create", name: "Mine" });
  });

  it("does not reuse expired, unstored, watch or other-bucket tokens", () => {
    const tokens = [
      token({ id: "e", isExpired: true }),
      token({ id: "n", token: null }),
      token({ id: "w", scopes: ["watch"] }),
      token({ id: "x", scopes: ["message-bucket-creation:other"] }),
    ];
    const plan = planProvisioning({ buckets: [bucket()], tokens, bucketName: "x", fallbackName: FALLBACK });
    assert.equal(plan.token.kind, "create");
    const scoped = token({ id: "s", scopes: ["message-bucket-creation:b1"] });
    const ok = planProvisioning({ buckets: [bucket()], tokens: [...tokens, scoped], bucketName: "x", fallbackName: FALLBACK });
    assert.equal(ok.token.kind === "reuse" && ok.token.token.id, "s");
  });
});

describe("flow reducer", () => {
  const run = (events: Parameters<typeof flowReducer>[1][], from: FlowState = initialFlowState) =>
    events.reduce(flowReducer, from);

  it("routes to setup or straight to done; a later answer never sends done back to setup", () => {
    assert.equal(run([{ type: "RESOURCES_ANSWERED", needsInput: true }]).phase, "setup");
    assert.equal(run([{ type: "RESOURCES_ANSWERED", needsInput: false }]).phase, "done");
    const later = run([
      { type: "RESOURCES_ANSWERED", needsInput: false },
      { type: "RESOURCES_ANSWERED", needsInput: true },
    ]);
    assert.equal(later.phase, "done");
  });

  it("Advanced returns to where it was opened from, keeping the typed name", () => {
    const s = run([
      { type: "RESOURCES_ANSWERED", needsInput: true },
      { type: "SET_BUCKET_NAME", name: "Garage" },
      { type: "OPEN_ADVANCED", section: "retention" },
    ]);
    assert.equal(s.phase, "advanced");
    assert.equal(s.advancedSection, "retention");
    const back = flowReducer(s, { type: "CLOSE_ADVANCED" });
    assert.equal(back.phase, "setup");
    assert.equal(back.bucketName, "Garage");
  });

  it("cannot open Advanced while loading", () => {
    assert.equal(run([{ type: "OPEN_ADVANCED" }]).phase, "loading");
  });

  it("a failed provisioning stays on setup and can retry", () => {
    const s = run([
      { type: "RESOURCES_ANSWERED", needsInput: true },
      { type: "PROVISION_START" },
      { type: "PROVISION_FAILURE" },
    ]);
    assert.equal(s.phase, "setup");
    assert.equal(s.provisioning, "failed");
    const ok = run([{ type: "PROVISION_START" }, { type: "PROVISION_SUCCESS" }], s);
    assert.equal(ok.phase, "done");
  });

  it("tracks the test notification only on the done screen", () => {
    assert.equal(run([{ type: "TEST_START" }]).test, "idle");
    const s = run([
      { type: "RESOURCES_ANSWERED", needsInput: false },
      { type: "TEST_START" },
      { type: "TEST_RESULT", ok: false },
    ]);
    assert.equal(s.test, "failed");
  });
});

describe("curl builder", () => {
  it("builds a bearer curl against /message", () => {
    const curl = buildTokenCurl({ apiUrl: "https://zentik.example/", token: "abc", bucketId: "b1" });
    assert.match(curl, /^curl -X POST 'https:\/\/zentik\.example\/message' \\/);
    assert.match(curl, /Authorization: Bearer abc/);
    assert.match(curl, /"bucketId":"b1"/);
    assert.equal(messageEndpoint("https://h/"), "https://h/message");
  });

  it("prints placeholders when the token or bucket is missing", () => {
    const curl = buildTokenCurl({ apiUrl: "https://h", token: null, bucketId: "" });
    assert.match(curl, /Bearer YOUR_ACCESS_TOKEN/);
    assert.match(curl, /YOUR_BUCKET_ID/);
  });

  it("escapes single quotes so the command stays one shell word", () => {
    const curl = buildTokenCurl({ apiUrl: "https://h", token: "t", bucketId: "b", body: "it's" });
    assert.ok(curl.includes(`it'\\''s`));
  });

  it("the magic code variant carries no Authorization header", () => {
    const curl = buildMagicCodeCurl({ apiUrl: "https://h", magicCode: " code " });
    assert.ok(!curl.includes("Authorization"));
    assert.match(curl, /"magicCode":"code"/);
  });
});

describe("push primer", () => {
  it("holds the OS prompt back until the user accepts the explainer", () => {
    assert.equal(decidePushPrimer({ permission: "undetermined", choice: null }), "show-primer");
    assert.equal(decidePushPrimer({ permission: "undetermined", choice: "deferred" }), "show-primer");
    assert.equal(decidePushPrimer({ permission: "undetermined", choice: "accepted" }), "proceed");
  });

  it("never gets in the way of a decided or unsupported permission", () => {
    for (const permission of ["granted", "denied", "unsupported"] as const) {
      assert.equal(decidePushPrimer({ permission, choice: null }), "proceed");
    }
  });

  it("picks install instructions from the user agent", () => {
    assert.equal(detectWebInstallGuide("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari"), "ios-safari");
    assert.equal(detectWebInstallGuide("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile"), "android-chrome");
    assert.equal(detectWebInstallGuide("Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537"), "desktop-chromium");
    assert.equal(detectWebInstallGuide("Mozilla/5.0 (Macintosh) Version/17 Safari/605"), "generic");
  });
});

describe("network-answered routing", () => {
  const empty = { buckets: [], tokens: [] };

  it("cache empty, API not answered: nothing routes, so no naming screen", () => {
    assert.equal(selectRoutingEvent(initialNetworkResources, FALLBACK), null);
    const started = networkReducer(initialNetworkResources, { type: "FETCH_START" });
    assert.equal(selectRoutingEvent(started, FALLBACK), null);
    // And the flow stays on its loading phase.
    assert.equal(initialFlowState.phase, "loading");
  });

  it("an answered account with a backend default routes straight to done", () => {
    const net = networkReducer(initialNetworkResources, {
      type: "FETCH_OK",
      buckets: [bucket({ id: "d", name: FALLBACK })],
      tokens: [token({ scopes: ["message-bucket-creation:d"] })],
    });
    assert.deepEqual(selectRoutingEvent(net, FALLBACK), { type: "RESOURCES_ANSWERED", needsInput: false });
  });

  it("a truly empty answer routes to setup; a failure is a retry, never absent", () => {
    const answered = networkReducer(initialNetworkResources, { type: "FETCH_OK", ...empty });
    assert.deepEqual(selectRoutingEvent(answered, FALLBACK), { type: "RESOURCES_ANSWERED", needsInput: true });
    const failed = networkReducer(initialNetworkResources, { type: "FETCH_FAIL" });
    assert.deepEqual(selectRoutingEvent(failed, FALLBACK), { type: "RESOURCES_FAILED" });
    const s = flowReducer(initialFlowState, { type: "RESOURCES_FAILED" });
    assert.equal(s.phase, "loading");
    assert.equal(s.resources, "failed");
  });

  it("a later failed refresh keeps the earlier answer", () => {
    const answered = networkReducer(initialNetworkResources, { type: "FETCH_OK", ...empty });
    assert.equal(networkReducer(answered, { type: "FETCH_FAIL" }).status, "answered");
  });

  it("late-arriving resources move a naming screen to done before Create", () => {
    const onSetup = flowReducer(initialFlowState, { type: "RESOURCES_ANSWERED", needsInput: true });
    assert.equal(flowReducer(onSetup, { type: "RESOURCES_ANSWERED", needsInput: false }).phase, "done");
    const inAdvanced = flowReducer(onSetup, { type: "OPEN_ADVANCED" });
    const rerouted = flowReducer(inAdvanced, { type: "RESOURCES_ANSWERED", needsInput: false });
    assert.equal(flowReducer(rerouted, { type: "CLOSE_ADVANCED" }).phase, "done");
  });

  it("an answer never yanks the screen once Create is running", () => {
    const events: Parameters<typeof flowReducer>[1][] = [
      { type: "RESOURCES_ANSWERED", needsInput: true },
      { type: "PROVISION_START" },
    ];
    const running = events.reduce(flowReducer, initialFlowState);
    assert.equal(flowReducer(running, { type: "RESOURCES_ANSWERED", needsInput: false }).phase, "setup");
    assert.equal(flowReducer(running, { type: "RESOURCES_RELOAD" }).phase, "setup");
  });

  it("a server change reloads the routing", () => {
    const done = flowReducer(initialFlowState, { type: "RESOURCES_ANSWERED", needsInput: false });
    const reloaded = flowReducer(done, { type: "RESOURCES_RELOAD" });
    assert.equal(reloaded.phase, "loading");
    assert.equal(reloaded.resources, "pending");
  });
});

describe("idempotent Create", () => {
  const harness = (resources: { buckets: PlanBucket[]; tokens: PlanToken[] }) => {
    const calls = { created: [] as string[], minted: [] as string[], linked: [] as string[] };
    const deps: ProvisionDeps = {
      fetchResources: async () => resources,
      createBucket: async (name) => {
        calls.created.push(name);
        return { id: `new-${calls.created.length}`, name };
      },
      mintToken: async (id) => {
        calls.minted.push(id);
        return "minted";
      },
      linkExternalSystem: async (id) => {
        calls.linked.push(id);
      },
    };
    return { calls, deps };
  };
  const input = (memo: ProvisionMemo = { bucket: null }) => ({ bucketName: "Mine", fallbackName: FALLBACK, memo });

  it("reuses the backend default the cache did not know about: no second bucket", async () => {
    const { calls, deps } = harness({
      buckets: [bucket({ id: "d", name: FALLBACK })],
      tokens: [token({ scopes: ["message-bucket-creation:d"] })],
    });
    const res = await runProvision(deps, input());
    assert.deepEqual(calls.created, []);
    assert.deepEqual(calls.minted, []);
    assert.equal(res.bucket.id, "d");
    assert.equal(res.token, "secret-1");
    assert.equal(res.createdBucket, false);
  });

  it("applies the chosen external system to a reused bucket", async () => {
    const { calls, deps } = harness({ buckets: [bucket({ id: "d" })], tokens: [token()] });
    await runProvision(deps, input());
    assert.deepEqual(calls.linked, ["d"]);
  });

  it("creates the bucket and its token when the server really has nothing", async () => {
    const { calls, deps } = harness({ buckets: [], tokens: [] });
    const res = await runProvision(deps, input());
    assert.deepEqual(calls.created, ["Mine"]);
    assert.deepEqual(calls.minted, ["new-1"]);
    assert.deepEqual(calls.linked, []);
    assert.equal(res.createdBucket, true);
  });

  it("a retry after a failed token mint never creates a second bucket", async () => {
    const memo: ProvisionMemo = { bucket: null };
    const { calls, deps } = harness({ buckets: [], tokens: [] });
    let fail = true;
    const flaky: ProvisionDeps = {
      ...deps,
      mintToken: async (id) => {
        if (fail) throw new Error("boom");
        return deps.mintToken(id);
      },
    };
    await assert.rejects(runProvision(flaky, input(memo)));
    fail = false;
    await runProvision(flaky, input(memo));
    assert.deepEqual(calls.created, ["Mine"]);
  });

  it("a failed network re-check creates nothing", async () => {
    const { calls, deps } = harness({ buckets: [], tokens: [] });
    await assert.rejects(
      runProvision({ ...deps, fetchResources: async () => Promise.reject(new Error("offline")) }, input())
    );
    assert.deepEqual(calls.created, []);
  });
});
