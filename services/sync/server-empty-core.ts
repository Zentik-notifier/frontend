import { isUnknownFieldError } from './notifications-sync-core';

export type ServerEmptyResult = 'empty' | 'has' | 'failed';

/** Everything the emptiness check touches, injected so it is testable without RN or Apollo. */
export interface ServerEmptyDeps {
  hasDeviceToken: () => boolean;
  /** User-scoped, needs no device token. Throws an unknown-field error on an older server. */
  userHasNotifications: () => Promise<boolean>;
  /** Device-scoped, one row (`notificationsPage` limit 1). Only called when a device token exists. */
  deviceHasNotifications: () => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  isCancelled: () => boolean;
}

export interface ServerEmptyOptions {
  attempts?: number;
  delayMs?: number;
}

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_DELAY_MS = 1500;

/**
 * Asks the server whether the account has NO notifications at all. A failure is
 * "failed", never "empty". Transient errors (device registration not saved yet, network)
 * are retried a bounded number of times with a growing delay.
 */
export async function checkServerEmpty(
  deps: ServerEmptyDeps,
  { attempts = DEFAULT_ATTEMPTS, delayMs = DEFAULT_DELAY_MS }: ServerEmptyOptions = {}
): Promise<ServerEmptyResult> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return (await deps.userHasNotifications()) ? 'has' : 'empty';
    } catch (error) {
      if (isUnknownFieldError(error)) {
        // Older server: only the device-scoped page can answer, and only with a token.
        if (!deps.hasDeviceToken()) return 'failed';
        try {
          return (await deps.deviceHasNotifications()) ? 'has' : 'empty';
        } catch (fallbackError) {
          if (attempt === attempts || deps.isCancelled()) {
            console.warn('[checkServerEmpty] Server emptiness check failed:', fallbackError);
            return 'failed';
          }
        }
      } else if (attempt === attempts || deps.isCancelled()) {
        console.warn('[checkServerEmpty] Server emptiness check failed:', error);
        return 'failed';
      }
    }
    if (deps.isCancelled()) return 'failed';
    await deps.sleep(delayMs * attempt);
  }
  return 'failed';
}
