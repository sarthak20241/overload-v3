import { useSyncExternalStore } from 'react';
import type { Clock } from '@/lib/clock';

/**
 * Read a running number (lib/clock). The component redraws only when what
 * `read` returns changes, so return a string, a number or a boolean.
 */
export function useClock<T extends string | number | boolean>(clock: Clock, read: (value: number) => T): T {
  const now = () => read(clock.get());
  return useSyncExternalStore(clock.subscribe, now, now);
}
