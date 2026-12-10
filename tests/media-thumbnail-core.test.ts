import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MISSING_SOURCE_PATCH,
  isThumbnailCandidate,
  planThumbnailRestart,
  type ThumbnailItemState,
} from '../services/media-thumbnail-core';

const onDisk = (paths: string[]) => (p: string) => paths.includes(p);

describe('interrupted thumbnail restart', () => {
  it('restarts when the source file is still on disk', () => {
    const item: ThumbnailItemState = { localPath: '/m/a.mp4', generatingThumbnail: true };
    assert.equal(planThumbnailRestart(item, onDisk(['/m/a.mp4'])), 'restart');
  });

  it('drops a thumbnail whose source file is gone instead of re-queueing it', () => {
    const item: ThumbnailItemState = { localPath: '/m/gone.mp4', generatingThumbnail: true };
    assert.equal(planThumbnailRestart(item, onDisk([])), 'drop-missing-source');
  });

  it('a dropped item is never queued again, on any later launch', () => {
    let item: ThumbnailItemState = { localPath: '/m/gone.mp4', generatingThumbnail: true };
    const exists = onDisk([]);
    for (let launch = 0; launch < 3; launch++) {
      // What the service does at each init: restart the interrupted ones, then queue candidates.
      if (item.generatingThumbnail) {
        if (planThumbnailRestart(item, exists) !== 'restart') item = { ...item, ...MISSING_SOURCE_PATCH };
      }
      assert.equal(item.generatingThumbnail, false, `launch ${launch} still marks it generating`);
      assert.equal(isThumbnailCandidate(item), false, `launch ${launch} would queue it again`);
    }
  });

  it('skips items that are done, deleted or failed', () => {
    const exists = onDisk(['/m/a.mp4']);
    assert.equal(planThumbnailRestart({ localPath: '/m/a.mp4', localThumbPath: '/t/a.jpg' }, exists), 'skip');
    assert.equal(planThumbnailRestart({ localPath: '/m/a.mp4', isUserDeleted: true }, exists), 'skip');
    assert.equal(planThumbnailRestart({ localPath: '/m/a.mp4', isPermanentFailure: true }, exists), 'skip');
  });

  it('a downloaded item without a thumbnail is a candidate', () => {
    assert.equal(isThumbnailCandidate({ localPath: '/m/a.mp4' }), true);
    assert.equal(isThumbnailCandidate({ localPath: '/m/a.mp4', isDownloading: true }), false);
    assert.equal(isThumbnailCandidate({ localPath: '/m/a.mp4', generatingThumbnail: true }), false);
  });
});
