import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { pagedSupported, runNotificationsSync, type SyncDeps } from '../services/sync/notifications-sync-engine';
import { createPerServerFlag, createSyncCursorStore, type KeyValueStorage } from '../services/sync/sync-cursor-core';
import type { StoredSyncState, SyncCursor, SyncPage } from '../services/sync/notifications-sync-core';

type Item = { id: string; createdAt: string; readAt?: string | null; updatedAt?: string | null };
const item = (id: string, day: number): Item => ({ id, createdAt: `2026-01-0${day}T00:00:00.000Z` });

function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async (k) => void data.delete(k),
    getAllKeys: async () => [...data.keys()],
  };
}

function setup(over: Partial<{
  pages: SyncPage<Item>[];
  legacy: Item[];
  stored: boolean;
  failUpsert: boolean;
  pagedError: Error;
  serverUrl: string;
  noToken: boolean;
  fetchError: Error;
  existing: string[];
  storedState: Record<string, StoredSyncState>;
}> = {}) {
  const storage = memoryStorage();
  const cursors = createSyncCursorStore(storage);
  const calls = { upserts: [] as Item[][], acks: [] as string[], remembered: [] as string[], pageArgs: [] as unknown[] };
  let pageIdx = 0;
  const deps: SyncDeps<Item> = {
    serverUrl: () => over.serverUrl ?? 'https://a.example',
    hasDeviceToken: () => !over.noToken,
    retentionDays: () => 30,
    now: () => Date.parse('2026-02-01T00:00:00Z'),
    fetchPage: async (args) => {
      calls.pageArgs.push(args);
      if (over.pagedError) throw over.pagedError;
      if (over.fetchError) throw over.fetchError;
      return over.pages![pageIdx++];
    },
    fetchLegacy: async () => over.legacy ?? [],
    cursors,
    repo: {
      upsert: async (items) => {
        if (over.failUpsert) throw new Error('disk full');
        calls.upserts.push(items);
      },
      existingIds: async () => new Set<string>(over.existing ?? []),
      storedState: async () =>
        new Map<string, StoredSyncState>([
          ...(over.existing ?? []).map((id): [string, StoredSyncState] => [id, { readAt: null }]),
          ...Object.entries(over.storedState ?? {}),
        ]),
      newestId: async () => null,
      hasAny: async () => over.stored ?? true,
    },
    ack: {
      lastAckedId: () => null,
      send: async (id) => void calls.acks.push(id),
      remember: async (id) => void calls.remembered.push(id),
    },
  };
  return { deps, storage, cursors, calls };
}

const unknownField = Object.assign(new Error('Cannot query field "notificationsPage" on type "Query"'), {
  extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
});

