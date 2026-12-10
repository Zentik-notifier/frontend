/**
 * Pure helpers for the bucket icon editor and the bucket icon cache.
 * No React Native imports: covered by node:test (tests/bucket-icon-core.test.ts).
 */

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SquareSelection {
  x: number;
  y: number;
  size: number;
}

export type HandleCorner = 'tl' | 'tr' | 'bl' | 'br';

/**
 * The URL a bucket must send as `icon` after the editor produced an upload.
 * The uploaded attachment always wins: the URL the editor was prefilled with
 * (the CURRENT icon) is not a source for the new one, or the backend sees no change.
 */
export function resolveIconToSend(uploadedUrl: string | undefined, fallbackUrl: string): string {
  const uploaded = uploadedUrl?.trim();
  return uploaded ? uploaded : fallbackUrl.trim();
}

/** What the bucket form stores after the editor uploaded a new icon. */
export function iconStateAfterUpload(uploadedUrl: string): { icon: string; sourceUrl: string } {
  return { icon: uploadedUrl, sourceUrl: uploadedUrl };
}

/** Where an image of `image` size is drawn inside `box` with resizeMode "contain" (letterboxed, centred). */
export function containRect(box: Size, image: Size): Rect {
  if (image.width <= 0 || image.height <= 0) {
    return { x: 0, y: 0, width: box.width, height: box.height };
  }
  const scale = Math.min(box.width / image.width, box.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

/** Largest square at the top-left of the drawn image, the editor's initial selection. */
export function initialSelection(bounds: Rect): SquareSelection {
  return { x: bounds.x, y: bounds.y, size: Math.min(bounds.width, bounds.height) };
}

/** Keep a selection of fixed size inside `bounds` (drag and pinch). */
export function clampSelection(sel: SquareSelection, bounds: Rect, minSize: number): SquareSelection {
  const maxSize = Math.min(bounds.width, bounds.height);
  const size = Math.max(Math.min(minSize, maxSize), Math.min(maxSize, sel.size));
  const x = Math.min(Math.max(bounds.x, sel.x), bounds.x + bounds.width - size);
  const y = Math.min(Math.max(bounds.y, sel.y), bounds.y + bounds.height - size);
  return { x, y, size };
}

/**
 * Resize from a corner handle. `base` is the selection captured when the gesture was
 * granted and (dx, dy) the cumulative gesture displacement: the result is a pure function
 * of those two, never of the previous move's output. The opposite corner is the anchor.
 */
export function resizeFromHandle(
  base: SquareSelection,
  corner: HandleCorner,
  dx: number,
  dy: number,
  bounds: Rect,
  minSize: number,
): SquareSelection {
  const right = corner === 'tr' || corner === 'br';
  const bottom = corner === 'bl' || corner === 'br';
  const anchorX = right ? base.x : base.x + base.size;
  const anchorY = bottom ? base.y : base.y + base.size;

  // Outward displacement along the diagonal, averaged so both axes contribute.
  const outward = ((right ? dx : -dx) + (bottom ? dy : -dy)) / 2;

  const room = Math.min(
    right ? bounds.x + bounds.width - anchorX : anchorX - bounds.x,
    bottom ? bounds.y + bounds.height - anchorY : anchorY - bounds.y,
  );
  const size = Math.max(Math.min(minSize, room), Math.min(room, base.size + outward));

  return { x: right ? anchorX : anchorX - size, y: bottom ? anchorY : anchorY - size, size };
}

export interface CropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/**
 * Map a preview-space selection to image pixels: ONE uniform scale (the image is drawn
 * with "contain") after removing the letterbox offset, clamped to the image.
 */
export function selectionToImageCrop(sel: SquareSelection, box: Size, image: Size): CropRect {
  const drawn = containRect(box, image);
  const scale = image.width / drawn.width;
  const originX = Math.min(Math.max(0, Math.floor((sel.x - drawn.x) * scale)), image.width - 1);
  const originY = Math.min(Math.max(0, Math.floor((sel.y - drawn.y) * scale)), image.height - 1);
  const side = Math.max(
    1,
    Math.min(Math.round(sel.size * scale), image.width - originX, image.height - originY),
  );
  return { originX, originY, width: side, height: side };
}

/**
 * The cached file is named by bucket id (native readers depend on that), so the URL it was
 * downloaded from is persisted beside it. A file with no recorded URL is stale: we cannot
 * prove it matches.
 */
export function isBucketIconStale(persistedUrl: string | undefined, currentUrl: string | undefined): boolean {
  if (!currentUrl) return false;
  return persistedUrl !== currentUrl;
}

/** Queue identity: the same bucket with a NEW url is new work, the same url is a duplicate. */
export function bucketIconQueueKey(bucketId: string, iconUrl: string): string {
  return `BUCKET_ICON::${bucketId}::bucket-icon::${iconUrl}`;
}
