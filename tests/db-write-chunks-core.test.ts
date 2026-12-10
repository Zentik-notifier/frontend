import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { splitForWrite, writeInChunks } from '../services/sync/db-write-chunks-core';

/** Same chaining as queueDbOperation in services/db-setup.ts: one operation at a time, FIFO. */
function serialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function enqueue<T>(op: () => Promise<T>): Promise<T> {
    const queued = tail.then(op);
    tail = queued.catch(() => {});
    return queued;
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

describe('fallback writes in chunks', () => {
  it('a read queued during a fallback write completes before the write finishes', async () => {
    const enqueue = serialQueue();
    const order: string[] = [];
    const rows = Array.from({ length: 100 }, (_, i) => i);

    const write = writeInChunks(rows, false, (chunk) =>
      enqueue(async () => {
        for (const row of chunk) {
          await tick(); // one bridge call per row
          order.push(`row-${row}`);
        }
      })
    );

    await tick(); // the first chunk is running
    const read = enqueue(async () => void order.push('read'));

    await Promise.all([write, read]);
    // The read lands after the chunk in progress, long before the last row is written.
    const readAt = order.indexOf('read');
    assert.ok(readAt < order.indexOf('row-99'), `read ran after the last row (position ${readAt})`);
    assert.ok(readAt <= 25, `read waited for ${readAt} rows`);
  });

  it('a native batch stays one operation', () => {
    assert.deepEqual(splitForWrite([1, 2, 3], true, 2), [[1, 2, 3]]);
  });

  it('without a native batch every chunk is bounded and nothing is lost', () => {
    const rows = Array.from({ length: 51 }, (_, i) => i);
    const chunks = splitForWrite(rows, false, 25);
    assert.deepEqual(chunks.map((c) => c.length), [25, 25, 1]);
    assert.deepEqual(chunks.flat(), rows);
  });

  it('stops at the first failed chunk', async () => {
    const written: number[] = [];
    await assert.rejects(
      writeInChunks([1, 2, 3, 4], false, async (chunk) => {
        if (chunk[0] === 3) throw new Error('disk full');
        written.push(...chunk);
      }, 2)
    );
    assert.deepEqual(written, [1, 2]);
  });
});
