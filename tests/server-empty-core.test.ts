import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkServerEmpty, type ServerEmptyDeps } from '../services/sync/server-empty-core';

const unknownField = Object.assign(new Error('Cannot query field "userHasNotifications" on type "Query"'), {
  extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
});

function deps(over: Partial<ServerEmptyDeps> = {}) {
  const calls = { user: 0, page: 0, sleeps: [] as number[] };
  const d: ServerEmptyDeps = {
    hasDeviceToken: () => false,
    userHasNotifications: async () => {
      calls.user++;
      return false;
    },
    deviceHasNotifications: async () => {
      calls.page++;
      return false;
    },
    sleep: async (ms) => void calls.sleeps.push(ms),
    isCancelled: () => false,
    ...over,
  };
  return { d, calls };
}

describe('checkServerEmpty', () => {
  it('a device with no token is confirmed empty through the user-scoped check, no device call', async () => {
    const { d, calls } = deps();
    assert.equal(await checkServerEmpty(d), 'empty');
    assert.equal(calls.user, 1);
    assert.equal(calls.page, 0);
  });

  it('says "has" when the account has notifications', async () => {
    const { d } = deps({ userHasNotifications: async () => true });
    assert.equal(await checkServerEmpty(d), 'has');
  });

  it('retries a transient failure, bounded, then succeeds', async () => {
    let n = 0;
    const { d, calls } = deps({
      userHasNotifications: async () => {
        if (++n < 3) throw new Error('Device not found');
        return false;
      },
    });
    assert.equal(await checkServerEmpty(d, { attempts: 3, delayMs: 10 }), 'empty');
    assert.equal(calls.sleeps.length, 2);
  });

  it('gives up as "failed" (never "empty") after the bound', async () => {
    const { d, calls } = deps({
      userHasNotifications: async () => {
        throw new Error('network down');
      },
    });
    assert.equal(await checkServerEmpty(d, { attempts: 3, delayMs: 10 }), 'failed');
    assert.equal(calls.sleeps.length, 2);
  });

  it('an older server without the user-scoped query falls back to a limit-1 device page when a token exists', async () => {
    const { d, calls } = deps({
      hasDeviceToken: () => true,
      userHasNotifications: async () => {
        throw unknownField;
      },
    });
    assert.equal(await checkServerEmpty(d), 'empty');
    assert.equal(calls.page, 1);
  });

  it('an older server and no token cannot be confirmed: failed, without retry spam', async () => {
    const { d, calls } = deps({
      userHasNotifications: async () => {
        throw unknownField;
      },
    });
    assert.equal(await checkServerEmpty(d), 'failed');
    assert.equal(calls.sleeps.length, 0);
  });

  it('stops retrying when cancelled', async () => {
    let cancelled = false;
    const { d, calls } = deps({
      userHasNotifications: async () => {
        cancelled = true;
        throw new Error('x');
      },
      isCancelled: () => cancelled,
    });
    assert.equal(await checkServerEmpty(d, { attempts: 5, delayMs: 10 }), 'failed');
    assert.equal(calls.sleeps.length, 0);
  });
});
