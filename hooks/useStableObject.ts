import { useCallback, useRef } from 'react';
import { createObjectStabilizer } from '@/utils/stable-object';

/** Same object while its data members are unchanged; function members always call the latest closure. */
export function useStableObject<T extends object>(value: T): T {
  const stabilizeRef = useRef<ReturnType<typeof createObjectStabilizer<T>> | null>(null);
  if (!stabilizeRef.current) stabilizeRef.current = createObjectStabilizer<T>();
  return stabilizeRef.current(value);
}

/** A function with a permanent identity that always runs the latest closure. */
export function useStableCallback<F extends (...args: any[]) => any>(fn: F): F {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(((...args: Parameters<F>) => ref.current(...args)) as F, []);
}
