import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  bucketIconQueueKey,
  clampSelection,
  containRect,
  iconStateAfterUpload,
  initialSelection,
  isBucketIconStale,
  resizeFromHandle,
  resolveIconToSend,
  selectionToImageCrop,
} from '../utils/bucket-icon-core';

const BOX = { width: 300, height: 300 };

describe('resolveIconToSend', () => {
  it('sends the uploaded attachment, not the prefilled current icon', () => {
    assert.equal(resolveIconToSend('https://api/attachments/new.png', 'https://api/attachments/old.png'), 'https://api/attachments/new.png');
  });
  it('falls back to the typed/current url when nothing was uploaded', () => {
    assert.equal(resolveIconToSend(undefined, ' https://x/i.png '), 'https://x/i.png');
  });
});

describe('containRect', () => {
  it('letterboxes a wide image', () => {
    assert.deepEqual(containRect(BOX, { width: 600, height: 300 }), { x: 0, y: 75, width: 300, height: 150 });
  });
  it('pillarboxes a tall image', () => {
    assert.deepEqual(containRect(BOX, { width: 300, height: 600 }), { x: 75, y: 0, width: 150, height: 300 });
  });
});

describe('selectionToImageCrop', () => {
  it('uses one uniform scale and the letterbox offset for a non-square image', () => {
    // 600x300 image drawn at (0,75) 300x150. Full-height selection = 150 preview px = 300 image px.
    const sel = initialSelection(containRect(BOX, { width: 600, height: 300 }));
    assert.deepEqual(sel, { x: 0, y: 75, size: 150 });
    assert.deepEqual(selectionToImageCrop(sel, BOX, { width: 600, height: 300 }), {
      originX: 0, originY: 0, width: 300, height: 300,
    });
  });
  it('offsets inside the drawn image, not the box', () => {
    const crop = selectionToImageCrop({ x: 150, y: 100, size: 50 }, BOX, { width: 600, height: 300 });
    assert.deepEqual(crop, { originX: 300, originY: 50, width: 100, height: 100 });
  });
  it('stays square and inside the image', () => {
    const crop = selectionToImageCrop({ x: 0, y: 75, size: 300 }, BOX, { width: 600, height: 300 });
    assert.ok(crop.width === crop.height && crop.originX + crop.width <= 600 && crop.originY + crop.height <= 300);
  });
});

describe('resizeFromHandle', () => {
  const bounds = { x: 0, y: 0, width: 300, height: 300 };
  const base = { x: 100, y: 100, size: 100 };
  it('is a pure function of the grant-time base: the same gesture twice gives the same result', () => {
    const once = resizeFromHandle(base, 'br', 20, 20, bounds, 40);
    const again = resizeFromHandle(base, 'br', 20, 20, bounds, 40);
    assert.deepEqual(once, again);
    assert.deepEqual(once, { x: 100, y: 100, size: 120 });
  });
  it('does not run away when fed the cumulative dx a second time', () => {
    // Old code re-applied cumulative dx to the already-grown selection.
    const first = resizeFromHandle(base, 'br', 10, 10, bounds, 40);
    const second = resizeFromHandle(base, 'br', 10, 10, bounds, 40);
    assert.equal(second.size, first.size);
    assert.equal(first.size, 110);
  });
  it('keeps the opposite corner fixed for tl', () => {
    const r = resizeFromHandle(base, 'tl', -30, -30, bounds, 40);
    assert.deepEqual(r, { x: 70, y: 70, size: 130 });
  });
  it('keeps the anchor for tr and bl', () => {
    assert.deepEqual(resizeFromHandle(base, 'tr', 20, -20, bounds, 40), { x: 100, y: 80, size: 120 });
    assert.deepEqual(resizeFromHandle(base, 'bl', -20, 20, bounds, 40), { x: 80, y: 100, size: 120 });
  });
  it('respects the minimum and the image bounds', () => {
    assert.equal(resizeFromHandle(base, 'br', -500, -500, bounds, 40).size, 40);
    assert.equal(resizeFromHandle(base, 'br', 500, 500, bounds, 40).size, 200);
  });
  it('is confined to the drawn image of a letterboxed preview', () => {
    const wide = { x: 0, y: 75, width: 300, height: 150 };
    const r = resizeFromHandle({ x: 0, y: 75, size: 100 }, 'br', 400, 400, wide, 40);
    assert.deepEqual(r, { x: 0, y: 75, size: 150 });
  });
});

describe('clampSelection', () => {
  it('drags within bounds', () => {
    assert.deepEqual(clampSelection({ x: 250, y: -10, size: 100 }, { x: 0, y: 0, width: 300, height: 300 }, 40), { x: 200, y: 0, size: 100 });
  });
});

describe('bucket icon cache identity', () => {
  it('a file with no recorded url is stale (survives restarts only if proven)', () => {
    assert.equal(isBucketIconStale(undefined, 'https://a/1.png'), true);
  });
  it('a different persisted url is stale, the same is fresh', () => {
    assert.equal(isBucketIconStale('https://a/1.png', 'https://a/2.png'), true);
    assert.equal(isBucketIconStale('https://a/1.png', 'https://a/1.png'), false);
  });
  it('no current url never invalidates', () => {
    assert.equal(isBucketIconStale('https://a/1.png', undefined), false);
  });
  it('queue key differs per url for one bucket and is equal for the same url', () => {
    assert.notEqual(bucketIconQueueKey('b1', 'u1'), bucketIconQueueKey('b1', 'u2'));
    assert.equal(bucketIconQueueKey('b1', 'u1'), bucketIconQueueKey('b1', 'u1'));
  });
});

describe('iconStateAfterUpload', () => {
  it('both the shown icon and the value sent as `icon` are the uploaded attachment', () => {
    assert.deepEqual(iconStateAfterUpload('https://api/a/new.png'), { icon: 'https://api/a/new.png', sourceUrl: 'https://api/a/new.png' });
  });
});
