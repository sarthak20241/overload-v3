/**
 * What the live workout card needs from the workout screen, kept outside the
 * screen: the numbers in the logger and the rest clock live in its local state,
 * and the screen goes away when the workout is minimized. The card
 * (components/workout/WorkoutGlance.tsx) stays.
 *
 * The rest is also written to the phone: iOS ends a waiting app at will, and the
 * card's "+15 s" must then still find the rest it adds to.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CardAction } from '@/lib/glance';
import type { GlanceInputs } from '@/lib/workoutGlance';

export interface CardRest {
  startMs: number;
  seconds: number;
  /** The superset this rest belongs to (the screen's restGroupId). */
  group: number | null;
}

export interface LoggerState {
  /** The set the numbers are for (lib/workoutGlance dueSetKey). For another set they say nothing. */
  setKey: string;
  inputs: GlanceInputs;
  /** Side-by-side or half-logged: only the screen can log it. */
  screenOnly: boolean;
  warmup: boolean;
}

const REST_KEY = 'workout_card_rest_v1';

let logger: LoggerState | null = null;
let rest: CardRest | null = null;
let handler: ((a: CardAction) => void) | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

let written: Promise<unknown> = Promise.resolve();
const writeRest = () => {
  const json = rest && JSON.stringify(rest);
  written = written
    .then(() => (json ? AsyncStorage.setItem(REST_KEY, json) : AsyncStorage.removeItem(REST_KEY)))
    .catch(() => {});
};

export const workoutCardStore = {
  logger: () => logger,
  rest: () => rest,
  setLogger(next: LoggerState | null) {
    if (JSON.stringify(next) === JSON.stringify(logger)) return;
    logger = next;
    changed();
  },
  setRest(next: CardRest | null) {
    if (JSON.stringify(next) === JSON.stringify(rest)) return;
    rest = next;
    writeRest();
    changed();
  },
  /** The open workout screen does the card's actions itself, so both stay the same. */
  setHandler(next: ((a: CardAction) => void) | null) { handler = next; },
  handler: () => handler,
  clear() { workoutCardStore.forget(); changed(); },
  /** Sign-out. Tells nobody: a workout that still runs would draw its card again. */
  forget() { logger = null; rest = null; writeRest(); },
  /** At launch, before the first screen. A rest that is over says nothing now. */
  async hydrate() {
    try {
      const saved = JSON.parse((await AsyncStorage.getItem(REST_KEY)) ?? 'null') as CardRest | null;
      if (!rest && saved && saved.startMs + saved.seconds * 1000 > Date.now()) rest = saved;
    } catch { /* no rest, then */ }
  },
  /** Settles when the last rest is on the phone. */
  flush: () => written,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};
