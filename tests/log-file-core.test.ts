import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAppendChunk,
  buildFileContent,
  canAppendInPlace,
  needsTrim,
  shouldEmitToConsole,
  trimLogs,
  LOG_FILE_TAIL_BYTES,
} from '../services/log-file-core';

describe('log file format', () => {
  it('appending over the tail yields the same JSON as a full rewrite', () => {
    const a = { id: 'a', timestamp: 1 };
    const b = { id: 'b', timestamp: 2 };
    const c = { id: 'c', timestamp: 3 };
    const base = buildFileContent([a]);
    const appended = base.slice(0, base.length - LOG_FILE_TAIL_BYTES) + buildAppendChunk([b, c]);
    assert.deepEqual(JSON.parse(appended), [a, b, c]);
    assert.equal(appended, buildFileContent([a, b, c]));
  });

  it('an empty file is a valid array and never appended in place', () => {
    const empty = buildFileContent([]);
    assert.deepEqual(JSON.parse(empty), []);
    assert.equal(canAppendInPlace('[]'.slice(-2), empty.length), false);
  });

  it('refuses in-place append when the tail is foreign (legacy pretty-printed file)', () => {
    assert.equal(canAppendInPlace('\n]', 500), true);
    assert.equal(canAppendInPlace('  ]', 500), false);
    assert.equal(canAppendInPlace('}]', 500), false);
  });
});

describe('trim', () => {
  const logs = [1, 2, 3, 4, 5].map((n) => ({ timestamp: n * 1000 }));
  it('drops entries older than retention, then caps by count keeping the newest', () => {
    assert.equal(trimLogs(logs, 6000, 3500, 10).length, 3);
    assert.deepEqual(trimLogs(logs, 6000, 100000, 2).map((l) => l.timestamp), [4000, 5000]);
  });
  it('only trims past the soft byte cap', () => {
    assert.equal(needsTrim(100, 1000), false);
    assert.equal(needsTrim(1001, 1000), true);
  });
});

describe('console gating', () => {
  it('production keeps only warn and error', () => {
    assert.equal(shouldEmitToConsole('info', false), false);
    assert.equal(shouldEmitToConsole('debug', false), false);
    assert.equal(shouldEmitToConsole('warn', false), true);
    assert.equal(shouldEmitToConsole('error', false), true);
    assert.equal(shouldEmitToConsole('debug', true), true);
  });
});
