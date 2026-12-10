/**
 * Pure logic behind the notification sync (no React Native, no Apollo).
 * Kept dependency-free so it can be unit tested with `node --test`.
 */

export interface SyncCursor {
  createdAt: string;
  id: string;
}

export interface SyncItem {
  id: string;
  createdAt: string;
  readAt?: string | null;
  updatedAt?: string | null;
}

/**
 * What the local store knows about a row, read without parsing the stored fragment where
 * possible. `updatedAt` undefined = the store could not tell; null = the row has none.
 */
export interface StoredSyncState {
  readAt: string | null;
  updatedAt?: string | null;
}

/**
 * True when the stored row already says what the server says: same read state (read vs
 * unread) and, when both sides know it, the same updatedAt. Anything else is written again,
 * so a row read on another device or edited on the server reaches this one.
 */
export function isStoredCurrent(stored: StoredSyncState, item: SyncItem): boolean {
  if (!!stored.readAt !== !!item.readAt) return false;
  if (item.updatedAt == null || stored.updatedAt === undefined) return true;
  if (stored.updatedAt === null) return false;
  return Date.parse(stored.updatedAt) === Date.parse(item.updatedAt);
}

export interface SyncPage<T extends SyncItem> {
  items: T[];
  nextCursor: SyncCursor | null;
  hasMore: boolean;
}

export interface FetchPageArgs {
  after: SyncCursor | null;
  createdAfter: string | null;
  limit: number;
}

export const SYNC_PAGE_SIZE = 200;
// Hard stop so a misbehaving server (hasMore always true) cannot loop forever.
export const SYNC_MAX_PAGES = 100;
export const DEFAULT_SYNC_WINDOW_DAYS = 30;

