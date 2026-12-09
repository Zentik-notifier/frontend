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
let hangTimer: ReturnType<typeof setInterval> | null = null;

function runHangTimer(): void {
  if (hangTimer) return;
  let expected = Date.now() + HANG_TICK_MS;
  hangTimer = setInterval(() => {
    const fired = Date.now();
    const overrun = measureTimerDrift(expected, fired);
    expected = fired + HANG_TICK_MS;
    if (overrun > 0) {
      reportClientMetric({ kind: 'hang', durationMs: overrun, message: 'js-thread-blocked' });
    }
  }, HANG_TICK_MS);
}

function stopHangTimer(): void {
  if (!hangTimer) return;
  clearInterval(hangTimer);
  hangTimer = null;
}

/**
 * Drift timer; a tick fired > 2s late is reported as a `hang` (JS thread blocked). Runs only in the
 * foreground: it is stopped in background (no 500 ms wakeups burning battery, no suspension
 * mistaken for a hang) and restarted with a fresh baseline on resume.
 */
export function startHangDetector(): void {
  if (hangDetectorStarted || Platform.OS === 'web') return;
  hangDetectorStarted = true;

  if (AppState.currentState === 'active') runHangTimer();
  AppState.addEventListener('change', (state) => {
    if (state === 'active') runHangTimer();
    else stopHangTimer();
  });
}

/** Reports time from process start to the first rendered screen. Call once, when the UI is ready. */
export function reportBootTiming(): void {
  reportClientMetric({ kind: 'boot', durationMs: Date.now() - processStartedAt });
}
