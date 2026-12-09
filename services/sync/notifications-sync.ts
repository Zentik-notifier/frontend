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
  createSingleFlight,
  SYNC_MAX_PAGES,
  SYNC_PAGE_SIZE,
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

const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const recentFlight = createSingleFlight<NotificationFragment[]>(0);

/**
 * Background tasks (NO_PUSH check, local notifications) need the recent notifications to act
 * on, not a stored copy. They read a bounded window and never touch the sync cursor: they do
 * not persist what they read, so advancing the cursor here would make the foreground sync
 * skip rows it never stored. Result is ascending by (createdAt,id). One run at a time per
 * JS context; falls back to the legacy query, filtered to the same window, on old servers.
 */
export function fetchRecentNotifications(
  client: ApolloClient<any>,
  windowMs: number = RECENT_WINDOW_MS
): Promise<NotificationFragment[]> {
  return recentFlight.run(async () => {
    const createdAfter = new Date(Date.now() - windowMs).toISOString();
    if (pagedSyncSupported) {
      try {
        const out: NotificationFragment[] = [];
        let after: SyncCursor | null = null;
        for (let page = 0; page < SYNC_MAX_PAGES; page++) {
          const res: { data?: GetNotificationsPageQuery } = await client.query<GetNotificationsPageQuery>({
            query: GetNotificationsPageDocument,
            variables: {
              input: {
                limit: SYNC_PAGE_SIZE,
                ...(after ? { after: { createdAt: after.createdAt, id: after.id } } : { createdAfter }),
              },
            },
            fetchPolicy: 'no-cache',
          });
          const p = res.data?.notificationsPage;
          if (!p) throw new Error('notificationsPage returned no data');
          out.push(...(p.items as NotificationFragment[]));
          if (!p.hasMore || !p.nextCursor) break;
          after = { createdAt: p.nextCursor.createdAt, id: p.nextCursor.id };
        }
        return out;
      } catch (error) {
        if (!isUnknownFieldError(error)) throw error;
        pagedSyncSupported = false;
      }
    }
    const res = await client.query<GetNotificationsQuery>({
      query: GetNotificationsDocument,
      fetchPolicy: 'no-cache',
    });
    const cutoff = Date.parse(createdAfter);
    return ((res.data?.notifications ?? []) as NotificationFragment[])
      .filter((n) => Date.parse(n.createdAt) >= cutoff)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : 1));
  });
}
