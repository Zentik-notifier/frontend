/**
 * Rows per queued DB operation when the native build has no `executeBatch`. Each row is then
 * its own bridge call (own connection, lock and journal fsync), so a 200-row page held the
 * single DB queue for the whole page and every list read waited behind it.
 */
export const FALLBACK_WRITE_CHUNK = 25;

/** One chunk with a native batch (one transaction is cheap); small chunks without one. */
export function splitForWrite<T>(
  items: readonly T[],
  nativeBatch: boolean,
  chunkSize: number = FALLBACK_WRITE_CHUNK
): T[][] {
  if (items.length === 0) return [];
  const size = nativeBatch ? items.length : Math.max(1, chunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * Writes `items` one chunk at a time, each through `writeChunk` (which must enqueue its own DB
 * operation), so operations queued meanwhile run between chunks. Stops at the first failure.
 */
export async function writeInChunks<T>(
  items: readonly T[],
  nativeBatch: boolean,
  writeChunk: (chunk: T[]) => Promise<void>,
  chunkSize: number = FALLBACK_WRITE_CHUNK
): Promise<void> {
  for (const chunk of splitForWrite(items, nativeBatch, chunkSize)) {
    await writeChunk(chunk);
  }
}
