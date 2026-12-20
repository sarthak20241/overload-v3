/**
 * The TODAY card's yoga line. A session day: "+ Add a 5 min yoga warm-up". A
 * rest day: "+ Do a 5 min yoga flow", by itself. This file: when it is on, when it
 * stays on by itself, and when it goes away. Days are the phone's own
 * ('YYYY-MM-DD'). Who sees it at all: people who named yoga (lib/namedActivities).
 *
 * Pure. Covered by lib/yogaOffer.test.ts; kept on the phone by lib/warmupStore.
 */
export interface YogaOffer {
  /** The day it was switched on for. */
  day: string | null;
  /** Days it was switched on. At TAPS_TO_KEEP it stays on. */
  taps: number;
  always: boolean;
  /** The first day the line was seen with no tap since. */
  since: string | null;
  /** Days it was seen since then. */
  seen: number;
  lastSeen: string | null;
  /** The last day the flow was done by itself, on a rest day. Absent on older phones. */
  flow?: string | null;
}

export const NEW_OFFER: YogaOffer = { day: null, taps: 0, always: false, since: null, seen: 0, lastSeen: null };

export const TAPS_TO_KEEP = 3;
/** Ignored for three weeks, and on enough days to have really been seen. */
export const IGNORED_DAYS = 21;
export const IGNORED_SEEN = 6;

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export const yogaOn = (o: YogaOffer, today: string): boolean => o.always || o.day === today;

/** Is the line on the card? A person who keeps it on always sees it, to turn it off. */
export const showYogaLine = (o: YogaOffer, today: string): boolean =>
  yogaOn(o, today) || !o.since || daysBetween(o.since, today) < IGNORED_DAYS || o.seen < IGNORED_SEEN;

/** A tap on the line: on for today, or off again. Off for someone who keeps it on ends that too. */
export function tapYoga(o: YogaOffer, today: string): YogaOffer {
  const fresh = { since: today, seen: 0, lastSeen: today };
  if (yogaOn(o, today)) return { ...fresh, day: null, always: false, taps: o.always ? 0 : Math.max(0, o.taps - 1) };
  const taps = o.taps + 1;
  return { ...fresh, day: today, taps, always: taps >= TAPS_TO_KEEP };
}

/** Was the rest-day flow done today? */
export const flowDone = (o: YogaOffer, today: string): boolean => o.flow === today;

/** The rest-day line was tapped, and the flow was done or closed early. A tap is interest: the three weeks start again. */
export const tapFlow = (o: YogaOffer, today: string, done: boolean): YogaOffer =>
  ({ ...o, since: today, seen: 0, lastSeen: today, flow: done ? today : o.flow });

/** The line was on screen today. The same object when today is already counted, or it is on. */
export function seeYoga(o: YogaOffer, today: string): YogaOffer {
  if (o.lastSeen === today || yogaOn(o, today)) return o;
  return { ...o, since: o.since ?? today, seen: o.seen + 1, lastSeen: today };
}

/**
 * What the line offers, and what a tap on it does. Only yoga on a session day is
 * a switch on the line itself, because it starts nothing. `waiting`: the cardio
 * goal is not known yet, so there is no line whose words could change.
 */
export function lineOffer(o: { yoga: boolean; cardio: boolean; rest: boolean; waiting: boolean }): {
  what: 'both' | 'yoga' | 'cardio';
  tap: 'sheet' | 'switch' | 'cardio';
} | null {
  if (o.waiting || (!o.yoga && !o.cardio)) return null;
  if (!o.yoga) return { what: 'cardio', tap: 'cardio' };
  return { what: o.cardio ? 'both' : 'yoga', tap: o.cardio || o.rest ? 'sheet' : 'switch' };
}
