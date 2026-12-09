import { useApolloClient } from "@apollo/client";
import {
  GetNotificationsPageDocument,
  GetNotificationsPageQuery,
  UserHasNotificationsDocument,
  UserHasNotificationsQuery,
} from "@/generated/gql-operations-generated";
import { settingsService } from "@/services/settings-service";
import { checkServerEmpty } from "@/services/sync/server-empty-core";
import { useEffect, useState } from "react";

export type ServerEmptyState = "idle" | "pending" | "empty" | "has" | "failed";

/**
 * Whether the SERVER says the account has no notifications at all. A cold or
 * filtered local list proves nothing, so this asks the network (network-only)
 * once `enabled` and stays "pending" until it answers. A failure is "failed",
 * never "empty".
 *
 * The question is user-scoped, so it works for a device that has no device token
 * yet (web before push is granted) and does not depend on the device registration
 * having been saved. Transient errors are retried a bounded number of times, and the
 * check runs again when the device token appears.
 */
export function useServerConfirmedEmpty(enabled: boolean, deviceToken?: string | null): ServerEmptyState {
  const client = useApolloClient();
  const [state, setState] = useState<ServerEmptyState>("idle");

  useEffect(() => {
    if (!enabled) {
      setState("idle");
      return;
    }
    let cancelled = false;
    setState("pending");
    void checkServerEmpty({
      hasDeviceToken: () => !!settingsService.getAuthData().deviceToken,
      userHasNotifications: async () => {
        const res = await client.query<UserHasNotificationsQuery>({
          query: UserHasNotificationsDocument,
          fetchPolicy: "network-only",
        });
        if (!res.data) throw new Error("userHasNotifications returned no data");
        return res.data.userHasNotifications;
      },
      deviceHasNotifications: async () => {
        // Older server: one row of the device page, never the whole list.
        const res = await client.query<GetNotificationsPageQuery>({
          query: GetNotificationsPageDocument,
          variables: { input: { limit: 1 } },
          fetchPolicy: "no-cache",
        });
        if (!res.data?.notificationsPage) throw new Error("notificationsPage returned no data");
        return res.data.notificationsPage.items.length > 0;
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      isCancelled: () => cancelled,
    }).then((result) => {
      if (!cancelled) setState(result);
    });
    return () => {
      cancelled = true;
    };
  }, [client, enabled, deviceToken]);

  return state;
}
