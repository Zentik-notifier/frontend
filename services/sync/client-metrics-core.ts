/** Pure helpers for client telemetry (#1082): throttling and hang detection. */

export type ClientMetricKind = 'sync' | 'hang' | 'crash' | 'boot';

export interface ClientMetric {
  kind: ClientMetricKind;
  durationMs?: number;
  payloadBytes?: number;
  itemCount?: number;
  message?: string;
}

// The server allows 60 reports per device per hour; stay far below that.
export const METRIC_MIN_INTERVAL_MS: Record<ClientMetricKind, number> = {
  sync: 5 * 60 * 1000,
  hang: 60 * 1000,
  crash: 60 * 1000,
  boot: 60 * 60 * 1000,
};
export const MAX_METRICS_PER_HOUR = 20;
export const MAX_MESSAGE_LENGTH = 2000;

export function createMetricThrottle(now: () => number = Date.now) {
  const lastSent = new Map<ClientMetricKind, number>();
  let windowStart = 0;
  let windowCount = 0;

  return {
    /** Returns true (and records the send) when a metric of this kind may be sent now. */
    tryAcquire(kind: ClientMetricKind): boolean {
      const t = now();
      const last = lastSent.get(kind);
      if (last !== undefined && t - last < METRIC_MIN_INTERVAL_MS[kind]) return false;
      if (t - windowStart >= 60 * 60 * 1000) {
        windowStart = t;
        windowCount = 0;
      }
      if (windowCount >= MAX_METRICS_PER_HOUR) return false;
      windowCount++;
      lastSent.set(kind, t);
      return true;
    },
  };
}

export function clampMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;
  return message.length > MAX_MESSAGE_LENGTH ? message.slice(0, MAX_MESSAGE_LENGTH) : message;
}

export const HANG_TICK_MS = 500;
export const HANG_THRESHOLD_MS = 2000;

/**
 * Detects a blocked JS thread: a timer scheduled every `tickMs` that fires more than
 * `thresholdMs` late means the thread was busy for that long. Returns the overrun, or 0.
 */
export function measureTimerDrift(
  expectedAtMs: number,
  firedAtMs: number,
  thresholdMs = HANG_THRESHOLD_MS
): number {
  const drift = firedAtMs - expectedAtMs;
  return drift > thresholdMs ? drift : 0;
}
