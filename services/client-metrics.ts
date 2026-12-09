import { apolloClient } from '@/config/apollo-client';
import { ReportClientMetricsDocument } from '@/generated/gql-operations-generated';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';
import {
  clampMessage,
  createMetricThrottle,
  HANG_TICK_MS,
  measureTimerDrift,
  type ClientMetric,
} from './sync/client-metrics-core';
import { isUnknownFieldError } from './sync/notifications-sync-core';

/**
 * Fire-and-forget client telemetry (#1082). Never awaited by callers, throttled, and silent when
 * the server is older and does not know `reportClientMetrics`. No third-party crash SDK.
 */
const throttle = createMetricThrottle();
let unsupportedByServer = false;
const processStartedAt = Date.now();

export function reportClientMetric(metric: ClientMetric): void {
  if (unsupportedByServer || !apolloClient) return;
  if (!throttle.tryAcquire(metric.kind)) return;

  const input = {
    kind: metric.kind,
    durationMs: metric.durationMs !== undefined ? Math.round(metric.durationMs) : undefined,
    payloadBytes: metric.payloadBytes,
    itemCount: metric.itemCount,
    message: clampMessage(metric.message),
    appVersion: Constants.expoConfig?.version,
    platform: Platform.OS,
  };

  apolloClient
    .mutate({ mutation: ReportClientMetricsDocument, variables: { input }, fetchPolicy: 'no-cache' })
    .catch((error: unknown) => {
      if (isUnknownFieldError(error)) unsupportedByServer = true;
      // Any other failure (offline, 401, rate limit) is ignored on purpose.
    });
}

let hangDetectorStarted = false;

/** Starts a drift timer; a tick fired > 2s late is reported as a `hang` (JS thread blocked). */
export function startHangDetector(): void {
  if (hangDetectorStarted || Platform.OS === 'web') return;
  hangDetectorStarted = true;

  let expected = Date.now() + HANG_TICK_MS;
  let lastTickForeground = AppState.currentState === 'active';
  setInterval(() => {
    const fired = Date.now();
    const overrun = measureTimerDrift(expected, fired);
    expected = fired + HANG_TICK_MS;
    // A backgrounded app is suspended by the OS, which looks like a hang. The first tick after
    // resume is late by the whole suspension, so only ticks that start and end in foreground count.
    const foreground = AppState.currentState === 'active';
    const wasForeground = lastTickForeground;
    lastTickForeground = foreground;
    if (overrun > 0 && foreground && wasForeground) {
      reportClientMetric({ kind: 'hang', durationMs: overrun, message: 'js-thread-blocked' });
    }
  }, HANG_TICK_MS);
}

/** Reports time from process start to the first rendered screen. Call once, when the UI is ready. */
export function reportBootTiming(): void {
  reportClientMetric({ kind: 'boot', durationMs: Date.now() - processStartedAt });
}
