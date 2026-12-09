import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createObjectStabilizer } from '../utils/stable-object';

describe('object stabilizer', () => {
  it('returns the same object while data members are unchanged, even with fresh closures', () => {
    const stabilize = createObjectStabilizer<{ ready: boolean; token: string | null; go: () => string }>();
    const a = stabilize({ ready: true, token: 'x', go: () => 'one' });
    const b = stabilize({ ready: true, token: 'x', go: () => 'two' });
    assert.equal(a, b);
  });

  it('calls the latest implementation through the stable wrapper', () => {
    const stabilize = createObjectStabilizer<{ n: number; go: () => string }>();
    const a = stabilize({ n: 1, go: () => 'one' });
    stabilize({ n: 1, go: () => 'two' });
    assert.equal(a.go(), 'two');
  });

  it('returns a new object when data changes but keeps wrapper identity', () => {
    const stabilize = createObjectStabilizer<{ n: number; go: () => void }>();
    const a = stabilize({ n: 1, go: () => {} });
    const b = stabilize({ n: 2, go: () => {} });
    assert.notEqual(a, b);
    assert.equal(a.go, b.go);
    assert.equal(b.n, 2);
  });
});
