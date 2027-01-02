/**
 * What the widget says after its mic was used, and what its Undo hands back.
 * Pure: components/nutrition/FoodGlance.tsx does the work.
 *
 * Said into the widget, food goes into the diary with no review card (there is no
 * room for one): the server writes it, the same as "Just log it" in the food box.
 * So the message names the food, and Undo stands beside it. What the server does
 * not log (a question, a number that looks off) opens in the app with the words.
 */
import type { AutoLogSkipped, ParseMealResult } from '@/lib/dietData';
import { localIso, type WidgetFuel, type WidgetMacros, type WidgetNote } from '@/lib/widgetData';
import { tr } from './i18n.ts';

/** The rows to take off, and what they counted for in today's numbers. */
export interface FoodUndo extends WidgetMacros { ids: string[] }

export const ADDED_SECONDS = 60;
/** Not longer than the app keeps the words (lib/pendingParse PENDING_PARSE_MAX_AGE_MS). */
export const ASK_SECONDS = 110;
export const FAILED_SECONDS = 30;

export const failedNote = (text: string, sub: string, nowMs: number): WidgetNote =>
  ({ kind: 'failed', text, sub, until: nowMs / 1000 + FAILED_SECONDS });

/** Why a clip gave no words (lib/voiceInput TranscribeOutcome), in widget size. */
export function heardNothing(kind: string, nowMs: number): WidgetNote {
  switch (kind) {
    case 'nothing_heard': return failedNote(tr("I didn't catch that"), tr('Tap the mic to try again'), nowMs);
    case 'offline': return failedNote(tr('No connection'), tr('Try again in a moment'), nowMs);
    case 'signed_out': return failedNote(tr('You are signed out'), tr('Tap to sign in'), nowMs);
    case 'rate_limited':
    case 'busy': return failedNote(tr('Voice is busy'), tr('Try again later, or type it'), nowMs);
    default: return failedNote(tr('That did not work'), tr('Tap to type it'), nowMs);
  }
}

const title = (names: string[]) => {
  const list = names.map((n) => n.trim()).filter(Boolean);
  const s = list.length > 3 ? tr('{join} and {n} more', { join: list.slice(0, 2).join(', '), n: list.length - 2 }) : list.join(', ');
  return s ? s[0].toUpperCase() + s.slice(1) : tr('Your food');
};

const WEEKDAYS = [tr('Sunday'), tr('Monday'), tr('Tuesday'), tr('Wednesday'), tr('Thursday'), tr('Friday'), tr('Saturday')];

export interface VoiceAnswer {
  note: WidgetNote;
  /** The app opens with the words: they are not in the diary. */
  keepWords: boolean;
}

/** The parse's answer, in widget size. `day` is the diary day it was sent for. */
export function voiceAnswer(res: ParseMealResult, day: Date, now: Date): VoiceAnswer {
  const nowMs = now.getTime();
  const ask = (text: string, sub: string): VoiceAnswer =>
    ({ note: { kind: 'ask', text, sub, until: nowMs / 1000 + ASK_SECONDS }, keepWords: true });
  switch (res.kind) {
    case 'parsed': {
      const { items } = res.meal;
      if (!res.logged) {
        const why: Partial<Record<AutoLogSkipped, string>> = { implausible: tr('One number looks off') };
        return ask(why[res.autoLogSkipped ?? 'declined'] ?? tr('Check it first'), tr('Tap to see it and add it'));
      }
      const isToday = localIso(day) === localIso(now);
      const sum = (pick: (i: (typeof items)[number]) => number) => Math.round(items.reduce((t, i) => t + (pick(i) || 0), 0));
      const kcal = sum((i) => i.kcal);
      const undo: FoodUndo = {
        ids: res.logged.sections.flatMap((s) => s.entryIds),
        // Another day's food is not in the number on the widget.
        ...(isToday
          ? { kcal, protein: sum((i) => i.protein_g), carb: sum((i) => i.carb_g), fat: sum((i) => i.fat_g) }
          : { kcal: 0, protein: 0, carb: 0, fat: 0 }),
      };
      return {
        note: {
          kind: 'added', text: title(items.map((i) => i.food_name)),
          sub: isToday ? tr('+{kcal} kcal', { kcal }) : tr('{kcal} kcal for {x}', { kcal, x: WEEKDAYS[day.getDay()] }),
          undo: JSON.stringify(undo), until: nowMs / 1000 + ADDED_SECONDS,
        },
        keepWords: false,
      };
    }
    case 'declined': return ask(tr('I have a question'), tr('Tap to answer it'));
    case 'create': return ask(tr('Save this food?'), tr('Tap to check it'));
    case 'cap': return { note: failedNote(res.scope === 'pro' ? tr('This needs Pro') : tr('Free logs used up'), tr('Tap to open the app'), nowMs), keepWords: false };
    // The server may still be writing it, so the words are not sent again here: that could log
    // them twice. They are on the list of sends (lib/autoLog addPending): Nutrition looks in the
    // diary, and shows the words with a Retry when they never arrived.
    case 'sent':
    case 'error': return { note: failedNote(tr('Not sure it went in'), tr('Tap to check your log'), nowMs), keepWords: false };
  }
}