describe('syncNotificationsFromNetwork orchestration', () => {
  beforeEach(() => {
    pagedSupported.set('https://a.example', true);
    pagedSupported.set('https://b.example', true);
  });

  it('a page that fails to persist leaves the cursor and the ack untouched', async () => {
    const t = setup({ failUpsert: true, pages: [{ items: [item('a', 1)], nextCursor: item('a', 1), hasMore: false }] });
    await assert.rejects(runNotificationsSync(t.deps, 'u1'));
    assert.equal(t.storage.data.size, 0);
    assert.deepEqual(t.calls.acks, []);
  });

  it('a device with no token skips the device-scoped sync without calling the server', async () => {
    const t = setup({ noToken: true, pages: [{ items: [item('a', 1)], nextCursor: item('a', 1), hasMore: false }] });
    const stats = await runNotificationsSync(t.deps, 'u1');
    assert.equal(stats.skipped, true);
    assert.equal(t.calls.pageArgs.length, 0);
    assert.deepEqual(t.calls.acks, []);
  });

  it('"Device not found" (registration not saved yet) is a skip, not a failure', async () => {
    const t = setup({ fetchError: new Error('Device not found') });
    const stats = await runNotificationsSync(t.deps, 'u1');
    assert.equal(stats.skipped, true);
    assert.deepEqual(t.calls.acks, []);
  });

  it('persists, advances the cursor, then acks the newest by createdAt', async () => {
    const t = setup({ pages: [{ items: [item('zz', 1), item('aa', 2)], nextCursor: item('aa', 2), hasMore: false }] });
    await runNotificationsSync(t.deps, 'u1');
    assert.equal(t.calls.upserts.length, 1);
    assert.deepEqual(await t.cursors.load('https://a.example', 'u1'), { createdAt: item('aa', 2).createdAt, id: 'aa' });
    assert.deepEqual(t.calls.acks, ['aa']);
  });

  it('an empty local store drops the saved cursor and restarts from the retention window', async () => {
    const t = setup({ stored: false, pages: [{ items: [], nextCursor: null, hasMore: false }] });
    await t.cursors.save('https://a.example', 'u1', { createdAt: item('x', 5).createdAt, id: 'x' });
    await runNotificationsSync(t.deps, 'u1');
    const args = t.calls.pageArgs[0] as { after: SyncCursor | null; createdAfter: string | null };
    assert.equal(args.after, null);
    assert.ok(args.createdAfter);
  });

  it('a first sync over a filled store re-writes no row that is already stored', async () => {
    // An install upgraded from the unbounded sync has every row of the window and no cursor.
    const t = setup({
      stored: true,
      existing: ['a', 'b', 'c'],
      pages: [
        { items: [item('a', 1), item('b', 2)], nextCursor: item('b', 2), hasMore: true },
        { items: [item('c', 3), item('d', 4)], nextCursor: item('d', 4), hasMore: false },
      ],
    });
    await runNotificationsSync(t.deps, 'u1');
    assert.deepEqual(t.calls.upserts.flat().map((n) => n.id), ['d']);
    // The cursor still walks to the end, so the next sync is a delta.
    assert.deepEqual(await t.cursors.load('https://a.example', 'u1'), { createdAt: item('d', 4).createdAt, id: 'd' });
    assert.deepEqual(t.calls.acks, ['d']);
  });

  it('a stored row read on another device is written again', async () => {
    const readAt = '2026-01-20T10:00:00.000Z';
    const t = setup({
      stored: true,
      storedState: { a: { readAt: null, updatedAt: null }, b: { readAt: null, updatedAt: null } },
      pages: [{ items: [{ ...item('a', 1), readAt }, item('b', 2)], nextCursor: item('b', 2), hasMore: false }],
    });
    await runNotificationsSync(t.deps, 'u1');
    assert.deepEqual(t.calls.upserts.flat().map((n) => n.id), ['a']);
  });

  it('a stored row is written again when the server updatedAt moved, skipped when it did not', async () => {
    const t = setup({
      stored: true,
      storedState: {
        a: { readAt: null, updatedAt: '2026-01-01T00:00:00.000Z' },
        b: { readAt: null, updatedAt: '2026-01-02T00:00:00.000Z' },
        c: { readAt: null, updatedAt: null },
      },
      pages: [{
        items: [
          { ...item('a', 1), updatedAt: '2026-01-05T00:00:00.000Z' },
          { ...item('b', 2), updatedAt: '2026-01-02T00:00:00Z' }, // same instant, other spelling
          { ...item('c', 3), updatedAt: '2026-01-03T00:00:00.000Z' },
        ],
        nextCursor: item('c', 3),
        hasMore: false,
      }],
    });
    await runNotificationsSync(t.deps, 'u1');
    assert.deepEqual(t.calls.upserts.flat().map((n) => n.id), ['a', 'c']);
  });

  it('a delta sync from a stored cursor does not read every stored id', async () => {
    let idReads = 0;
    const t = setup({ stored: true, pages: [{ items: [item('e', 5)], nextCursor: item('e', 5), hasMore: false }] });
    const storedState = t.deps.repo.storedState;
    t.deps.repo.storedState = async () => { idReads++; return storedState(); };
    await t.cursors.save('https://a.example', 'u1', { createdAt: item('d', 4).createdAt, id: 'd' });
    await runNotificationsSync(t.deps, 'u1');
    assert.equal(idReads, 0);
    assert.deepEqual(t.calls.upserts.flat().map((n) => n.id), ['e']);
  });

  it('a stored cursor is honoured when the local store has rows', async () => {
    const t = setup({ stored: true, pages: [{ items: [], nextCursor: null, hasMore: false }] });
    await t.cursors.save('https://a.example', 'u1', { createdAt: item('x', 5).createdAt, id: 'x' });
    await runNotificationsSync(t.deps, 'u1');
    assert.equal((t.calls.pageArgs[0] as { after: SyncCursor | null }).after?.id, 'x');
  });

  it('a cursor of another server or user is never used', async () => {
    const t = setup({ pages: [{ items: [], nextCursor: null, hasMore: false }] });
    await t.cursors.save('https://other.example', 'u1', { createdAt: item('x', 5).createdAt, id: 'x' });
    await t.cursors.save('https://a.example', 'u2', { createdAt: item('y', 5).createdAt, id: 'y' });
    await runNotificationsSync(t.deps, 'u1');
    assert.equal((t.calls.pageArgs[0] as { after: SyncCursor | null }).after, null);
  });

  it('legacy fallback acks only rows that were stored', async () => {
    const ok = setup({ pagedError: unknownField, legacy: [item('a', 1), item('b', 2)] });
    const r = await runNotificationsSync(ok.deps, 'u1');
    assert.equal(r.usedFallback, true);
    assert.deepEqual(ok.calls.acks, ['b']);

    pagedSupported.set('https://a.example', true);
    const bad = setup({ pagedError: unknownField, legacy: [item('a', 1)], failUpsert: true });
    await assert.rejects(runNotificationsSync(bad.deps, 'u1'));
    assert.deepEqual(bad.calls.acks, []);
  });

  it('the paged-unsupported answer is forgotten when the server URL changes', () => {
    const flag = createPerServerFlag(true);
    flag.set('https://a.example', false);
    assert.equal(flag.get('https://a.example'), false);
    assert.equal(flag.get('https://b.example'), true);
  });
});

describe('cursor reset on every local reset path', () => {
  it('clearAll removes every cursor and the notified marker, and nothing else', async () => {
    const storage = memoryStorage();
    const store = createSyncCursorStore(storage);
    await store.save('https://a.example', 'u1', { createdAt: 'c', id: 'i' });
    await store.save('https://b.example', 'u2', { createdAt: 'c', id: 'i' });
    await store.setLocallyNotifiedId('n1');
    await storage.setItem('unrelated', '1');
    await store.clearAll();
    assert.deepEqual([...storage.data.keys()], ['unrelated']);
  });

  it('the local-notified marker is independent of the cursor keys', async () => {
    const store = createSyncCursorStore(memoryStorage());
    await store.setLocallyNotifiedId('n1');
    assert.equal(await store.getLocallyNotifiedId(), 'n1');
    assert.equal(await store.load('https://a.example', 'u1'), null);
  });
});
