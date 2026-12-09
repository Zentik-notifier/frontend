import { useApolloClient } from "@apollo/client";
import { GetNotificationsDocument, GetNotificationsQuery } from "@/generated/gql-operations-generated";
import { useEffect, useState } from "react";

export type ServerEmptyState = "idle" | "pending" | "empty" | "has" | "failed";

/**
 * Whether the SERVER says the account has no notifications at all. A cold or
 * filtered local list proves nothing, so this asks the network (network-only)
 * once `enabled` and stays "pending" until it answers. A failure is "failed",
 * never "empty".
 */
export function useServerConfirmedEmpty(enabled: boolean): ServerEmptyState {
  const client = useApolloClient();
  const [state, setState] = useState<ServerEmptyState>("idle");

  useEffect(() => {
    if (!enabled) {
      setState("idle");
      return;
    }
    let cancelled = false;
    setState("pending");
    client
      .query<GetNotificationsQuery>({ query: GetNotificationsDocument, fetchPolicy: "network-only" })
      .then((res) => {
        if (cancelled) return;
        setState(res.data ? (res.data.notifications.length === 0 ? "empty" : "has") : "failed");
      })
      .catch((error) => {
        console.warn("[useServerConfirmedEmpty] Server emptiness check failed:", error);
        if (!cancelled) setState("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [client, enabled]);

  return state;
}
