import { useGetUserAccessTokensQuery } from "@/generated/gql-operations-generated";
import { useNotificationsState } from "@/hooks/notifications/useNotificationQueries";
import { settingsService } from "@/services/settings-service";
import {
  planProvisioning,
  type PlanBucket,
  type PlanToken,
  type ProvisioningPlan,
} from "@/utils/onboarding/onboardingFlow";
import type { SetupResources } from "@/utils/onboarding/onboardingStatus";
import { useMemo } from "react";

/**
 * What the account already owns that is needed to send a first notification:
 * a writable bucket, a stored access token for it, and a magic code if one
 * exists. Shared by onboarding, the home empty state and the Resume button.
 */
export function useSendCredentials(bucketName = "") {
  const { data: appState, isSuccess: bucketsLoaded } = useNotificationsState();
  const {
    data: tokenData,
    error: tokenError,
    loading: tokensLoading,
  } = useGetUserAccessTokensQuery({ fetchPolicy: "cache-and-network" });

  const buckets: PlanBucket[] = useMemo(
    () =>
      (appState?.buckets ?? []).map((b) => ({
        id: b.id,
        name: b.name,
        isOrphan: b.isOrphan,
        isProtected: b.isProtected,
        userPermissions: b.userPermissions ?? null,
        magicCode: b.magicCode ?? b.userBucket?.magicCode ?? null,
      })),
    [appState?.buckets]
  );

  const tokens: PlanToken[] = useMemo(
    () =>
      (tokenData?.getUserAccessTokens ?? []).map((t) => ({
        id: t.id,
        name: t.name,
        token: t.token,
        isExpired: t.isExpired,
        scopes: t.scopes,
      })),
    [tokenData?.getUserAccessTokens]
  );

  // A failed token query is not "no tokens": it never settles `loaded`.
  const tokensAnswered = tokenData !== undefined;
  const loaded = bucketsLoaded && tokensAnswered;
  // Provisioning may proceed on a token error: creating one is harmless.
  const settled = bucketsLoaded && (tokensAnswered || (!!tokenError && !tokensLoading));

  const plan: ProvisioningPlan = useMemo(
    () => planProvisioning({ buckets, tokens, bucketName }),
    [buckets, tokens, bucketName]
  );

  const bucket = plan.bucket.kind === "reuse" ? plan.bucket.bucket : null;
  const token = plan.token.kind === "reuse" ? plan.token.token.token : null;

  const resources: SetupResources = useMemo(
    () => ({
      loaded,
      hasBucket: bucket !== null,
      hasToken: token !== null,
    }),
    [loaded, bucket, token]
  );

  return {
    loaded,
    settled,
    plan,
    bucket,
    token,
    magicCode: bucket?.magicCode ?? null,
    resources,
    apiUrl: settingsService.getApiUrl(),
  };
}
