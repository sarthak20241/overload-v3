/**
 * A running number kept outside React: the workout time, the rest, the
 * stopwatch. In a useState, each tick redraws the whole screen that holds it
 * (the workout screen is the biggest one we have). Here only the small part
 * that shows the number redraws: read it with useClock (hooks/useClock.ts).
 */
export interface Clock {
  get: () => number;
  set: (value: number) => void;
  /** Called after each change. Returns the function that stops it. */
  subscribe: (listener: () => void) => () => void;
}

export function createClock(start = 0): Clock {
  let value = start;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (next === value) return;
      value = next;
      [...listeners].forEach((l) => l());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

/** The rest as the strip shows it. A target of 0 means "no target": it counts up. */
export function restView(seconds: number, target: number) {
  const left = target - seconds;
  const done = target > 0 && left <= 0;
  return {
    done,
    /** 3, 2, 1 in the last three seconds, else 0. */
    lastSeconds: target > 0 && left > 0 && left <= 3 ? left : 0,
    percent: target > 0 ? Math.min(100, Math.round((seconds / target) * 100)) : 0,
    /** What the number says: time left, time over (with a plus), or time so far. */
    shown: target > 0 ? Math.abs(left) : seconds,
  };
}

/** 5:07 as "05:07", 65 minutes as "1:05:00". */
export function clockText(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${two(m)}:${two(s)}`;
}
