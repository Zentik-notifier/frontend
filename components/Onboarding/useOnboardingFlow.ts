import {
  GetNotificationsDocument,
  NotificationDeliveryType,
  useCreateAccessTokenForBucketMutation,
  useCreateMessageMutation,
} from "@/generated/gql-operations-generated";
import { useCreateBucket } from "@/hooks/notifications/useBucketMutations";
import { useAppLog } from "@/hooks/useAppLog";
import { useI18n } from "@/hooks/useI18n";
import { useSendCredentials } from "@/hooks/useSendCredentials";
import {
  cleanBucketName,
  flowReducer,
  initialFlowState,
} from "@/utils/onboarding/onboardingFlow";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useOnboarding } from "./OnboardingContext";

const DEFAULT_BUCKET_COLOR = "#2196F3";
const TOKEN_NAME = "Onboarding";

export interface FlowCredentials {
  bucketId: string;
  bucketName: string;
  /** Null until the access token exists (or when its creation failed). */
  token: string | null;
}

/**
 * Drives the onboarding screens: reuse what the account already has, create
 * what is missing (bucket first, then its access token), send the test.
 */
export function useOnboardingFlow() {
  const { t } = useI18n();
  const { logAppEvent } = useAppLog();
  const { step1CreatedExternalSystemId } = useOnboarding();
  const [state, dispatch] = useReducer(flowReducer, initialFlowState);
  const creds = useSendCredentials(state.bucketName);
  const { createBucket } = useCreateBucket();
  const [createAccessTokenForBucket] = useCreateAccessTokenForBucketMutation();
  const [createMessage] = useCreateMessageMutation({
    refetchQueries: [GetNotificationsDocument],
  });

  const [created, setCreated] = useState<FlowCredentials | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const [createdBucket, setCreatedBucket] = useState(false);
  // Survives a failed attempt so a retry never creates a second bucket.
  const createdBucketRef = useRef<{ id: string; name: string } | null>(null);
  const silentTokenStarted = useRef(false);

  const reused: FlowCredentials | null = creds.bucket
    ? { bucketId: creds.bucket.id, bucketName: creds.bucket.name, token: creds.token }
    : null;
  const credentials = created ?? reused;

  const mintToken = useCallback(
    async (bucketId: string): Promise<string | null> => {
      try {
        const res = await createAccessTokenForBucket({
          variables: { bucketId, name: TOKEN_NAME },
        });
        setTokenFailed(false);
        return res.data?.createAccessTokenForBucket.token ?? null;
      } catch (error) {
        console.error("[Onboarding] Access token creation failed:", error);
        logAppEvent({
          event: "onboarding_token_error",
          level: "error",
          message: "Access token creation failed during onboarding",
          context: "useOnboardingFlow.mintToken",
          error,
        }).catch(() => {});
        setTokenFailed(true);
        return null;
      }
    },
    [createAccessTokenForBucket, logAppEvent]
  );

  const sendTest = useCallback(
    async (bucketId: string): Promise<boolean> => {
      dispatch({ type: "TEST_START" });
      try {
        const res = await createMessage({
          variables: {
            input: {
              title: t("onboardingV3.done.testTitle"),
              body: t("onboardingV3.done.testBody"),
              bucketId,
              deliveryType: NotificationDeliveryType.Normal,
            },
          },
        });
        const ok = !!res.data?.createMessage;
        dispatch({ type: "TEST_RESULT", ok });
        return ok;
      } catch (error) {
        console.error("[Onboarding] Test notification failed:", error);
        logAppEvent({
          event: "onboarding_test_error",
          level: "error",
          message: "Test notification failed during onboarding",
          context: "useOnboardingFlow.sendTest",
          error,
        }).catch(() => {});
        dispatch({ type: "TEST_RESULT", ok: false });
        return false;
      }
    },
    [createMessage, t, logAppEvent]
  );

  /** Naming screen submit: create what is missing, then send the test. */
  const provision = useCallback(async () => {
    dispatch({ type: "PROVISION_START" });
    try {
      let bucket = createdBucketRef.current;
      if (!bucket && creds.plan.bucket.kind === "create") {
        const made = await createBucket({
          name: cleanBucketName(state.bucketName),
          color: DEFAULT_BUCKET_COLOR,
          generateMagicCode: false,
          isProtected: false,
          isPublic: false,
          ...(step1CreatedExternalSystemId && {
            externalNotifySystemId: step1CreatedExternalSystemId,
          }),
        });
        if (!made?.id) throw new Error("Bucket creation returned no id");
        bucket = { id: made.id, name: made.name ?? cleanBucketName(state.bucketName) };
        createdBucketRef.current = bucket;
        setCreatedBucket(true);
      } else if (!bucket && creds.plan.bucket.kind === "reuse") {
        bucket = { id: creds.plan.bucket.bucket.id, name: creds.plan.bucket.bucket.name };
      }
      if (!bucket) throw new Error("No bucket to provision");

      const token =
        creds.plan.token.kind === "reuse" && creds.plan.bucket.kind === "reuse"
          ? creds.plan.token.token.token
          : await mintToken(bucket.id);

      setCreated({ bucketId: bucket.id, bucketName: bucket.name, token });
      dispatch({ type: "PROVISION_SUCCESS" });
      logAppEvent({
        event: "onboarding_provisioned",
        level: "info",
        message: "Onboarding bucket and access token ready",
        context: "useOnboardingFlow.provision",
        data: { createdBucket: creds.plan.bucket.kind === "create", hasToken: !!token },
      }).catch(() => {});
      await sendTest(bucket.id);
    } catch (error) {
      console.error("[Onboarding] Provisioning failed:", error);
      logAppEvent({
        event: "onboarding_provision_error",
        level: "error",
        message: "Onboarding provisioning failed",
        context: "useOnboardingFlow.provision",
        error,
      }).catch(() => {});
      dispatch({ type: "PROVISION_FAILURE" });
    }
  }, [creds.plan, createBucket, state.bucketName, step1CreatedExternalSystemId, mintToken, sendTest, logAppEvent]);

  // First answer from the account queries routes the flow.
  useEffect(() => {
    if (state.phase === "loading" && creds.settled) {
      dispatch({ type: "RESOURCES_RESOLVED", needsInput: creds.plan.needsInput });
    }
  }, [state.phase, creds.settled, creds.plan.needsInput]);

  // A bucket without a token needs no typing: mint the token once, silently.
  useEffect(() => {
    if (
      state.phase === "done" &&
      !created &&
      creds.bucket &&
      !creds.token &&
      !silentTokenStarted.current
    ) {
      silentTokenStarted.current = true;
      const bucket = creds.bucket;
      mintToken(bucket.id).then((token) =>
        setCreated({ bucketId: bucket.id, bucketName: bucket.name, token })
      );
    }
  }, [state.phase, created, creds.bucket, creds.token, mintToken]);

  return {
    state,
    dispatch,
    credentials,
    /** True when the account already had its bucket before this run. */
    reusedExisting: !createdBucket,
    tokenFailed,
    provision,
    sendTest,
  };
}
