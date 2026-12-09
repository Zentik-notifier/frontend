import type { ApolloClient } from '@apollo/client';
import {
  GetNotificationsDocument,
  GetNotificationsPageDocument,
  UpdateReceivedNotificationsDocument,
  type GetNotificationsPageQuery,
  type GetNotificationsQuery,
  type NotificationFragment,
} from '@/generated/gql-operations-generated';
import AsyncStorage from '@/utils/async-storage-wrapper';
import {
  getAllCachedNotificationIds,
  getNewestCachedNotificationId,
  upsertNotificationsBatch,
} from '../notifications-repository';
import { settingsService } from '../settings-service';
import {
  computeCreatedAfter,
  isUnknownFieldError,
  pickAckTarget,
  pickNewest,
  runPagedSync,
  type SyncCursor,
  type SyncPage,
} from './notifications-sync-core';
import { Platform } from 'react-native';

export interface NotificationSyncStats {
  itemCount: number;
  pages: number;
  payloadBytes: number;
  usedFallback: boolean;
}

// Remembered for the session: an older self-hosted server answers GRAPHQL_VALIDATION_FAILED.
let pagedSyncSupported = true;

const cursorKey = (userId: string) => `notifications-sync-cursor:${userId}`;

async function loadCursor(userId: string): Promise<SyncCursor | null> {
  try {
    const raw = await AsyncStorage.getItem(cursorKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncCursor>;
    if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string') return null;
    // The cursor says "everything up to here is stored locally". If the local DB is empty
    // (wiped, recovered, import) that is no longer true: restart from the retention window.
    if (Platform.OS !== 'web' && (await getNewestCachedNotificationId()) === null) return null;
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    return null;
  }
}

async function saveCursor(userId: string, cursor: SyncCursor): Promise<void> {
  await AsyncStorage.setItem(cursorKey(userId), JSON.stringify(cursor));
}

type Page = NonNullable<GetNotificationsPageQuery['notificationsPage']>;

async function syncWithPages(client: ApolloClient<any>, userId: string) {
  return await runPagedSync<NotificationFragment>({
    cursor: await loadCursor(userId),
    createdAfter: computeCreatedAfter(
      Date.now(),
      settingsService.getMaxCachedNotificationsDay()
    ),
    fetchPage: async ({ after, createdAfter, limit }): Promise<SyncPage<NotificationFragment>> => {
      // no-cache: a page must never be written into the normalized Apollo cache (51 MB incident).
      const res = await client.query<GetNotificationsPageQuery>({
        query: GetNotificationsPageDocument,
        variables: {
          input: {
            limit,
            ...(after
              ? { after: { createdAt: after.createdAt, id: after.id } }
              : { createdAfter }),
          },
        },
        fetchPolicy: 'no-cache',
      });
      const page = res.data?.notificationsPage as Page | undefined;
      if (!page) throw new Error('notificationsPage returned no data');
      return {
        items: page.items as NotificationFragment[],
        nextCursor: page.nextCursor
          ? { createdAt: page.nextCursor.createdAt, id: page.nextCursor.id }
          : null,
        hasMore: page.hasMore,
      };
    },
    // One page = one transaction. A failure throws so the cursor does not advance past it.
    persistPage: (items) => upsertNotificationsBatch(items, { throwOnError: true }),
    saveCursor: (cursor) => saveCursor(userId, cursor),
  });
}

async function syncLegacy(client: ApolloClient<any>) {
  const res = await client.query<GetNotificationsQuery>({
    query: GetNotificationsDocument,
    fetchPolicy: 'no-cache',
  });
  const items = (res.data?.notifications ?? []) as NotificationFragment[];
  if (items.length === 0) {
    return { itemCount: 0, pages: 1, payloadBytes: 0, newest: null };
  }
  const existingIds = await getAllCachedNotificationIds(); // ids only, no fragment parsing
  const fresh = items.filter((n) => !existingIds.has(n.id));
  if (fresh.length > 0) await upsertNotificationsBatch(fresh);
  return {
    itemCount: items.length,
    pages: 1,
    payloadBytes: JSON.stringify(items).length,
    newest: pickNewest(items),
  };
}

async function acknowledgeNewest(client: ApolloClient<any>, newestId: string | null) {
  const lastAcked = settingsService.getSettings().notificationsLastSeenId;
  const target = pickAckTarget(newestId, lastAcked);
  if (!target) return;
  try {
    await client.mutate({
      mutation: UpdateReceivedNotificationsDocument,
      variables: { id: target },
    });
    await settingsService.setNotificationsLastSeenId(target);
  } catch (error) {
    console.warn('[NotificationsSync] Failed to update received notifications on backend:', error);
  }
}

/**
 * Pulls the notifications the device has not stored yet and acknowledges the newest one.
 * Cursor-paged against `notificationsPage`; falls back to the unbounded `notifications`
 * query (without Apollo caching) for servers that predate it.
 */
export async function syncNotificationsFromNetwork(
  client: ApolloClient<any>,
  userId: string
): Promise<NotificationSyncStats> {
  let stats: NotificationSyncStats;
  let newestId: string | null = null;

  if (pagedSyncSupported) {
    try {
      const r = await syncWithPages(client, userId);
      newestId = r.newest?.id ?? (await getNewestCachedNotificationId());
      stats = { itemCount: r.itemCount, pages: r.pages, payloadBytes: r.payloadBytes, usedFallback: false };
      await acknowledgeNewest(client, newestId);
      return stats;
    } catch (error) {
      if (!isUnknownFieldError(error)) throw error;
      pagedSyncSupported = false;
      console.warn('[NotificationsSync] notificationsPage unsupported by server, using legacy query');
    }
  }

  const r = await syncLegacy(client);
  await acknowledgeNewest(client, r.newest?.id ?? null);
  return { itemCount: r.itemCount, pages: r.pages, payloadBytes: r.payloadBytes, usedFallback: true };
}
