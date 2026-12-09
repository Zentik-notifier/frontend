import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampMessage,
  createMetricThrottle,
  MAX_MESSAGE_LENGTH,
  MAX_METRICS_PER_HOUR,
  measureTimerDrift,
} from '../services/sync/client-metrics-core';

describe('metric throttle', () => {
  it('lets one metric per kind through per interval', () => {
    let t = 0;
    const th = createMetricThrottle(() => t);
    assert.equal(th.tryAcquire('sync'), true);
    t += 60_000;
    assert.equal(th.tryAcquire('sync'), false);
    assert.equal(th.tryAcquire('hang'), true); // independent kind
    t += 5 * 60_000;
    assert.equal(th.tryAcquire('sync'), true);
  });

  it('caps the total per hour', () => {
    let t = 0;
    const th = createMetricThrottle(() => t);
    let sent = 0;
    for (let i = 0; i < 200; i++) {
      t += 61_000; // above every per-kind interval except boot
      if (th.tryAcquire('hang')) sent++;
      if (t > 59 * 60_000) break;
    }
    assert.equal(sent, MAX_METRICS_PER_HOUR);
  });
});

describe('hang detector', () => {
  it('reports only a timer that fires more than 2s late', () => {
    assert.equal(measureTimerDrift(1000, 1600), 0);
    assert.equal(measureTimerDrift(1000, 3000), 0);
    assert.equal(measureTimerDrift(1000, 3500), 2500);
  });
  it('clamps the message to the server limit', () => {
    assert.equal(clampMessage('x'.repeat(MAX_MESSAGE_LENGTH + 50))?.length, MAX_MESSAGE_LENGTH);
    assert.equal(clampMessage(undefined), undefined);
  });
});
