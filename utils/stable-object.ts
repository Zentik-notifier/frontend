/**
 * Referential stability helpers.
 *
 * Hooks such as `usePushNotifications` return a fresh object (with fresh closures) on every render,
 * which defeats any `useMemo` that lists them as a dependency and re-renders every context consumer.
 * `createObjectStabilizer` returns the SAME object while its data members are unchanged; function
 * members are replaced by wrappers that always call the latest implementation, so nothing is stale.
 */

type AnyFn = (...args: any[]) => any;

export function createObjectStabilizer<T extends object>() {
  const latest: Record<string, unknown> = {};
  const wrappers = new Map<string, AnyFn>();
  let previous: T | null = null;
  let previousData: Record<string, unknown> | null = null;

  return function stabilize(next: T): T {
    const data: Record<string, unknown> = {};
    for (const key of Object.keys(next)) {
      const value = (next as Record<string, unknown>)[key];
      latest[key] = value;
      if (typeof value === 'function') {
        if (!wrappers.has(key)) {
          wrappers.set(key, (...args: any[]) => (latest[key] as AnyFn)(...args));
        }
      } else {
        data[key] = value;
      }
    }

    if (previous && previousData && sameData(previousData, data) && sameKeys(previous, next)) {
      return previous;
    }

    const result: Record<string, unknown> = {};
    for (const key of Object.keys(next)) {
      result[key] = typeof (next as Record<string, unknown>)[key] === 'function'
        ? wrappers.get(key)
        : data[key];
    }
    previous = result as T;
    previousData = data;
    return previous;
  };
}

function sameKeys(a: object, b: object): boolean {
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return ak.length === bk.length && ak.every((k) => k in b);
}

function sameData(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ak = Object.keys(a);
  if (ak.length !== Object.keys(b).length) return false;
  return ak.every((k) => Object.is(a[k], b[k]));
}
