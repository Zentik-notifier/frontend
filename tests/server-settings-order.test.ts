import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { orderByConfig } from '../utils/server-settings-order';

describe('orderByConfig', () => {
  it('follows the section config order, not the order the server returned', () => {
    // The server returns the dependent rate limits before the toggle that governs them.
    const fromServer = [{ configType: 'burst' }, { configType: 'daily' }, { configType: 'toggle' }];
    const ordered = orderByConfig(fromServer, ['toggle', 'burst', 'daily']);
    assert.deepEqual(ordered.map((s) => s.configType), ['toggle', 'burst', 'daily']);
  });

  it('keeps only the visible keys and does not mutate its input', () => {
    const fromServer = [{ configType: 'b' }, { configType: 'a' }, { configType: 'x' }];
    const ordered = orderByConfig(fromServer, ['a', 'b']);
    assert.deepEqual(ordered.map((s) => s.configType), ['a', 'b']);
    assert.deepEqual(fromServer.map((s) => s.configType), ['b', 'a', 'x']);
  });
});
