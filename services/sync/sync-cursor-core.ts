import type { SyncCursor } from './notifications-sync-core';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<string[]>;
}

/** Every key this store owns starts with this prefix, so one pass can wipe them all. */
export const SYNC_KEY_PREFIX = 'notifications-sync-';
const CURSOR_PREFIX = `${SYNC_KEY_PREFIX}cursor:`;
const LOCAL_NOTIFIED_KEY = `${SYNC_KEY_PREFIX}local-notified`;

/** A cursor belongs to one server and one user: either changing makes it meaningless. */
export function cursorKey(serverUrl: string, userId: string): string {
  return `${CURSOR_PREFIX}${serverUrl}|${userId}`;
}

export function createSyncCursorStore(storage: KeyValueStorage) {
  return {
    async load(serverUrl: string, userId: string): Promise<SyncCursor | null> {
      try {
        const raw = await storage.getItem(cursorKey(serverUrl, userId));
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<SyncCursor>;
        if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string') return null;
        return { createdAt: parsed.createdAt, id: parsed.id };
      } catch {
        return null;
      }
    },
    async save(serverUrl: string, userId: string, cursor: SyncCursor): Promise<void> {
      await storage.setItem(cursorKey(serverUrl, userId), JSON.stringify(cursor));
    },
    /** Local reset (DB wipe, import, cache clear, logout): the stored copy no longer exists. */
    async clearAll(): Promise<void> {
      const keys = (await storage.getAllKeys()).filter((k) => k.startsWith(SYNC_KEY_PREFIX));
      for (const key of keys) await storage.removeItem(key);
    },
    /** Background local-notification marker. NOT the server ack: kept apart so one cannot suppress the other. */
    getLocallyNotifiedId: () => storage.getItem(LOCAL_NOTIFIED_KEY),
    setLocallyNotifiedId: (id: string) => storage.setItem(LOCAL_NOTIFIED_KEY, id),
  };
}

/** Remembers a per-server capability; a different server URL forgets the answer. */
export function createPerServerFlag(initial: boolean) {
  let serverUrl: string | null = null;
  let value = initial;
  return {
    get(currentServerUrl: string): boolean {
      if (serverUrl !== currentServerUrl) {
        serverUrl = currentServerUrl;
        value = initial;
      }
      return value;
    },
    set(currentServerUrl: string, next: boolean): void {
      serverUrl = currentServerUrl;
      value = next;
    },
  };
}
