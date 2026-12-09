import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  selectUnseen,
  computeCreatedAfter,
  createSingleFlight,
  isUnknownFieldError,
  pickAckTarget,
  pickNewest,
  runPagedSync,
  type SyncCursor,
  type SyncItem,
  type SyncPage,
} from '../services/sync/notifications-sync-core';

const item = (id: string, createdAt: string): SyncItem => ({ id, createdAt });

describe('ack gate', () => {
  it('acks the newest-by-createdAt id even when its UUID sorts lower than the previous ack', () => {
    const items = [
      item('ffffffff-0000', '2026-01-01T10:00:00.000Z'),
      item('00000000-aaaa', '2026-01-01T11:00:00.000Z'), // newest, lexicographically smallest
    ];
    const newest = pickNewest(items);
    assert.equal(newest?.id, '00000000-aaaa');
    // The old gate (`latest > lastSeen`) would have skipped this ack.
    assert.equal(pickAckTarget(newest?.id, 'ffffffff-0000'), '00000000-aaaa');
  });

  it('skips only when that exact id was already acked', () => {
    assert.equal(pickAckTarget('abc', 'abc'), null);
    assert.equal(pickAckTarget('abc', undefined), 'abc');
    assert.equal(pickAckTarget(null, 'abc'), null);
  });
});

describe('cursor paging', () => {
  const makeServer = (all: SyncItem[], seen: unknown[]) =>
    async (a: { after: SyncCursor | null; createdAfter: string | null; limit: number }): Promise<SyncPage<SyncItem>> => {
      seen.push({ after: a.after, createdAfter: a.createdAfter });
      const rows = a.after
        ? all.filter((x) => x.createdAt > a.after!.createdAt || (x.createdAt === a.after!.createdAt && x.id > a.after!.id))
        : all.filter((x) => !a.createdAfter || x.createdAt >= a.createdAfter);
      const items = rows.slice(0, a.limit);
      const last = items[items.length - 1];
      return {
        items,
        nextCursor: last ? { createdAt: last.createdAt, id: last.id } : null,
        hasMore: rows.length > items.length,
      };
    };

  const all = Array.from({ length: 5 }, (_, i) => item(`id-${i}`, `2026-01-01T00:00:0${i}.000Z`));

  it('loops until hasMore is false, persisting each page and the cursor', async () => {
    const seen: unknown[] = [];
    const persisted: string[][] = [];
    const cursors: SyncCursor[] = [];
    const res = await runPagedSync({
      fetchPage: makeServer(all, seen),
      persistPage: async (items) => void persisted.push(items.map((i) => i.id)),
      saveCursor: async (c) => void cursors.push(c),
      cursor: null,
      createdAfter: '2025-12-01T00:00:00.000Z',
      pageSize: 2,
    });
    assert.deepEqual(persisted, [['id-0', 'id-1'], ['id-2', 'id-3'], ['id-4']]);
    assert.equal(res.itemCount, 5);
    assert.equal(res.pages, 3);
    assert.equal(res.newest?.id, 'id-4');
    assert.equal(cursors.length, 3);
    // first page uses the retention window, later pages only the cursor
    assert.deepEqual(seen[0], { after: null, createdAfter: '2025-12-01T00:00:00.000Z' });
    assert.equal((seen[1] as { createdAfter: unknown }).createdAfter, null);
  });

  it('resumes as a delta from a stored cursor', async () => {
    const seen: unknown[] = [];
    const persisted: string[][] = [];
    const res = await runPagedSync({
      fetchPage: makeServer(all, seen),
      persistPage: async (items) => void persisted.push(items.map((i) => i.id)),
      saveCursor: async () => {},
      cursor: { createdAt: all[2].createdAt, id: all[2].id },
      createdAfter: '2020-01-01T00:00:00.000Z',
      pageSize: 10,
    });
    assert.deepEqual(persisted, [['id-3', 'id-4']]);
    assert.equal(res.cursor?.id, 'id-4');
  });

  it('stops on a cursor that does not advance instead of looping forever', async () => {
    let calls = 0;
    const res = await runPagedSync({
      fetchPage: async () => {
        calls++;
        return { items: [item('a', '2026-01-01T00:00:00.000Z')], nextCursor: { createdAt: '2026-01-01T00:00:00.000Z', id: 'a' }, hasMore: true };
      },
      persistPage: async () => {},
      saveCursor: async () => {},
      cursor: { createdAt: '2026-01-01T00:00:00.000Z', id: 'a' },
      createdAfter: '2020-01-01T00:00:00.000Z',
    });
    assert.equal(calls, 1);
    assert.equal(res.pages, 1);
  });
});

describe('fallback detection and window', () => {
  it('recognises an unknown-field validation error from an older server', () => {
    assert.equal(isUnknownFieldError({ graphQLErrors: [{ message: 'Cannot query field "notificationsPage" on type "Query".' }] }), true);
    assert.equal(isUnknownFieldError({ networkError: { result: { errors: [{ message: 'x', extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] } } }), true);
    assert.equal(isUnknownFieldError(new Error('Network request failed')), false);
    assert.equal(isUnknownFieldError(null), false);
  });

  it('bounds the first sync by the retention window', () => {
    const now = Date.parse('2026-01-15T00:00:00.000Z');
    assert.equal(computeCreatedAfter(now, 14), '2026-01-01T00:00:00.000Z');
    assert.equal(computeCreatedAfter(now, undefined), '2025-12-16T00:00:00.000Z');
  });
});

describe('in-flight guard', () => {
  it('shares one run between concurrent callers', async () => {
    const flight = createSingleFlight<number>();
    let runs = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const fn = async () => { runs++; await gate; return runs; };
    const a = flight.run(fn);
    const b = flight.run(fn);
    const c = flight.run(fn);
    release();
    assert.deepEqual(await Promise.all([a, b, c]), [1, 1, 1]);
    assert.equal(runs, 1);
    await flight.run(fn); // finished: a new run is allowed
    assert.equal(runs, 2);
  });

  it('reuses a fresh result within the min interval unless forced', async () => {
    let t = 1000;
    const flight = createSingleFlight<number>(10_000, () => t);
    let runs = 0;
    const fn = async () => ++runs;
    await flight.run(fn);
    t += 1000;
    assert.equal(await flight.run(fn), 1);
    assert.equal(await flight.run(fn, { force: true }), 2);
    t += 20_000;
    assert.equal(await flight.run(fn), 3);
  });

  it('releases the guard when the run fails', async () => {
    const flight = createSingleFlight<number>();
    await assert.rejects(flight.run(async () => { throw new Error('x'); }));
    assert.equal(await flight.run(async () => 7), 7);
  });
});

describe('selectUnseen (background lastSeenId gate)', () => {
  // ids are deliberately NOT in lexical order: UUIDs carry no ordering
  const items = [{ id: 'zz', createdAt: '2026-01-01T00:00:00Z' }, { id: 'aa', createdAt: '2026-01-02T00:00:00Z' }, { id: 'mm', createdAt: '2026-01-03T00:00:00Z' }];
  it('returns what follows the acknowledged id by position, not by id comparison', () => {
    assert.deepEqual(selectUnseen(items, 'zz').map((i) => i.id), ['aa', 'mm']);
    assert.deepEqual(selectUnseen(items, 'mm'), []);
  });
  it('treats everything as unseen when nothing or an out-of-window id was acknowledged', () => {
    assert.equal(selectUnseen(items, null).length, 3);
    assert.equal(selectUnseen(items, 'gone').length, 3);
  });
});
