import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changeAppIcon, decideLaunchReconcile, normalizeIconName, type AppIconNative } from '../services/app-icon-core';

const noSleep = async () => {};

/** A native module whose set() records the call; `applies` decides whether the OS really switches. */
function fakeNative(applies: boolean, initial: string = 'DEFAULT') {
  let current = initial;
  const sets: Array<string | null> = [];
  const native: AppIconNative = {
    set: (name) => {
      sets.push(name);
      if (applies) current = name ?? 'DEFAULT';
      return name ?? 'DEFAULT'; // the library always echoes the request
    },
    get: () => current,
  };
  return { native, sets };
}

describe('changeAppIcon', () => {
  it('a native call that silently does not change the icon is not a success', async () => {
    const { native } = fakeNative(false);
    const r = await changeAppIcon(native, 'dark', { sleep: noSleep, settleMs: 300, pollMs: 100 });
    assert.deepEqual(r, { ok: false, reason: 'not-applied' });
  });

  it('succeeds when the OS reports the requested icon back', async () => {
    const { native } = fakeNative(true);
    assert.deepEqual(await changeAppIcon(native, 'dark', { sleep: noSleep }), { ok: true, confirmed: true });
  });

  it('succeeds when the OS applies the change after the call returned', async () => {
    let polls = 0;
    const native: AppIconNative = {
      set: (n) => n,
      get: () => (++polls < 3 ? 'DEFAULT' : 'dark'),
    };
    assert.deepEqual(await changeAppIcon(native, 'dark', { sleep: noSleep }), { ok: true, confirmed: true });
  });

  it('resetting to default sends null and reads DEFAULT back', async () => {
    const { native, sets } = fakeNative(true, 'dark');
    assert.deepEqual(await changeAppIcon(native, 'default', { sleep: noSleep }), { ok: true, confirmed: true });
    assert.deepEqual(sets, [null]);
  });

  it('a throwing native module is an error, not a success', async () => {
    const native: AppIconNative = { set: () => { throw new Error('boom'); }, get: () => 'DEFAULT' };
    assert.deepEqual(await changeAppIcon(native, 'dark', { sleep: noSleep }), { ok: false, reason: 'error' });
  });

  it('an explicit false from the native call is not applied', async () => {
    const native: AppIconNative = { set: () => false, get: () => 'DEFAULT' };
    assert.deepEqual(await changeAppIcon(native, 'dark', { sleep: noSleep }), { ok: false, reason: 'not-applied' });
  });
});

describe('normalizeIconName', () => {
  it('maps DEFAULT and empty to default', () => {
    assert.equal(normalizeIconName('DEFAULT'), 'default');
    assert.equal(normalizeIconName(undefined), 'default');
    assert.equal(normalizeIconName('dark'), 'dark');
  });
});

describe('changeAppIcon on Android', () => {
  it('does not claim OS confirmation: get() only echoes the request', async () => {
    // Android library: set() records the request in memory, get() returns it at once.
    let current = 'DEFAULT';
    let gets = 0;
    const native: AppIconNative = {
      set: (n) => { current = n ?? 'DEFAULT'; return current; },
      get: () => { gets++; return current; },
    };
    const r = await changeAppIcon(native, 'dark', { sleep: noSleep, platform: 'android' });
    assert.deepEqual(r, { ok: true, confirmed: false });
    assert.equal(gets, 0);
  });
});

describe('decideLaunchReconcile', () => {
  it('iOS reinstall (stored icon, OS default) re-requests the stored icon once', () => {
    assert.deepEqual(decideLaunchReconcile({ platform: 'ios', stored: 'dark', os: 'default' }), { action: 'apply', iconId: 'dark' });
  });
  it('never requests anything when nothing is stored (iOS 26.1)', () => {
    assert.deepEqual(decideLaunchReconcile({ platform: 'ios', stored: null, os: 'default' }), { action: 'none' });
    assert.deepEqual(decideLaunchReconcile({ platform: 'ios', stored: undefined, os: 'default' }), { action: 'none' });
  });
  it('Android never requests an icon, even for a reinstall-shaped mismatch', () => {
    const d = decideLaunchReconcile({ platform: 'android', stored: 'dark', os: 'default' });
    assert.deepEqual(d, { action: 'store', value: 'default', notify: true });
  });
  it('any other mismatch overwrites the stored id with the OS value', () => {
    assert.deepEqual(decideLaunchReconcile({ platform: 'ios', stored: 'dark', os: 'ntfy' }), { action: 'store', value: 'ntfy', notify: false });
    assert.deepEqual(decideLaunchReconcile({ platform: 'ios', stored: null, os: 'dark' }), { action: 'store', value: 'dark', notify: false });
  });
  it('a match does nothing', () => {
    assert.deepEqual(decideLaunchReconcile({ platform: 'android', stored: 'dark', os: 'dark' }), { action: 'none' });
  });
});
