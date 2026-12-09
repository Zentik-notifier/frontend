import AsyncStorage from '@/utils/async-storage-wrapper';
import { createSyncCursorStore } from './sync-cursor-core';

export const syncCursorStore = createSyncCursorStore(AsyncStorage);

/** Never throws: a failed wipe only costs one extra bounded first sync. */
export async function clearSyncCursors(): Promise<void> {
  try {
    await syncCursorStore.clearAll();
  } catch (error) {
    console.warn('[NotificationsSync] Failed to clear sync cursors:', error);
  }
}
