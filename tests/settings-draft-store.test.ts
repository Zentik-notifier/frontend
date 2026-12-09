import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSettingsDraftStore, shouldAdoptServerValues } from '../utils/settings-draft-store';

describe('settings draft store', () => {
  it('notifies only the subscribers of the key that changed', () => {
    const store = createSettingsDraftStore();
    store.load({ a: 1, b: 2 });
    let a = 0, b = 0;
    store.subscribeKey('a', () => a++);
    store.subscribeKey('b', () => b++);
    store.set('a', 5);
    assert.deepEqual([a, b], [1, 0]);
  });

  it('tracks the dirty flag incrementally and clears it when a value returns to the baseline', () => {
    const store = createSettingsDraftStore();
    store.load({ a: 1 });
    assert.equal(store.hasChanges(), false);
    store.set('a', 2);
    assert.equal(store.hasChanges(), true);
    store.set('a', 1);
    assert.equal(store.hasChanges(), false);
  });

  it('does not wipe unsaved edits when the server result changes', () => {
    const store = createSettingsDraftStore();
    assert.equal(shouldAdoptServerValues(store), true); // first load
    store.load({ a: 1 });
    store.set('a', 99);
    assert.equal(shouldAdoptServerValues(store), false); // the old effect reset here
    assert.equal(store.getValue('a'), 99);
  });

  it('adopts server data again after a save', () => {
    const store = createSettingsDraftStore();
    store.load({ a: 1 });
    store.set('a', 2);
    store.markSaved();
    assert.equal(store.hasChanges(), false);
    assert.equal(shouldAdoptServerValues(store), true);
    store.load({ a: 2, b: 3 });
    assert.equal(store.getValue('b'), 3);
  });

  it('reset restores the baseline and notifies the edited keys', () => {
    const store = createSettingsDraftStore();
    store.load({ a: 1 });
    store.set('a', 2);
    let n = 0;
    store.subscribeKey('a', () => n++);
    store.reset();
    assert.equal(store.getValue('a'), 1);
    assert.equal(n, 1);
    assert.deepEqual(store.changedKeys(), []);
  });
});
