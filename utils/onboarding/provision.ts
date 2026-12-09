import {
  isReusableToken,
  planProvisioning,
  type PlanBucket,
  type PlanToken,
} from "./onboardingFlow";

export interface ProvisionDeps {
  /** Always a network read: the server decides what already exists. */
  fetchResources: () => Promise<{ buckets: PlanBucket[]; tokens: PlanToken[] }>;
  /** Creates the bucket, linked to the chosen external system if any. */
  createBucket: (name: string) => Promise<{ id: string; name: string }>;
  /** Null when the token could not be created (reported by the caller). */
  mintToken: (bucketId: string) => Promise<string | null>;
  /** Applies the external system picked in Advanced to a bucket that already existed. */
  linkExternalSystem: (bucketId: string) => Promise<void>;
}

/** Survives a failed attempt so a retry never creates a second bucket. */
export interface ProvisionMemo {
  bucket: { id: string; name: string } | null;
}

export interface ProvisionResult {
  bucket: { id: string; name: string };
  token: string | null;
  createdBucket: boolean;
}

/**
 * Create is idempotent: the resources are re-read from the network right
 * before anything is created, so a bucket the backend (or an earlier attempt)
 * already made is reused instead of duplicated.
 */
export async function runProvision(
  deps: ProvisionDeps,
  input: { bucketName: string; fallbackName: string; memo: ProvisionMemo }
): Promise<ProvisionResult> {
  const fresh = await deps.fetchResources();
  const plan = planProvisioning({ ...fresh, bucketName: input.bucketName, fallbackName: input.fallbackName });

  let bucket = input.memo.bucket;
  let createdBucket = false;
  if (!bucket) {
    if (plan.bucket.kind === "reuse") {
      bucket = { id: plan.bucket.bucket.id, name: plan.bucket.bucket.name };
      await deps.linkExternalSystem(bucket.id);
    } else {
      bucket = await deps.createBucket(plan.bucket.name);
      input.memo.bucket = bucket;
      createdBucket = true;
    }
  }

  const bucketId = bucket.id;
  const existing = fresh.tokens.find((t) => isReusableToken(t, bucketId));
  const token = existing?.token ?? (await deps.mintToken(bucketId));
  return { bucket, token, createdBucket };
}
