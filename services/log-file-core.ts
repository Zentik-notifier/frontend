/**
 * Pure helpers for the on-disk log file. The file stays a valid JSON array so
 * every existing reader (log viewer, export, NSE-compatible tooling) keeps
 * working, but new entries are appended in place instead of re-serialising the
 * whole file:
 *
 *   [\n{entry},\n{entry}\n]
 */

export const LOG_FILE_TAIL = '\n]';
export const LOG_FILE_TAIL_BYTES = 2;

export interface TimedLog {
  timestamp: number;
}

export function serializeEntries(entries: readonly unknown[]): string {
  return entries.map((entry) => JSON.stringify(entry)).join(',\n');
}

/** Whole-file content for a fresh or rewritten file. */
export function buildFileContent(entries: readonly unknown[]): string {
  if (entries.length === 0) return '[]';
  return `[\n${serializeEntries(entries)}${LOG_FILE_TAIL}`;
}

/** Text written over the closing tail of an existing non-empty file. */
export function buildAppendChunk(entries: readonly unknown[]): string {
  return `,\n${serializeEntries(entries)}${LOG_FILE_TAIL}`;
}

/** An in-place append is only safe when the file still ends with our own tail. */
export function canAppendInPlace(tail: string, size: number): boolean {
  return size > '[\n'.length + LOG_FILE_TAIL_BYTES && tail === LOG_FILE_TAIL;
}

/** Retention by age, then by count; keeps the newest entries. */
export function trimLogs<T extends TimedLog>(
  logs: readonly T[],
  now: number,
  retentionMs: number,
  maxEntries: number
): T[] {
  const cutoff = now - retentionMs;
  const recent = logs.filter((log) => log.timestamp > cutoff);
  return recent.length > maxEntries ? recent.slice(recent.length - maxEntries) : recent;
}

/** Trim is rare: only when the file grew past the soft cap. */
export function needsTrim(fileSize: number, maxBytes: number): boolean {
  return fileSize > maxBytes;
}

/** Console output below warn is dropped in production builds. */
export function shouldEmitToConsole(level: 'debug' | 'info' | 'warn' | 'error', isDev: boolean): boolean {
  return isDev || level === 'warn' || level === 'error';
}

export interface ParsedLogs<T> {
  logs: T[];
  /** true when the file was damaged and only a prefix of complete entries was kept */
  salvaged: boolean;
}

/**
 * Parses a log file. A file cut short by a killed process is truncated back to its last
 * complete entry instead of being discarded. Unrecoverable content yields an empty list.
 */
export function parseLogContent<T>(content: string | null | undefined): ParsedLogs<T> {
  if (!content) return { logs: [], salvaged: false };
  try {
    const parsed = JSON.parse(content);
    return { logs: Array.isArray(parsed) ? (parsed as T[]) : [], salvaged: false };
  } catch {
    let pos = content.length;
    for (let attempt = 0; attempt < 200; attempt++) {
      pos = content.lastIndexOf('},', pos - 1);
      if (pos < 0) break;
      try {
        const parsed = JSON.parse(`${content.slice(0, pos + 1)}]`);
        if (Array.isArray(parsed)) return { logs: parsed as T[], salvaged: true };
      } catch {
        // keep walking back to an earlier entry boundary
      }
    }
    return { logs: [], salvaged: true };
  }
}

/** Entries whose write failed go back in front of newer ones; the oldest drop past the cap. */
export function requeueFailed<T>(failed: readonly T[], newer: readonly T[], maxBuffered: number): T[] {
  const all = [...failed, ...newer];
  return all.length > maxBuffered ? all.slice(all.length - maxBuffered) : all;
}