export interface PressDeps<P extends { id: string; kind: string; at: number }> {
  pending(): P[];
  /** Writes the diary; true when it changed. Throws when it could not. */
  handle(press: P): Promise<boolean>;
  /** The numbers on the widget become the diary's, plus the taps that still wait. */
  totals(waiting: P[]): Promise<void>;
  ack(id: string): void;
  failed(press: P): void;
  /** The connection was lost, so nobody knows yet (lib/netRetry isDropped). */
  dropped(detail: string): boolean;
}

/** The diary's numbers of `today`, less each Undo that is not in it yet (no internet). */
export function withWaiting(eaten: WidgetMacros, waiting: { kind: string; payload: string; at: number }[], today: string): WidgetMacros {
  const sum = { ...eaten };
  for (const p of waiting) {
    if (p.kind !== 'undo' || localIso(new Date(p.at * 1000)) !== today) continue;
    let off: Partial<FoodUndo> | null = null;
    try { off = JSON.parse(p.payload); } catch { /* Not readable: it takes nothing off. */ }
    for (const part of ['kcal', 'protein', 'carb', 'fat'] as const) sum[part] = Math.max(0, sum[part] - (off?.[part] ?? 0));
  }
  return sum;
}

/** The widget's numbers with the food of this note in them. Sent with the note itself: iOS is sure to
 *  redraw the widget only once, right then. The diary's own numbers follow (PressDeps totals). */
export function withAdded(fuel: WidgetFuel | null, note: WidgetNote, today: string): WidgetFuel | null {
  if (!fuel || note.kind !== 'added' || !note.undo) return null;
  const food = JSON.parse(note.undo) as FoodUndo;
  // Numbers of a day before: a new day starts at zero.
  const old = fuel.day === today ? fuel.eaten : { kcal: 0, protein: 0, carb: 0, fat: 0 };
  return {
    ...fuel, day: today,
    eaten: { kcal: old.kcal + food.kcal, protein: old.protein + food.protein, carb: old.carb + food.carb, fat: old.fat + food.fat },
  };
}

/** A tap made with no internet waits this long for it. */
export const WAIT_MAX_MS = 24 * 3_600_000;

/**
 * Does the waiting taps one by one, oldest first. A tap leaves the list when it is
 * done. With no internet it stays, the widget keeps counting it, and it goes in the
 * next time: the same id can not log twice. Something said does not wait: the
 * person is told at once. True when the diary changed.
 */
export async function runPresses<P extends { id: string; kind: string; at: number }>(deps: PressDeps<P>, nowMs = () => Date.now()): Promise<boolean> {
  const waiting = new Set<string>();
  // A tap is done once, also when the phone does not take it off the list.
  const done = new Set<string>();
  const left = () => deps.pending().filter((p) => !done.has(p.id));
  let wrote = false;
  for (;;) {
    const press = left().find((p) => !waiting.has(p.id));
    if (!press) return wrote;
    try {
      wrote = (await deps.handle(press)) || wrote;
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      if (press.kind !== 'voice' && deps.dropped(detail) && nowMs() - press.at * 1000 < WAIT_MAX_MS) {
        waiting.add(press.id);
        continue;
      }
      deps.failed(press);
    }
    // Before the last one leaves the list, so no screen writes older numbers in between.
    done.add(press.id);
    const others = left();
    if (others.every((p) => waiting.has(p.id))) await deps.totals(others).catch(() => {});
    deps.ack(press.id);
  }
}
