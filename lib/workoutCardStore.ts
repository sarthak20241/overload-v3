/**
 * What the live workout card needs from the workout screen, kept outside the
 * screen: the numbers in the logger and the rest clock live in its local state,
 * and the screen goes away when the workout is minimized. The card
 * (components/workout/WorkoutGlance.tsx) stays.
 *
 * Both are also written to the phone, which ends a waiting app at will: the card's
 * "+15 s" must then still find the rest it adds to, and "log" the warm-up it logs.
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
const LOGGER_KEY = 'workout_card_logger_v1';

let logger: LoggerState | null = null;
let rest: CardRest | null = null;
let handler: ((a: CardAction) => void) | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

let written: Promise<unknown> = Promise.resolve();
const write = (key: string, value: CardRest | LoggerState | null) => {
  const json = value && JSON.stringify(value);
  written = written
    .then(() => (json ? AsyncStorage.setItem(key, json) : AsyncStorage.removeItem(key)))
    .catch(() => {});
};
const read = async <T>(key: string): Promise<T | null> => {
  try { return JSON.parse((await AsyncStorage.getItem(key)) ?? 'null') as T | null; } catch { return null; }
};

export const workoutCardStore = {
  logger: () => logger,
  rest: () => rest,
  setLogger(next: LoggerState | null) {
    if (JSON.stringify(next) === JSON.stringify(logger)) return;
    logger = next;
    write(LOGGER_KEY, logger);
    changed();
  },
  setRest(next: CardRest | null) {
    if (JSON.stringify(next) === JSON.stringify(rest)) return;
    rest = next;
    write(REST_KEY, rest);
    changed();
  },
  /** The open workout screen does the card's actions itself, so both stay the same. */
  setHandler(next: ((a: CardAction) => void) | null) { handler = next; },
  handler: () => handler,
  clear() { workoutCardStore.forget(); changed(); },
  /** Sign-out. Tells nobody: a workout that still runs would draw its card again. */
  forget() { logger = null; rest = null; write(REST_KEY, null); write(LOGGER_KEY, null); },
  /** At launch, before the first screen. A rest that is over says nothing now. */
  async hydrate() {
    const [r, l] = await Promise.all([read<CardRest>(REST_KEY), read<LoggerState>(LOGGER_KEY)]);
    if (!rest && r && r.startMs + r.seconds * 1000 > Date.now()) rest = r;
    logger ??= l;
  },
  /** Settles when the last change is on the phone. */
  flush: () => written,
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
};
