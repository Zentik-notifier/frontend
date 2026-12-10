/** The cache-item fields the thumbnail queue decides on (a subset of MediaCache's CacheItem). */
export interface ThumbnailItemState {
  localPath?: string;
  localThumbPath?: string;
  generatingThumbnail?: boolean;
  isDownloading?: boolean;
  isPermanentFailure?: boolean;
  isUserDeleted?: boolean;
}

export type ThumbnailRestart = 'restart' | 'drop-missing-source' | 'skip';

/**
 * The item no longer has its media on disk: forget the path and the in-progress flag, so no
 * init re-queues it ("Restarting interrupted thumbnail" for the same file on every launch).
 * Opening the media downloads it again.
 */
export const MISSING_SOURCE_PATCH = {
  localPath: undefined,
  generatingThumbnail: false,
} as const satisfies ThumbnailItemState;

/** A downloaded item with no thumbnail, not busy, not deleted, not failed. */
export function isThumbnailCandidate(item: ThumbnailItemState): boolean {
  return (
    !!item.localPath &&
    !item.localThumbPath &&
    !item.isUserDeleted &&
    !item.isPermanentFailure &&
    !item.isDownloading &&
    !item.generatingThumbnail
  );
}

/** What to do at init with a thumbnail that was marked in progress when the app stopped. */
export function planThumbnailRestart(
  item: ThumbnailItemState,
  sourceExists: (path: string) => boolean
): ThumbnailRestart {
  if (item.localThumbPath || item.isUserDeleted || item.isPermanentFailure) return 'skip';
  if (!item.localPath || !sourceExists(item.localPath)) return 'drop-missing-source';
  return 'restart';
}
