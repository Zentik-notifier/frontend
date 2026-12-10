import type { ApolloClient } from '@apollo/client';
import {
  GetNotificationsDocument,
  GetNotificationsPageDocument,
  UpdateReceivedNotificationsDocument,
  type GetNotificationsPageQuery,
  type GetNotificationsQuery,
  type NotificationFragment,
} from '@/generated/gql-operations-generated';
import {
  getAllCachedNotificationIds,
  getNewestCachedNotificationId,
  hasCachedNotifications,
  upsertNotificationsBatch,
  getCachedNotificationSyncState,
} from '../notifications-repository';
import { settingsService } from '../settings-service';
import {
  createSingleFlight,
  isUnknownFieldError,
  SYNC_MAX_PAGES,
  SYNC_PAGE_SIZE,
  type SyncCursor,
  type SyncPage,
} from './notifications-sync-core';
import {
  pagedSupported,
  runNotificationsSync,
  type NotificationSyncStats,
  type SyncDeps,
} from './notifications-sync-engine';
import { syncCursorStore } from './sync-cursor-store';

export type { NotificationSyncStats };

type Page = NonNullable<GetNotificationsPageQuery['notificationsPage']>;

const toSyncDeps = (client: ApolloClient<any>): SyncDeps<NotificationFragment> => ({
  serverUrl: () => settingsService.getApiUrl(),
  hasDeviceToken: () => !!settingsService.getAuthData().deviceToken,
  retentionDays: () => settingsService.getMaxCachedNotificationsDay(),
  now: Date.now,
  fetchPage: async ({ after, createdAfter, limit }): Promise<SyncPage<NotificationFragment>> => {
    // no-cache: a page must never be written into the normalized Apollo cache (51 MB incident).
    const res = await client.query<GetNotificationsPageQuery>({
      query: GetNotificationsPageDocument,
      variables: {
        input: {
          limit,
          ...(after ? { after: { createdAt: after.createdAt, id: after.id } } : { createdAfter }),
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
  fetchLegacy: async () => {
    const res = await client.query<GetNotificationsQuery>({
      query: GetNotificationsDocument,
      fetchPolicy: 'no-cache',
    });
    return (res.data?.notifications ?? []) as NotificationFragment[];
  },
  cursors: syncCursorStore,
  repo: {
    upsert: (items) => upsertNotificationsBatch(items, { throwOnError: true }),
    existingIds: getAllCachedNotificationIds, // ids only, no fragment parsing
    storedState: getCachedNotificationSyncState,
    newestId: getNewestCachedNotificationId,
    hasAny: hasCachedNotifications,
  },
  ack: {
    lastAckedId: () => settingsService.getSettings().notificationsLastSeenId,
    send: async (id) => {
      await client.mutate({ mutation: UpdateReceivedNotificationsDocument, variables: { id } });
    },
    remember: (id) => settingsService.setNotificationsLastSeenId(id),
  },
});

/**
 * Pulls the notifications the device has not stored yet and acknowledges the newest one.
 * Cursor-paged against `notificationsPage`; falls back to the unbounded `notifications`
 * query (without Apollo caching) for servers that predate it.
 */
export function syncNotificationsFromNetwork(
  client: ApolloClient<any>,
  userId: string
): Promise<NotificationSyncStats> {
  return runNotificationsSync(toSyncDeps(client), userId);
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
    // A web device has no token until push is granted; the device-scoped query would fail.
    if (!settingsService.getAuthData().deviceToken) return [];
    const createdAfter = new Date(Date.now() - windowMs).toISOString();
    const serverUrl = settingsService.getApiUrl();
    if (pagedSupported.get(serverUrl)) {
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
        pagedSupported.set(serverUrl, false);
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
