import {
  GetNotificationsDocument,
  NotificationDeliveryType,
  useCreateAccessTokenForBucketMutation,
  useCreateMessageMutation,
} from "@/generated/gql-operations-generated";
import { useCreateBucket, useUpdateBucket } from "@/hooks/notifications/useBucketMutations";
import { useAppLog } from "@/hooks/useAppLog";
import { useI18n } from "@/hooks/useI18n";
import { useSendCredentials } from "@/hooks/useSendCredentials";
import {
  createInitialFlowState,
  flowReducer,
  selectRoutingEvent,
} from "@/utils/onboarding/onboardingFlow";
import { runProvision, type ProvisionMemo } from "@/utils/onboarding/provision";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useOnboarding } from "./OnboardingContext";

const DEFAULT_BUCKET_COLOR = "#2196F3";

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
  const defaultBucketName = t("onboardingV2.step4.defaultBucketName");
  const tokenName = t("onboardingV2.step4.defaultTokenName");
  const [state, dispatch] = useReducer(flowReducer, defaultBucketName, createInitialFlowState);
  const creds = useSendCredentials(state.bucketName);
  const { createBucket } = useCreateBucket();
  const { updateBucket } = useUpdateBucket();
  const [createAccessTokenForBucket] = useCreateAccessTokenForBucketMutation();
  const [createMessage] = useCreateMessageMutation({
    refetchQueries: [GetNotificationsDocument],
  });

  const [created, setCreated] = useState<FlowCredentials | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const [createdBucket, setCreatedBucket] = useState(false);
  const memoRef = useRef<ProvisionMemo>({ bucket: null });
  const silentTokenStarted = useRef(false);

  const reused: FlowCredentials | null = creds.bucket
    ? { bucketId: creds.bucket.id, bucketName: creds.bucket.name, token: creds.token }
    : null;
  const credentials = created ?? reused;

  const mintToken = useCallback(
    async (bucketId: string): Promise<string | null> => {
      try {
        const res = await createAccessTokenForBucket({
          variables: { bucketId, name: tokenName },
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
    [createAccessTokenForBucket, logAppEvent, tokenName]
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

  /** Naming screen submit: re-read the account, create only what is still missing, send the test. */
  const provision = useCallback(async () => {
    dispatch({ type: "PROVISION_START" });
    try {
      const result = await runProvision(
        {
          fetchResources: () => creds.refresh({ silent: true }),
          createBucket: async (name) => {
            const made = await createBucket({
              name,
              color: DEFAULT_BUCKET_COLOR,
              generateMagicCode: false,
              isProtected: false,
              isPublic: false,
              ...(step1CreatedExternalSystemId && {
                externalNotifySystemId: step1CreatedExternalSystemId,
              }),
            });
            if (!made?.id) throw new Error("Bucket creation returned no id");
            return { id: made.id, name: made.name ?? name };
          },
          mintToken,
          linkExternalSystem: async (bucketId) => {
            if (!step1CreatedExternalSystemId) return;
            await updateBucket({
              bucketId,
              data: { externalNotifySystemId: step1CreatedExternalSystemId },
            });
          },
        },
        { bucketName: state.bucketName, fallbackName: defaultBucketName, memo: memoRef.current }
      );
      if (result.createdBucket) setCreatedBucket(true);
      setCreated({ bucketId: result.bucket.id, bucketName: result.bucket.name, token: result.token });
      dispatch({ type: "PROVISION_SUCCESS" });
      logAppEvent({
        event: "onboarding_provisioned",
        level: "info",
        message: "Onboarding bucket and access token ready",
        context: "useOnboardingFlow.provision",
        data: { createdBucket: result.createdBucket, hasToken: !!result.token },
      }).catch(() => {});
      await sendTest(result.bucket.id);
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
  }, [
    creds,
    createBucket,
    updateBucket,
    state.bucketName,
    defaultBucketName,
    step1CreatedExternalSystemId,
    mintToken,
    sendTest,
    logAppEvent,
  ]);

  // Only a server answer (or failure) routes the flow; a cold cache never does.
  useEffect(() => {
    const event = selectRoutingEvent(creds.net, defaultBucketName);
    if (event) dispatch(event);
  }, [creds.net, defaultBucketName]);

  /** The server may have changed: forget what was created and ask the new one. */
  const reloadAccount = useCallback(() => {
    memoRef.current = { bucket: null };
    silentTokenStarted.current = false;
    setCreated(null);
    setCreatedBucket(false);
    setTokenFailed(false);
    dispatch({ type: "RESOURCES_RELOAD" });
    creds.refresh().catch(() => {});
  }, [creds]);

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
    retryAccount: reloadAccount,
    provision,
    sendTest,
  };
}
