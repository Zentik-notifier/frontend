import {
  computeCreatedAfter,
  isStoredCurrent,
  isUnknownFieldError,
  pickAckTarget,
  pickNewest,
  runPagedSync,
  type FetchPageArgs,
  type SyncCursor,
  type SyncItem,
  type StoredSyncState,
  type SyncPage,
} from './notifications-sync-core';
import { createPerServerFlag } from './sync-cursor-core';

export interface NotificationSyncStats {
  itemCount: number;
  pages: number;
  payloadBytes: number;
  usedFallback: boolean;
  /** True when the device cannot sync yet (no device token, or registration not saved). */
  skipped?: boolean;
}

/** Everything the sync touches, injected so the orchestration is testable without RN. */
export interface SyncDeps<T extends SyncItem> {
  serverUrl: () => string;
  /** A web device has none until push is granted; the device-scoped queries need it. */
  hasDeviceToken: () => boolean;
  retentionDays: () => number | undefined;
  now: () => number;
  fetchPage: (args: FetchPageArgs) => Promise<SyncPage<T>>;
  fetchLegacy: () => Promise<T[]>;
  cursors: {
    load(serverUrl: string, userId: string): Promise<SyncCursor | null>;
    save(serverUrl: string, userId: string, cursor: SyncCursor): Promise<void>;
  };
  repo: {
    /** Must throw on failure: a page that was not stored must not advance the cursor. */
    upsert(items: T[]): Promise<void>;
    existingIds(): Promise<Set<string>>;
    /** Read state and updatedAt of every stored row, keyed by id; no fragment is returned. */
    storedState(): Promise<Map<string, StoredSyncState>>;
    newestId(): Promise<string | null>;
    /** false when the local store holds nothing (wiped, recovered, imported, never filled). */
    hasAny(): Promise<boolean>;
  };
  ack: {
    lastAckedId(): string | null | undefined;
    send(id: string): Promise<void>;
    remember(id: string): Promise<void>;
  };
}

/** Whether the server has `notificationsPage`; remembered per server URL for the session. */
export const pagedSupported = createPerServerFlag(true);

export async function runNotificationsSync<T extends SyncItem>(
  deps: SyncDeps<T>,
  userId: string
): Promise<NotificationSyncStats> {
  if (!deps.hasDeviceToken()) return SKIPPED;
  try {
    return await syncWithToken(deps, userId);
  } catch (error) {
    // First login: the sync can run before the device registration is saved. Not a failure;
    // the caller syncs again once the device token is available.
    if (isDeviceNotReadyError(error)) return SKIPPED;
    throw error;
  }
}

function isUnchanged(stored: Map<string, StoredSyncState>, item: SyncItem): boolean {
  const state = stored.get(item.id);
  return !!state && isStoredCurrent(state, item);
}

const SKIPPED: NotificationSyncStats = { itemCount: 0, pages: 0, payloadBytes: 0, usedFallback: false, skipped: true };

export function isDeviceNotReadyError(error: unknown): boolean {
  return /Device not found/i.test((error as { message?: string } | null)?.message ?? '');
}

async function syncWithToken<T extends SyncItem>(deps: SyncDeps<T>, userId: string): Promise<NotificationSyncStats> {
  const serverUrl = deps.serverUrl();

  const acknowledge = async (newestId: string | null) => {
    const target = pickAckTarget(newestId, deps.ack.lastAckedId());
    if (!target) return;
    try {
      await deps.ack.send(target);
      await deps.ack.remember(target);
    } catch (error) {
      console.warn('[NotificationsSync] Failed to update received notifications on backend:', error);
    }
  };

  if (pagedSupported.get(serverUrl)) {
    try {
      // The cursor says "everything up to here is stored locally". With an empty local store
      // that is false, so start again from the retention window.
      const stored = await deps.cursors.load(serverUrl, userId);
      const hasRows = await deps.repo.hasAny();
      const cursor = stored && hasRows ? stored : null;
      // Without a cursor the whole retention window comes back. Over a filled store (an install
      // upgraded from the unbounded sync, or a cursor dropped by a reset path that kept the rows)
      // writing it all again saturates the DB queue, so a stored row is written only when it no
      // longer matches the server (read elsewhere, edited) and new rows always are.
      const alreadyStored = !cursor && hasRows ? await deps.repo.storedState() : null;
      const r = await runPagedSync<T>({
        cursor,
        createdAfter: computeCreatedAfter(deps.now(), deps.retentionDays()),
        fetchPage: deps.fetchPage,
        persistPage: (items) =>
          deps.repo.upsert(alreadyStored ? items.filter((n) => !isUnchanged(alreadyStored, n)) : items),
        saveCursor: (c) => deps.cursors.save(serverUrl, userId, c),
      });
      await acknowledge(r.newest?.id ?? (await deps.repo.newestId()));
      return { itemCount: r.itemCount, pages: r.pages, payloadBytes: r.payloadBytes, usedFallback: false };
    } catch (error) {
      if (!isUnknownFieldError(error)) throw error;
      pagedSupported.set(serverUrl, false);
      console.warn('[NotificationsSync] notificationsPage unsupported by server, using legacy query');
    }
  }

  const items = await deps.fetchLegacy();
  if (items.length === 0) {
    return { itemCount: 0, pages: 1, payloadBytes: 0, usedFallback: true };
  }
  const existing = await deps.repo.existingIds();
  const fresh = items.filter((n) => !existing.has(n.id));
  // Throws on failure, so the ack below only ever names rows that were stored.
  if (fresh.length > 0) await deps.repo.upsert(fresh);
  await acknowledge(pickNewest(items)?.id ?? null);
  return {
    itemCount: items.length,
    pages: 1,
    payloadBytes: JSON.stringify(items).length,
    usedFallback: true,
  };
}
