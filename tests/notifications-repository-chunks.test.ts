import assert from 'node:assert/strict';
import { before, beforeEach, describe, it, mock } from 'node:test';
import path from 'node:path';

// The repository imports react-native and the DB layer: replace them with recorders so the
// real upsertNotificationsBatch runs in node. Needs --experimental-test-module-mocks.
const services = path.resolve(__dirname, '../services');
let nativeBatch = false;
const ops: { name: string; statements: number }[] = [];

function fakeDb(record: { name: string; statements: number }) {
  return {
    getAllAsync: async () => [],
    runBatchAsync: async (statements: unknown[]) => {
      record.statements += statements.length;
    },
  };
}

type Repo = typeof import('../services/notifications-repository');
let repo: Repo;

before(async () => {
  mock.module('react-native', { namedExports: { Platform: { OS: 'ios' } } });
  // namedExports/defaultExport: the options the installed @types/node knows.
  mock.module(path.join(services, 'db-setup.ts'), {
    namedExports: {
      executeQuery: async (op: (db: unknown) => Promise<unknown>, name: string) => {
        const record = { name, statements: 0 };
        ops.push(record);
        return op(fakeDb(record));
      },
      parseNotificationForDB: (n: { id: string }) => ({ id: n.id, fragment: '{}', read_at: null }),
      parseNotificationFromDB: () => null,
    },
  });
  mock.module(path.join(services, 'settings-service.ts'), { namedExports: { settingsService: {} } });
  mock.module(path.join(services, 'ios-bridge.ts'), {
    defaultExport: { hasNativeBatch: () => nativeBatch },
  });
  repo = await import('../services/notifications-repository');
});

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `n${i}`, createdAt: '2026-01-01T00:00:00.000Z' }));

describe('upsertNotificationsBatch queue operations', () => {
  beforeEach(() => {
    ops.length = 0;
  });

  it('without a native batch, 60 rows are three queued operations of at most 25', async () => {
    nativeBatch = false;
    await repo.upsertNotificationsBatch(rows(60) as never);
    const writes = ops.filter((o) => o.name === 'upsertNotificationsBatch');
    assert.deepEqual(writes.map((o) => o.statements), [25, 25, 10]);
  });

  it('with a native batch, 60 rows are one queued operation', async () => {
    nativeBatch = true;
    await repo.upsertNotificationsBatch(rows(60) as never);
    const writes = ops.filter((o) => o.name === 'upsertNotificationsBatch');
    assert.deepEqual(writes.map((o) => o.statements), [60]);
  });
});
