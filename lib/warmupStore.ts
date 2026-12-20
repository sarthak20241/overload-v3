/**
 * What this phone keeps about warm-ups: workouts skipped in a row, and each
 * person's yoga line (lib/yogaOffer). On or off is a workout preference
 * (hooks/usePreferences `warmupBlock`). Read at import, and a new workout
 * waits for that read (warmupStoreRead).
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { todayLocalISO } from '@/lib/programDates';
import { countSkip } from '@/lib/warmup';
import { NEW_OFFER, seeYoga, tapFlow, tapYoga, yogaOn, type YogaOffer } from '@/lib/yogaOffer';

const KEY = 'warmup_v1';

interface Saved {
  /** Workouts in a row with the warm-up skipped, for each person. */
  skips: Record<string, number>;
  yoga: Record<string, YogaOffer>;
}

let saved: Saved = { skips: {}, yoga: {} };
let ready = false;
const listeners = new Set<() => void>();

function set(next: Saved) {
  if (next === saved) return;
  saved = next;
  listeners.forEach((l) => l());
  // Never write before the read: it would lose what is on the phone.
  if (ready) void AsyncStorage.setItem(KEY, JSON.stringify(saved)).catch(() => {});
}

/** Settles once the phone has been read. A new workout waits for it. */
export const warmupStoreRead: Promise<void> = AsyncStorage.getItem(KEY)
  .then((raw) => { if (raw) saved = { ...saved, ...(JSON.parse(raw) as Partial<Saved>) }; })
  .catch(() => {})
  .finally(() => { ready = true; listeners.forEach((l) => l()); });

const who = (userId: string | null | undefined) => userId ?? 'guest';
const offerOf = (userId: string): YogaOffer => ({ ...NEW_OFFER, ...saved.yoga[userId] });
const setOffer = (userId: string, next: YogaOffer) => set({ ...saved, yoga: { ...saved.yoga, [userId]: next } });

/** The yoga line's state, or null until the phone has been read. */
export function useYogaOffer(userId: string | null | undefined): YogaOffer | null {
  const snap = () => (ready && userId ? saved.yoga[userId] ?? NEW_OFFER : null);
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, snap, snap);
}

export const yogaOnToday = (userId: string | null | undefined): boolean => !!userId && yogaOn(offerOf(userId), todayLocalISO());

/** A tap on the line. Returns whether yoga is now on. */
export function toggleYoga(userId: string): boolean {
  setOffer(userId, tapYoga(offerOf(userId), todayLocalISO()));
  return yogaOnToday(userId);
}

export function yogaLineSeen(userId: string): void {
  const now = offerOf(userId);
  const next = seeYoga(now, todayLocalISO());
  if (next !== now) setOffer(userId, next);
}

/** The rest-day flow was closed, done or not. */
export function yogaFlowClosed(userId: string, done: boolean): void {
  setOffer(userId, tapFlow(offerOf(userId), todayLocalISO(), done));
}

/** One more workout whose warm-up was skipped. True = stop opening with it (yoga that stays on ends too). */
export async function warmupSkipped(userId: string | null | undefined): Promise<boolean> {
  // A workout restored at launch can get here before the phone has been read.
  await warmupStoreRead;
  const { skips, stop } = countSkip(saved.skips[who(userId)] ?? 0);
  set({ ...saved, skips: { ...saved.skips, [who(userId)]: skips } });
  if (stop && yogaOnToday(userId)) toggleYoga(userId!);
  return stop;
}

/** A workout was saved with its warm-up done. Not on the Done tap: that one can be undone. */
export async function warmupDone(userId: string | null | undefined): Promise<void> {
  await warmupStoreRead;
  if (saved.skips[who(userId)]) set({ ...saved, skips: { ...saved.skips, [who(userId)]: 0 } });
}
