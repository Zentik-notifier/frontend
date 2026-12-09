import { useApolloClient } from "@apollo/client";
import {
  GetBucketsDocument,
  GetBucketsQuery,
  GetUserAccessTokensDocument,
  GetUserAccessTokensQuery,
} from "@/generated/gql-operations-generated";
import { useI18n } from "@/hooks/useI18n";
import { settingsService } from "@/services/settings-service";
import {
  initialNetworkResources,
  networkReducer,
  planProvisioning,
  type PlanBucket,
  type PlanToken,
  type ProvisioningPlan,
} from "@/utils/onboarding/onboardingFlow";
import type { SetupResources } from "@/utils/onboarding/onboardingStatus";
import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";

export interface AccountResources {
  buckets: PlanBucket[];
  tokens: PlanToken[];
}

function toPlanBuckets(data: GetBucketsQuery): PlanBucket[] {
  return data.buckets.map((b) => ({
    id: b.id,
    name: b.name,
    isProtected: b.isProtected,
    userPermissions: b.userPermissions ?? null,
    magicCode: b.userBucket?.magicCode ?? null,
  }));
}

function toPlanTokens(data: GetUserAccessTokensQuery): PlanToken[] {
  return data.getUserAccessTokens.map((t) => ({
    id: t.id,
    name: t.name,
    token: t.token,
    isExpired: t.isExpired,
    scopes: t.scopes,
  }));
}

/**
 * What the account owns that is needed to send a first notification: a
 * writable bucket, a stored access token for it, and a magic code if one
 * exists. Shared by onboarding, the home empty state and the Resume button.
 *
 * Everything here is answered by the NETWORK (network-only queries run by
 * this hook's own state machine): a cold cache is "not answered yet", never
 * "the account has nothing".
 */
export function useSendCredentials(bucketName = "") {
  const client = useApolloClient();
  const { t } = useI18n();
  const fallbackName = t("onboardingV2.step4.defaultBucketName");
  const [net, dispatch] = useReducer(networkReducer, initialNetworkResources);
  const requestId = useRef(0);

  /** Reads buckets and tokens from the server. Resolves with the fresh answer, rejects on failure. */
  const refresh = useCallback(
    async (options?: { silent?: boolean }): Promise<AccountResources> => {
      const id = ++requestId.current;
      if (!options?.silent) dispatch({ type: "FETCH_START" });
      try {
        const [buckets, tokens] = await Promise.all([
          client.query<GetBucketsQuery>({ query: GetBucketsDocument, fetchPolicy: "network-only" }),
          client.query<GetUserAccessTokensQuery>({
            query: GetUserAccessTokensDocument,
            fetchPolicy: "network-only",
          }),
        ]);
        if (!buckets.data || !tokens.data) throw new Error("Account query returned no data");
        const resources = {
          buckets: toPlanBuckets(buckets.data),
          tokens: toPlanTokens(tokens.data),
        };
        if (id === requestId.current) dispatch({ type: "FETCH_OK", ...resources });
        return resources;
      } catch (error) {
        console.warn("[useSendCredentials] Account resources fetch failed:", error);
        if (id === requestId.current) dispatch({ type: "FETCH_FAIL" });
        throw error;
      }
    },
    [client]
  );

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  const answered = net.status === "answered";

  const plan: ProvisioningPlan = useMemo(
    () =>
      planProvisioning({
        buckets: net.status === "answered" ? net.buckets : [],
        tokens: net.status === "answered" ? net.tokens : [],
        bucketName,
        fallbackName,
      }),
    [net, bucketName, fallbackName]
  );

  const bucket = answered && plan.bucket.kind === "reuse" ? plan.bucket.bucket : null;
  const token = answered && plan.token.kind === "reuse" ? plan.token.token.token : null;

  const resources: SetupResources = useMemo(
    () => ({ loaded: answered, hasBucket: bucket !== null, hasToken: token !== null }),
    [answered, bucket, token]
  );

  return {
    /** The server answered; `plan`, `bucket` and `token` are only meaningful then. */
    loaded: answered,
    failed: net.status === "failed",
    net,
    refresh,
    plan,
    bucket,
    token,
    magicCode: bucket?.magicCode ?? null,
    resources,
    apiUrl: settingsService.getApiUrl(),
  };
}