/** Orders by (createdAt, id). Timestamps are compared as instants, ids as strings. */
export function compareCursor(a: SyncCursor, b: SyncCursor): number {
  const ta = Date.parse(a.createdAt);
  const tb = Date.parse(b.createdAt);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return ta < tb ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

export function pickNewest<T extends SyncItem>(items: readonly T[]): T | null {
  let newest: T | null = null;
  for (const item of items) {
    if (!newest || compareCursor(item, newest) > 0) newest = item;
  }
  return newest;
}

/**
 * Receipt-ack gate. Notification ids are random UUIDs, so they must never be
 * compared with `>`: the newest notification is chosen by createdAt, and the ack
 * is skipped only when that exact id has already been acknowledged.
 */
export function pickAckTarget(
  newestId: string | null | undefined,
  lastAckedId: string | null | undefined
): string | null {
  if (!newestId) return null;
  return newestId === lastAckedId ? null : newestId;
}

/**
 * Items newer than the last acknowledged one, for an ASCENDING (createdAt,id) list.
 * UUIDs are not ordered, so position in the list decides. When the acknowledged id is
 * not in the list (older than the fetched window, or unknown) the whole list is unseen.
 */
export function selectUnseen<T extends SyncItem>(
  itemsAscending: readonly T[],
  lastSeenId: string | null | undefined
): T[] {
  if (!lastSeenId) return [...itemsAscending];
  const at = itemsAscending.findIndex((n) => n.id === lastSeenId);
  return at < 0 ? [...itemsAscending] : itemsAscending.slice(at + 1);
}

/** Start of the first-sync window: now minus the local retention window. */
export function computeCreatedAfter(
  nowMs: number,
  retentionDays: number | undefined | null
): string {
  const days =
    typeof retentionDays === 'number' && retentionDays > 0
      ? retentionDays
      : DEFAULT_SYNC_WINDOW_DAYS;
  return new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
}

export interface PagedSyncOptions<T extends SyncItem> {
  fetchPage: (args: FetchPageArgs) => Promise<SyncPage<T>>;
  /** Called once per page; the implementation writes the page in ONE transaction. */
  persistPage: (items: T[]) => Promise<void>;
  /** Called after each page is persisted so an interrupted sync resumes from there. */
  saveCursor: (cursor: SyncCursor) => Promise<void>;
  cursor: SyncCursor | null;
  createdAfter: string;
  pageSize?: number;
  maxPages?: number;
}

export interface PagedSyncResult<T extends SyncItem> {
  itemCount: number;
  pages: number;
  cursor: SyncCursor | null;
  newest: T | null;
  payloadBytes: number;
}

export async function runPagedSync<T extends SyncItem>(
  opts: PagedSyncOptions<T>
): Promise<PagedSyncResult<T>> {
  const pageSize = opts.pageSize ?? SYNC_PAGE_SIZE;
  const maxPages = opts.maxPages ?? SYNC_MAX_PAGES;
  let cursor = opts.cursor;
  let newest: T | null = null;
  let itemCount = 0;
  let pages = 0;
  let payloadBytes = 0;

  while (pages < maxPages) {
    const page = await opts.fetchPage({
      after: cursor,
      createdAfter: cursor ? null : opts.createdAfter,
      limit: pageSize,
    });
    pages++;

    if (page.items.length > 0) {
      payloadBytes += JSON.stringify(page.items).length;
      await opts.persistPage(page.items);
      itemCount += page.items.length;
      const pageNewest = pickNewest(page.items);
      if (pageNewest && (!newest || compareCursor(pageNewest, newest) > 0)) newest = pageNewest;
    }

    const next = page.nextCursor;
    // A cursor that does not advance would loop on the same page forever.
    if (next && (!cursor || compareCursor(next, cursor) > 0)) {
      cursor = { createdAt: next.createdAt, id: next.id };
      await opts.saveCursor(cursor);
    } else if (page.hasMore) {
      break;
    }

    if (!page.hasMore) break;
  }

  return { itemCount, pages, cursor, newest, payloadBytes };
}

/** True when a GraphQL error means the server does not know the field/type (older self-hosted server). */
export function isUnknownFieldError(error: unknown): boolean {
  const e = error as {
    message?: string;
    graphQLErrors?: Array<{ message?: string; extensions?: { code?: string } }>;
    networkError?: { result?: { errors?: Array<{ message?: string; extensions?: { code?: string } }> } };
  } | null;
  if (!e) return false;
  const all = [
    ...(e.graphQLErrors ?? []),
    ...(e.networkError?.result?.errors ?? []),
    { message: e.message },
  ];
  return all.some((g) => {
    const code = (g as { extensions?: { code?: string } }).extensions?.code;
    const msg = g.message ?? '';
    return (
      code === 'GRAPHQL_VALIDATION_FAILED' ||
      /Cannot query field|Unknown type|Unknown argument|GRAPHQL_VALIDATION_FAILED/i.test(msg)
    );
  });
}

/**
 * Shares one in-flight promise between every caller. A second caller while a run
 * is pending gets the same promise instead of starting another network sync.
 * With `minIntervalMs`, a non-forced call shortly after a finished run reuses its result.
 */
export function createSingleFlight<T>(minIntervalMs = 0, now: () => number = Date.now) {
  let inFlight: Promise<T> | null = null;
  let lastResult: T | null = null;
  let lastFinishedAt = 0;

  return {
    run(fn: () => Promise<T>, opts?: { force?: boolean }): Promise<T> {
      if (inFlight) return inFlight;
      if (
        !opts?.force &&
        minIntervalMs > 0 &&
        lastResult !== null &&
        now() - lastFinishedAt < minIntervalMs
      ) {
        return Promise.resolve(lastResult);
      }
      const p = (async () => {
        try {
          const result = await fn();
          lastResult = result;
          lastFinishedAt = now();
          return result;
        } finally {
          inFlight = null;
        }
      })();
      inFlight = p;
      return p;
    },
    isRunning: () => inFlight !== null,
    /** Something changed on the server: the next non-forced call must run, not reuse. */
    invalidate(): void {
      lastResult = null;
    },
  };
}
