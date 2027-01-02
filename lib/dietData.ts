/**
 * Diet data layer — read today's log, search the catalog, and log a food.
 *
 * Read: useTodayNutrition() loads today's meals + meal_entries (RLS-scoped to the
 * Clerk user), groups by meal_type, and sums day totals. The day view + the
 * dashboard FUEL card both call it so they show the same real numbers.
 *
 * Write: logFood() find-or-creates today's meal of that type and inserts a
 * meal_entry with the DENORMALIZED macro snapshot (food_name + grams_logged +
 * per-entry macros), so history is immutable and renders without a join.
 *
 * Catalog: searchCatalog() merges the bundled FOOD_LIBRARY (Indian staples, always
 * offline) with the Supabase `foods` table (the 7.4k USDA catalog), deduped by name.
 */
import type { FoodThreadSend } from './foodThread';
import { FOOD_PHOTO_CAPABILITY, PHOTO_KEPT_CAPABILITY, type PhotoScale } from './foodPhoto';
import { editedLook, editProblem, persistLoggedEntryEdit } from './loggedEntryEdit';
import { COPIED_FROM, isFoodOrigin, ORIGIN_COLS, originColumns, parseRecipe, type CopiedFrom, type FoodOrigin, type RecipePart } from './foodOrigin';
import { missingColumn, missingFunction, withoutColumns } from './missingColumn';
import { amountFirst, namesPhrase, readFoodQuery } from './foodQuery';
import { phoneCountry } from './unitStore';
import { sourceBeforeOrigin } from './recipeLine';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { unlessSame } from '@/lib/sameJson';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { FunctionRegion } from '@supabase/supabase-js';
import { fetch as expoFetch } from 'expo/fetch';
import { useSupabaseClient, getFreshSupabaseAccessToken, getSupabaseAccessToken } from '@/lib/supabase';
import { sendStreamWithFreshTokenRetry } from '@/lib/authRetry';
import { useClerkUser } from '@/hooks/useClerkUser';
import { coachErrorMessage, coachInvokeError, coachInvokeCapSignal } from '@/lib/coachErrors';
import { awayTooLong, backgroundWatch, failureReason, isDropped, resendDropOnce, RESEND_MAX_WAIT_MS, RESUME_SETTLE_MS, whenActive, type FailureReason } from '@/lib/netRetry';
import { AppState } from 'react-native';
import { isMeasurementUnit } from '@/lib/units';
import { fixWeightLabel } from '@/lib/servingSize';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { track } from '@/lib/analytics';
import { noteFoodLogged } from '@/lib/pushRegistration';
import { normalizeFuelDays, type FuelDay } from '@/lib/fuelDays';
import { targetsForDay, type DayTargetRow, type TargetHistoryRow } from '@/lib/targetHistory';
import { readSwapOptions, type SwapOption } from '@/lib/variantSwap';
import { relogColumns, type RelogLabels } from '@/lib/foodPatterns';
import { deleteMealIfEmpty } from '@/lib/mealCleanup';
import { invalidateUserProgram } from '@/lib/screenCache';
import { invalidateProfile, loadDayGoals, loadProfileRow, loadTargetHistory } from '@/lib/profileReads';
import { dayReadRange, dayTotalsFromMeals, entriesNewestFirst, itemsInPositionOrder } from '@/lib/foodReads';
import { buildYourFoods, type YourFood, type YourFoodEntry, type YourFoodMark } from '@/lib/yourFoods';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { FoodOutbox, isRefused, LINE_GONE, overlayDay, type OutboxEdit, type OutboxItem, type OutboxRow } from '@/lib/foodOutbox';
import { newClientId } from '@/lib/syncQueue';
import { readCoachCard, type CoachSeed } from '@/lib/coachSeed';
import {
  type MealType, type FoodDef, type FoodServing,
  nutrientsForAmount, resolveBaseAmount, foodCategoryOf, searchFoods,
} from '@/lib/foods';
import { languageField, tr } from './i18n.ts';

type Supa = NonNullable<ReturnType<typeof useSupabaseClient>>;
/** A food the picker can log: a catalog Food (has id) or a bundled FoodDef (no id).
 *  `yours` is set on a food rebuilt from the user's own diary (lib/yourFoods). */
export type PickerFood = FoodDef & {
  id?: string | null;
  yours?: YourFoodMark;
  /** A near miss: search found no food with every word typed, and this is close. */
  close?: boolean;
};

/**
 * The meal the logging flow is targeting. food-search / food-detail are RETAINED
 * Tabs screens, so router params went stale across re-opens and every log landed
 * in breakfast. This module-level target is set right before navigating and read
 * on screen focus, so it can never go stale regardless of param threading.
 */
let _logMeal: MealType = 'breakfast';
export const setLogMeal = (m: MealType) => { _logMeal = m; };
export const getLogMeal = (): MealType => _logMeal;

// The calendar day new logs land on. Set alongside the meal target when the diet
// screen is showing a day other than today, so logging from food-search /
// food-detail / the builder writes to THAT day (same stale-param fix as _logMeal).
let _logDate: Date = new Date();
export const setLogDate = (d: Date) => { _logDate = d; };
export const getLogDate = (): Date => _logDate;

const num = (v: unknown) => (v == null ? 0 : Number(v));
/** How a line's numbers are rounded, on screen and in the database alike. */
const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;

export interface LoggedEntry {
  id: string;
  meal_id: string;              // parent meal, for move + empty-meal cleanup
  meal_type: MealType;
  food_id?: string | null;
  source?: ParsedMealItem['source'];
  food_name: string;
  serving_unit: string;
  quantity: number;
  grams_logged: number | null;  // to rescale macros on a quantity edit
  kcal: number; protein_g: number; carb_g: number; fat_g: number;
  /** Logged here and still on its way to the database (lib/foodOutbox). It is
   *  a normal line to the person: never draw it differently. Its meal_id is ''. */
  pending?: boolean;
}
export interface DayTotals { kcal: number; protein_g: number; carb_g: number; fat_g: number }
export interface DayData {
  byMeal: Record<MealType, LoggedEntry[]>;
  totals: DayTotals;
  /** The day `byMeal`/`totals` actually describe. Lags `dayIso` by a render on a
   *  day switch (state carries the previous day until the refetch lands), so
   *  callers that mirror totals elsewhere must key off THIS, not their own iso. */
  totalsDayIso: string;
  loading: boolean;
  /** The day whose last fetch FAILED, or null. A failed fetch keeps the old
   *  day's numbers in state and never stamps totalsDayIso, so a screen that
   *  waits for totalsDayIso to catch up would wait forever: this is how it
   *  tells "still loading" from "gave up". Cleared by the next success. */
  failedDayIso: string | null;
  reload: () => void;
}

const emptyByMeal = (): Record<MealType, LoggedEntry[]> =>
  ({ breakfast: [], lunch: [], dinner: [], snack: [] });

/** Local-day [start,end] as UTC ISO strings, so a logged_at timestamptz filters
 *  by the user's calendar day rather than the server's. */
function dayRange(date: Date): { start: string; end: string } {
  const s = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
  const e = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
  return { start: s.toISOString(), end: e.toISOString() };
}
/** YYYY-MM-DD in LOCAL time — the stable key the diet screen passes for a day. */
export function ymd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
/** Parse a YYYY-MM-DD key back to a local Date. */
export function dateFromYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** logged_at for a NEW meal row on `date`: now() for today (keep the real time),
 *  else local noon so the row lands squarely inside dayRange(date). */
function loggedAtFor(date: Date): string {
  const now = new Date();
  if (isSameDay(date, now)) return now.toISOString();
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0, 0).toISOString();
}

/** Find the meal row of `mealType` on `date`, or create it (on the right day).
 *  Centralises the find-or-create every log path needs, and stamps a new row's
 *  logged_at so it lands on `date` rather than always today. */
async function findOrCreateMeal(
  supabase: Supa, mealType: MealType, date: Date, loggedAt: string = loggedAtFor(date),
): Promise<{ id?: string; created?: boolean; error?: string; cause?: unknown }> {
  const { start, end } = dayRange(date);
  const { data: existing, error: findError } = await supabase
    .from('meals').select('id').eq('meal_type', mealType)
    .gte('logged_at', start).lte('logged_at', end).limit(1);
  // Not knowing is not "there is none": creating one now could make a second.
  if (findError) return { error: findError.message, cause: findError };
  const found = (existing?.[0] as any)?.id as string | undefined;
  if (found) return { id: found, created: false };
  const { data: created, error } = await supabase
    .from('meals').insert({ meal_type: mealType, logged_at: loggedAt }).select('id').single();
  if (error || !created) return { error: error?.message ?? tr('Could not create the meal'), cause: error };
  return { id: (created as any).id, created: true };
}

/** Process-lifetime cache of TODAY's grouped entries, so opening the diary paints
 *  instantly from what the dashboard already loaded (no 5s cold re-fetch), then
 *  revalidates silently. Only today is cached (past days cold-load); keyed by user
 *  + day so it never bleeds across accounts or midnight. */
interface DayCache { key: string; byMeal: Record<MealType, LoggedEntry[]> }
let _navCache: DayCache | null = null;

/** Session memory of PAST days, keyed `${userId}:${dayIso}`. Filled by the
 *  week prefetch and by every past-day load, so switching to a day you have
 *  seen (or that the prefetch loaded) paints at once and then revalidates.
 *  Today never lives here: it keeps its own cache and its own first-in-line
 *  fetch, so nothing in here can slow today down. Memory only, cleared with
 *  the process; keyed by user so an account switch cannot read another's. */
const _dayCache = new Map<string, Record<MealType, LoggedEntry[]>>();

type DayRangeResult = { ok: true; byDay: Map<string, Record<MealType, LoggedEntry[]>> } | { ok: false };

/**
 * Every day in [first, last] (local calendar days), grouped by meal, in ONE
 * request: meals with their entries embedded. The day load used to be two
 * round trips in a row (meals, then their entries), about 0.4 s each measured
 * on the simulator against the US database. Days with nothing logged come back
 * as empty, so an empty day is a known answer too, not a miss.
 */
async function fetchDayRange(supabase: Supa, first: Date, last: Date): Promise<DayRangeResult> {
  const { start } = dayRange(first);
  const { end } = dayRange(last);
  const { data, error } = await supabase
    .from('meals')
    .select('id, meal_type, logged_at, meal_entries(id, meal_id, food_id, source, food_name, quantity, serving_unit, grams_logged, kcal, protein_g, carb_g, fat_g, position)')
    .gte('logged_at', start).lte('logged_at', end);
  // A failed query is NOT "nothing logged": the caller keeps what it has.
  if (error || !data) return { ok: false };

  const byDay = new Map<string, Record<MealType, LoggedEntry[]>>();
  for (let d = new Date(first.getFullYear(), first.getMonth(), first.getDate()); d <= last; d.setDate(d.getDate() + 1)) {
    byDay.set(ymd(d), emptyByMeal());
  }
  // Collected per day first, then ordered by position across the whole day:
  // the two-query version ordered every entry of the day by position in one
  // list, and the diary should not reshuffle because the query changed.
  const rows = new Map<string, { mt: MealType; e: any }[]>();
  for (const m of data as any[]) {
    const iso = ymd(new Date(m.logged_at));
    if (!byDay.has(iso)) continue;
    const mt = (m.meal_type as MealType) ?? 'snack';
    for (const e of (m.meal_entries ?? []) as any[]) {
      if (!rows.has(iso)) rows.set(iso, []);
      rows.get(iso)!.push({ mt, e });
    }
  }
  for (const [iso, list] of rows) {
    const grouped = byDay.get(iso)!;
    list.sort((a, b) => num(a.e.position) - num(b.e.position));
    for (const { mt, e } of list) {
      grouped[mt].push({
        id: e.id, meal_id: e.meal_id, meal_type: mt, food_name: e.food_name,
        food_id: e.food_id ?? null, source: e.source,
        serving_unit: e.serving_unit, quantity: num(e.quantity),
        grams_logged: e.grams_logged == null ? null : num(e.grams_logged),
        kcal: num(e.kcal), protein_g: num(e.protein_g),
        carb_g: num(e.carb_g), fat_g: num(e.fat_g),
      });
    }
  }
  return { ok: true, byDay };
}

/** Something other than the screen on show wrote the diary (a widget's food button): read it again. */
const diaryListeners = new Set<() => void>();
export function onDiaryChanged(cb: () => void): () => void {
  diaryListeners.add(cb);
  return () => { diaryListeners.delete(cb); };
}
export const diaryChanged = () => diaryListeners.forEach((cb) => cb());

// ── Logged food on its way to the database (lib/foodOutbox) ─────────────────

let _outboxDb: Supa | null = null;
type OnFoodLost = (names: string[], what: 'food' | 'change') => void;
let _onFoodLost: OnFoodLost = () => {};
const OUTBOX_KEY = (userId: string) => `overload.foodOutbox.${userId}`;

/** Write one section of the diary: find or make its meal row, add the lines.
 *  Safe to run again after a lost answer: the lines bring their own ids. */
async function saveOutboxItem(item: OutboxItem, lines: OutboxRow[]): Promise<void> {
  const supabase = _outboxDb;
  if (!supabase) throw new Error('Not connected');
  const m = await findOrCreateMeal(supabase, item.mealType as MealType, dateFromYmd(item.dayIso), item.loggedAt);
  if (m.error || !m.id) throw m.cause ?? new Error(m.error ?? 'Could not create the meal');
  const mealId = m.id;
  item.mealId = mealId;
  const { count, error: countError } = await supabase
    .from('meal_entries').select('id', { count: 'exact', head: true }).eq('meal_id', mealId);
  if (countError) throw countError;
  const rows: Record<string, unknown>[] = lines.map((r, i) => ({ ...r, meal_id: mealId, position: (count ?? 0) + i }));
  let { error } = await supabase.from('meal_entries').insert(rows);
  if (error && missingColumn(error, ORIGIN_COLS)) {
    // The database predates migration 20261107120000: save without the
    // columns. Nothing records an origin until the migration lands.
    ({ error } = await supabase.from('meal_entries').insert(withoutColumns(sourceBeforeOrigin(rows), ORIGIN_COLS)));
  }
  if (!error) return;
  if ((error as { code?: string }).code === '23505') {
    // An id is taken: an earlier try landed and only its answer was lost.
    const { data, error: readError } = await supabase
      .from('meal_entries').select('meal_id').in('id', lines.map((r) => r.id)).limit(1);
    if (readError) throw readError;
    const there = (data?.[0] as { meal_id?: string } | undefined)?.meal_id;
    if (there) { item.mealId = there; return; }
  }
  // Refused for good: don't leave the empty meal row behind.
  if (m.created && isRefused(error)) await deleteMealIfEmpty(supabase, mealId);
  throw error;
}

interface EditPayload { entry: LoggedEntry; item: ParsedMealItem; dayIso: string }

/** Write one change of a logged line. Reads where the line sits now, so it is
 *  right after an earlier change moved it, and safe to run again. */
async function saveOutboxEdit(edit: OutboxEdit): Promise<void> {
  const supabase = _outboxDb;
  if (!supabase) throw new Error('Not connected');
  const { entry, item, dayIso } = edit.payload as EditPayload;
  const { data, error } = await supabase
    .from('meal_entries').select('meal_id, meals!inner(meal_type)').eq('id', entry.id).maybeSingle();
  if (error) throw error;
  if (!data) throw Object.assign(new Error('The line is not in the diary'), { code: LINE_GONE });
  const meal = (Array.isArray(data.meals) ? data.meals[0] : data.meals) as { meal_type: MealType };
  const res = await persistLoggedEntryEdit(supabase, { ...entry, meal_id: data.meal_id, meal_type: meal.meal_type },
    item, dateFromYmd(dayIso), (type, day) => findOrCreateMeal(supabase, type, day));
  if (res.error) throw res.cause ?? new Error(res.error);
  // An earlier try moved it and its answer was lost: the old meal may be empty.
  if (entry.meal_id && entry.meal_id !== data.meal_id) await deleteMealIfEmpty(supabase, entry.meal_id);
}

/** Delete lines by id, and each meal row left without any. */
async function deleteRows(supabase: Supa, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const { data, error } = await supabase.from('meal_entries').select('meal_id').in('id', ids);
  if (error) throw error;
  const meals = new Set((data ?? []).map((e: any) => String(e.meal_id)));
  if (meals.size === 0) return;
  const { error: deleteError } = await supabase.from('meal_entries').delete().in('id', ids);
  if (deleteError) throw deleteError;
  // An empty meal row still counts as a logged day for the streak.
  for (const mealId of meals) await deleteMealIfEmpty(supabase, mealId);
}

export const foodOutbox = new FoodOutbox({
  load: (userId) => AsyncStorage.getItem(OUTBOX_KEY(userId)),
  store: (userId, json) => json ? AsyncStorage.setItem(OUTBOX_KEY(userId), json) : AsyncStorage.removeItem(OUTBOX_KEY(userId)),
  save: saveOutboxItem,
  saveEdit: saveOutboxEdit,
  remove: async (ids) => {
    if (!_outboxDb) throw new Error('Not connected');
    await deleteRows(_outboxDb, ids);
  },
  cleanup: async (mealId) => { if (_outboxDb) await deleteMealIfEmpty(_outboxDb, mealId); },
  lost: (item, error) => {
    const names = item.rows.filter((r) => !item.gone.includes(r.id)).map((r) => String(r.food_name));
    track('food_save_lost', { item_count: names.length, meal_type: item.mealType, code: String((error as { code?: unknown } | null)?.code ?? '') });
    _onFoodLost(names, 'food');
  },
  lostEdit: (edit, error) => {
    const { entry } = edit.payload as EditPayload;
    track('food_save_lost', { item_count: 1, meal_type: entry.meal_type, code: String((error as { code?: unknown } | null)?.code ?? ''), change: true });
    _onFoodLost([entry.food_name], 'change');
  },
  drained: diaryChanged,
  newId: newClientId,
});

/** The app's root hands over the client and the account (FoodOutboxHost). */
export function hostFoodOutbox(supabase: Supa | null, userId: string | null, onLost: OnFoodLost): void {
  _outboxDb = supabase;
  _onFoodLost = onLost;
  void foodOutbox.setUser(supabase ? userId : null);
}

/** Log lines to one meal of one day. They are in the diary from this moment;
 *  the write runs behind and is tried again until it lands. */
function logRows(mealType: MealType, date: Date, rows: Record<string, unknown>[]): { ref?: LoggedSectionRef; error?: string } {
  const entryIds = foodOutbox.add({ dayIso: ymd(date), loggedAt: loggedAtFor(date), mealType }, rows);
  return entryIds ? { ref: { mealType, mealId: '', entryIds, createdMeal: false } } : { error: tr('Sign in to log food') };
}

/** `byMeal`, read from the database at `at`, plus the food it may not hold yet. */
function withOutbox(byMeal: Record<MealType, LoggedEntry[]>, dayIso: string, at: number): Record<MealType, LoggedEntry[]> {
  return overlayDay(byMeal, foodOutbox, dayIso, at, ({ item, row }) => ({
    id: row.id, meal_id: item.savedAt == null ? '' : item.mealId ?? '', meal_type: item.mealType as MealType,
    food_id: (row.food_id as string | null) ?? null, source: row.source as LoggedEntry['source'],
    food_name: String(row.food_name), serving_unit: String(row.serving_unit), quantity: num(row.quantity),
    grams_logged: row.grams_logged == null ? null : num(row.grams_logged),
    kcal: num(row.kcal), protein_g: num(row.protein_g), carb_g: num(row.carb_g), fat_g: num(row.fat_g),
    ...(item.savedAt == null ? { pending: true } : {}),
  }));
}

/** When the read behind a cached day started, on the outbox clock. A day from
 *  the phone's disk has none: it is older than anything logged since. */
const _readAt = new WeakMap<object, number>();

/** One day's totals, from the database plus what is still on its way there.
 *  Null when the read failed. */
export async function readDayTotals(supabase: Supa, date: Date): Promise<DayTotals | null> {
  const at = foodOutbox.readStarts();
  const res = await fetchDayRange(supabase, date, date);
  if (!res.ok) return null;
  const t: DayTotals = { kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0 };
  for (const e of Object.values(withOutbox(res.byDay.get(ymd(date)) ?? emptyByMeal(), ymd(date), at)).flat()) {
    t.kcal += e.kcal; t.protein_g += e.protein_g; t.carb_g += e.carb_g; t.fat_g += e.fat_g;
  }
  return t;
}

/** How long a screen that is not in view waits before it takes in a change. */
const BEHIND_MS = 1500;

/** Grouped entries + totals for a single calendar day (dayIso = YYYY-MM-DD).
 *  `behind`: for a screen that stays mounted under others (the dashboard).
 *  While it is out of view it takes changes in a moment late, so a tap on the
 *  food screen never waits for a draw nobody sees. */
export function useDayNutrition(dayIso: string, behind = false): DayData {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const isToday = dayIso === ymd(new Date());
  const key = `${user?.id ?? 'anon'}:${dayIso}`;
  // Instant-paint cache is today-only (the dashboard preloads it); past days load fresh.
  // In-memory nav cache first, then the on-disk read cache, so a cold start
  // paints today's real totals instead of an empty ring that fills in later.
  const diskSeed = isToday ? readCache<DayCache>('dayNutrition', user?.id) : null;
  const seed = isToday
    ? (_navCache && _navCache.key === key ? _navCache.byMeal : diskSeed && diskSeed.key === key ? diskSeed.byMeal : null)
    : _dayCache.get(key) ?? null;
  const [byMeal, setByMeal] = useState<Record<MealType, LoggedEntry[]>>(seed ?? emptyByMeal());
  // The day `byMeal` belongs to. Seeded state is today's; every setByMeal below
  // is followed by stamping the day it was fetched for. With no seed, the empty
  // byMeal belongs to NO day yet: '' can never equal a real iso, so a screen
  // waiting for this to catch up keeps waiting (or shows the failure) instead
  // of reading an empty first render as "you logged nothing".
  const [totalsDayIso, setTotalsDayIso] = useState<string>(seed ? dayIso : '');
  const [loading, setLoading] = useState(!seed);
  const [failedDayIso, setFailedDayIso] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [readAt, setReadAt] = useState(() => (seed ? _readAt.get(seed) ?? 0 : 0));
  // Every byMeal write goes through here so totalsDayIso can never drift from it.
  // A refresh that reads the same diary keeps the old object: no redraw of the
  // screen that shows it (the dashboard refreshes this on every visit).
  const setByMealForDay = useCallback((next: Record<MealType, LoggedEntry[]>, forDay: string) => {
    const at = _readAt.get(next) ?? 0;
    setByMeal(unlessSame(next));
    // Only when it matters, so a refresh that reads the same diary still
    // redraws nothing: a line saved since the last read is now in this one.
    setReadAt((cur) => (at > cur ? (foodOutbox.savedSince(cur) ? at : cur) : at));
    setTotalsDayIso(forDay);
    setFailedDayIso(null);
  }, []);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const inView = useRef(true);
  const lateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lateWork = useRef(new Set<() => void>());
  const soon = useCallback((cb: () => void) => {
    if (!behind || inView.current) { cb(); return; }
    lateWork.current.add(cb);
    if (lateTimer.current) clearTimeout(lateTimer.current);
    lateTimer.current = setTimeout(() => {
      const work = [...lateWork.current];
      lateWork.current.clear();
      for (const w of work) w();
    }, BEHIND_MS);
  }, [behind]);
  useEffect(() => () => { if (lateTimer.current) clearTimeout(lateTimer.current); }, []);
  useEffect(() => onDiaryChanged(() => soon(reload)), [reload, soon]);

  // Food logged here, from any screen, that this read may not hold yet.
  const subscribeOutbox = useCallback((cb: () => void) => foodOutbox.subscribe(() => soon(cb)), [soon]);
  const outboxVersion = useSyncExternalStore(subscribeOutbox, foodOutbox.snapshot);

  useEffect(() => {
    let cancelled = false;
    const fail = () => { if (!cancelled) { setFailedDayIso(dayIso); setLoading(false); } };
    // A new attempt is under way, so a failure from the LAST attempt is no
    // longer the news: Retry shows the loader, not the error, while it runs.
    setFailedDayIso(null);
    (async () => {
      if (isToday) {
        // Hydration may not have finished by first render; re-seed once it has.
        await hydrateCache(user?.id, ['dayNutrition']);
        if (cancelled) return;
        const disk = readCache<DayCache>('dayNutrition', user?.id);
        // Key-aware on BOTH sides: _navCache is a module global that survives an
        // account switch, so `!_navCache` alone would let a previous user's
        // entry block this user's disk restore.
        if (disk && disk.key === key && (!_navCache || _navCache.key !== key)) {
          _navCache = disk;
          setByMealForDay(disk.byMeal, dayIso);
          setLoading(false);
        }
      }
      if (!supabase) { fail(); return; }
      // A day already in memory (today's cache, or a past day this session)
      // painted real numbers at mount, so revalidate silently: no loader.
      const cached = isToday ? !!_navCache && _navCache.key === key : _dayCache.has(key);
      if (cached && !isToday) setByMealForDay(_dayCache.get(key)!, dayIso);
      if (!cached) setLoading(true);
      // One read for the day and the past days of its week not in memory yet,
      // which the Nutrition strip would otherwise fetch right after this one
      // (usePrefetchWeek finds them here and reads nothing).
      const uid = user?.id;
      const todayIsoNow = ymd(new Date());
      const range = dayReadRange(dayIso, todayIsoNow, (iso) => !uid || _dayCache.has(`${uid}:${iso}`));
      const at = foodOutbox.readStarts();
      const res = await fetchDayRange(supabase, dateFromYmd(range.first), dateFromYmd(range.last));
      if (cancelled) return;
      if (res.ok) for (const day of res.byDay.values()) _readAt.set(day, at);
      if (res.ok && uid) {
        for (const iso of range.filled) {
          const other = res.byDay.get(iso);
          if (other) _dayCache.set(`${uid}:${iso}`, other);
        }
      }
      // A FAILED query must not blank the day or be cached as "nothing logged":
      // an offline blip would keep painting an empty ring after the network
      // came back. Keep what we have and stop.
      if (!res.ok) { fail(); return; }
      const grouped = res.byDay.get(dayIso) ?? emptyByMeal();
      if (isToday) {
        _navCache = { key, byMeal: grouped };
        writeCache<DayCache>('dayNutrition', user?.id, _navCache);
      } else {
        _dayCache.set(key, grouped);
      }
      setByMealForDay(grouped, dayIso);
      setLoading(false);
    })().catch(fail);
    return () => { cancelled = true; };
  }, [supabase, tick, key, dayIso, isToday]);

  // Refetch when the consuming screen regains focus, so the dashboard FUEL card
  // reflects a food logged on the nutrition screen the moment the user returns.
  // Skip the first focus — mount already loads — to avoid a double-fetch on open.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      inView.current = true;
      if (firstFocus.current) firstFocus.current = false;
      else reload();
      return () => { inView.current = false; };
    }, [reload]),
  );

  // On a switch to a past day already in memory, state still holds the day we
  // came from until the effect runs. Answer from memory in THIS render, so the
  // screen goes straight from the old day to the new one with no loader frame.
  const fromMemory = !isToday && totalsDayIso !== dayIso ? _dayCache.get(key) : undefined;
  const shownDayIso = fromMemory ? dayIso : totalsDayIso;
  const shownByMeal = useMemo(
    () => withOutbox(fromMemory ?? byMeal, shownDayIso, fromMemory ? _readAt.get(fromMemory) ?? 0 : readAt),
    // outboxVersion: the outbox is a store, read inside withOutbox.
    [fromMemory, byMeal, shownDayIso, readAt, outboxVersion],
  );

  const totals = useMemo<DayTotals>(() => {
    const t = { kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0 };
    for (const mt of Object.keys(shownByMeal) as MealType[]) {
      for (const e of shownByMeal[mt]) {
        t.kcal += e.kcal; t.protein_g += e.protein_g; t.carb_g += e.carb_g; t.fat_g += e.fat_g;
      }
    }
    return t;
  }, [shownByMeal]);

  return {
    byMeal: shownByMeal, totals, totalsDayIso: shownDayIso,
    loading: fromMemory ? false : loading, failedDayIso, reload,
  };
}

/** Weeks already prefetched this session, with when, keyed `${userId}:${weekStartIso}`. */
const _weekPrefetched = new Map<string, number>();
/** Past days change rarely and every visit revalidates anyway, so a week is
 *  worth re-reading only after a while. */
const WEEK_PREFETCH_TTL_MS = 60_000;

/**
 * Load the other days of the visible week into memory, in ONE request, once
 * `ready` says the day on screen has landed. Waiting for it is the point: the
 * day the user is looking at (usually today) keeps the network to itself and
 * its latency does not change; the rest of the week arrives behind it, so a
 * tap on any other day of the strip paints at once.
 *
 * Today and future days are skipped: today has its own cache and fetch, and a
 * future day has nothing to show. So are days already in memory: each visit
 * keeps its day current (useDayNutrition revalidates on open), so a week the
 * user has walked through is not read again; only the days still missing are.
 */
export function usePrefetchWeek(weekStartIso: string, ready: boolean) {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  useEffect(() => {
    if (!ready || !supabase || !user?.id) return;
    const wk = `${user.id}:${weekStartIso}`;
    const last = _weekPrefetched.get(wk);
    if (last && Date.now() - last < WEEK_PREFETCH_TTL_MS) return;
    _weekPrefetched.set(wk, Date.now());

    const todayIso = ymd(new Date());
    const first = dateFromYmd(weekStartIso);
    const lastDay = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 6);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const end = lastDay < yesterday ? lastDay : yesterday;
    if (end < first) return; // the week is all today-or-later
    // Narrow to the days not in memory yet; none missing, no read.
    const missing: Date[] = [];
    for (let d = new Date(first); d <= end; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      if (!_dayCache.has(`${user.id}:${ymd(d)}`)) missing.push(d);
    }
    if (missing.length === 0) return;
    void fetchDayRange(supabase, missing[0], missing[missing.length - 1]).then((res) => {
      if (!res.ok) { _weekPrefetched.delete(wk); return; }
      for (const [iso, byMeal] of res.byDay) {
        if (iso === todayIso) continue;
        _dayCache.set(`${user.id}:${iso}`, byMeal);
      }
    }).catch(() => { _weekPrefetched.delete(wk); });
  }, [ready, supabase, user?.id, weekStartIso]);
}

/** Today's diary — the dashboard + default diet view. Thin wrapper so existing
 *  callers don't change; ymd(new Date()) is a stable string per render. */
export function useTodayNutrition(): DayData {
  return useDayNutrition(ymd(new Date()), true);
}

export interface DayNutrition { dayIso: string; kcal: number; protein_g: number; carb_g: number; fat_g: number }

/** Per-day macro totals for the last `days` calendar days (oldest → newest), for
 *  the Analytics nutrition trends. Days with no log come back as zeros so the
 *  chart has a continuous x-axis. */
export async function loadNutritionHistory(supabase: Supa | null, days = 14): Promise<DayNutrition[]> {
  const today = new Date();
  const startDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  return loadNutritionRange(supabase, startDate, days);
}

/** Per-day macro totals for `days` calendar days starting at `startDate`
 *  (oldest → newest), zeros for unlogged days. Used by the diary week strip.
 *  A failed read answers zeros too, unless `strict`: then it throws, for a
 *  caller that must tell "nothing logged" from "could not read". */
export async function loadNutritionRange(
  supabase: Supa | null, startDate: Date, days: number, opts?: { strict?: boolean },
): Promise<DayNutrition[]> {
  // The day skeleton, so gaps render as zeros in order.
  const dayIsos: string[] = [];
  for (let i = 0; i < days; i++) {
    dayIsos.push(ymd(new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i)));
  }
  const dayOf = (loggedAt: string) => ymd(new Date(loggedAt));
  if (!supabase) return dayTotalsFromMeals(dayIsos, [], dayOf);
  const lastDate = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + (days - 1));
  const { start } = dayRange(startDate);
  const { end } = dayRange(lastDate);
  // One trip: each meal with its entries' macros embedded.
  const { data: meals, error } = await supabase
    .from('meals').select('logged_at, meal_entries(kcal, protein_g, carb_g, fat_g)')
    .gte('logged_at', start).lte('logged_at', end);
  if (error && opts?.strict) throw error;
  return dayTotalsFromMeals(dayIsos, (meals ?? []) as any[], dayOf);
}

/** Whether the user has ever logged a food, on any day. Throws on a failed read,
 *  so a caller never takes "could not read" for "never". */
export async function hasLoggedFood(supabase: Supa | null): Promise<boolean> {
  if (!supabase) return false;
  // inner: a meal whose foods were all deleted does not count.
  const { data, error } = await supabase.from('meals').select('id, meal_entries!inner(id)').limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Consecutive days (ending today) on which the user logged at least one meal.
 *  Today not-yet-logged does NOT break the streak (mirrors the workout streak):
 *  we start the count from yesterday in that case. Derived from meals.logged_at,
 *  grouped by the user's LOCAL calendar day. */
export async function nutritionStreak(supabase: Supa | null): Promise<number> {
  if (!supabase) return 0;
  // 1000 rows of just logged_at is a tiny payload and, at ≤4 meals/day, covers a
  // ~250-day streak — well beyond any realistic run before it would undercount.
  const { data } = await supabase
    .from('meals').select('logged_at')
    // Planned days ahead are not part of a streak and must not use up the 1000.
    .lte('logged_at', new Date().toISOString())
    .order('logged_at', { ascending: false })
    .limit(1000);
  if (!data || data.length === 0) return 0;
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const logged = new Set<string>();
  for (const m of data as { logged_at: string }[]) logged.add(key(new Date(m.logged_at)));

  const cursor = new Date();
  if (!logged.has(key(cursor))) cursor.setDate(cursor.getDate() - 1); // today unlogged: don't break it
  let streak = 0;
  while (logged.has(key(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

/** Reactive nutrition streak for the day header. Reloads whenever the caller's
 *  `dep` changes (pass the day totals so a first-log-of-today bumps it) + on focus. */
export function useNutritionStreak(dep?: unknown): number {
  const supabase = useSupabaseClient();
  const [streak, setStreak] = useState(0);
  const load = useCallback(() => {
    if (supabase) nutritionStreak(supabase).then(setStreak).catch(() => {});
  }, [supabase]);
  useEffect(() => { load(); }, [load, dep]);
  // Skip the first focus — mount's effect already loaded — so we don't double-query.
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    load();
  }, [load]));
  return streak;
}

/** Tidy a raw USDA catalog name for display: de-SHOUT all-caps brand fragments
 *  ("SNICKERS" -> "Snickers", "HERSHEY'S" -> "Hershey's") while leaving normal
 *  mixed-case words and possessives intact. Applied so logged history reads clean. */
export function cleanFoodName(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    // De-SHOUT any run of 2+ caps (brand fragments, even with trailing punctuation
    // like "APPLEBEE'S,") to Title case; mixed-case words + single letters untouched.
    .replace(/[A-Z][A-Z'&.]+/g, (w) => w[0] + w.slice(1).toLowerCase());
}

function rowToPickerFood(d: any): PickerFood {
  return {
    id: d.id ?? null,
    name: cleanFoodName(String(d.name ?? '')),
    brand: d.brand ?? undefined,
    food_category: foodCategoryOf(d.food_category),
    base_unit: d.base_unit === 'ml' ? 'ml' : 'g',
    kcal: num(d.kcal), protein_g: num(d.protein_g), carb_g: num(d.carb_g), fat_g: num(d.fat_g),
    // Keep null (genuinely unknown) distinct from a real 0 so logging can persist
    // it instead of collapsing unknown extended nutrients to 0 (migration 0069).
    fiber_g: d.fiber_g == null ? null : Number(d.fiber_g),
    sugar_g: d.sugar_g == null ? null : Number(d.sugar_g),
    sat_fat_g: d.sat_fat_g == null ? null : Number(d.sat_fat_g),
    sodium_mg: d.sodium_mg == null ? null : Number(d.sodium_mg),
    // search_foods_smart sends the portions along; the older search does not,
    // and loadServings reads them when the food is opened.
    servings: (Array.isArray(d.servings) ? d.servings : [])
      .map((s: any) => ({ label: String(s?.label ?? '').trim(), grams: num(s?.grams), is_default: !!s?.is_default }))
      .filter((s: FoodServing) => s.label && s.grams > 0),
    ...(d.is_close ? { close: true } : {}),
  };
}

// The server has no search_foods_smart yet (the app can ship before migration
// 20270102160000). Remembered, so each keystroke is not two trips.
let noSmartSearch = false;

/** One trip to the catalog: the smart search, or the older one where it is missing. */
async function searchRemote(supabase: Supa, q: string): Promise<PickerFood[]> {
  if (!noSmartSearch) {
    const { data, error } = await supabase.rpc('search_foods_smart', { q, lim: 40, country: phoneCountry() });
    if (!error) return ((data ?? []) as any[]).map(rowToPickerFood);
    if (missingFunction(error, 'search_foods_smart')) noSmartSearch = true;
  }
  const { data, error } = await supabase.rpc('search_foods_ranked', { q, lim: 40 });
  return error || !data ? [] : (data as any[]).map(rowToPickerFood);
}

/** Search the catalog: the bundled FOOD_LIBRARY (Indian staples, always offline)
 *  merged with the Supabase `foods` table (search_foods_smart, migration
 *  20270102160000: forgives spelling, knows other names, ranks for the person's
 *  country), deduped by name with the curated bundled matches first. The bundled
 *  set is always included, so search still works offline or when the RPC fails.
 *  Near misses come last, marked `close`.
 *
 *  An amount in the text ("2 roti", "20g gajak") is not searched for: see
 *  lib/foodQuery.ts. When the number may be a name ("5 star"), the text as typed
 *  is searched too and foods with that name go first.
 *
 *  Empty query returns nothing — the picker shows Recents for that case (see
 *  recentFoods). */
export async function searchCatalog(supabase: Supa | null, query: string): Promise<PickerFood[]> {
  const q = readFoodQuery(query);
  if (!q.words) return [];
  const bundled: PickerFood[] = searchFoods(q.words);
  const [remote, asTyped] = supabase
    ? await Promise.all([searchRemote(supabase, q.words), q.phrase ? searchRemote(supabase, q.raw) : []])
    : [[], []];
  const named = asTyped.filter((f) => !f.close && namesPhrase(f.name, q));
  const seen = new Set<string>();
  const out: PickerFood[] = [];
  for (const f of [...named, ...bundled, ...remote]) {
    const name = f.name.trim().toLowerCase();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(f);
  }
  return amountFirst(out, q);
}

/** The user's recently-logged foods, most recent first, deduped by name — the
 *  default picker list (global, no regional seed). Each is rebuilt as a loggable
 *  food: the per-100 basis is reconstructed from the stored snapshot + grams, and
 *  the serving they used is carried so re-logging is one tap at the same portion. */
export async function recentFoods(supabase: Supa | null, limit = 20): Promise<PickerFood[]> {
  if (!supabase) return [];
  // One trip: the 40 newest meals with their entries embedded.
  const { data: meals } = await supabase
    .from('meals')
    .select('logged_at, meal_entries(food_id, food_name, serving_unit, grams_logged, quantity, kcal, protein_g, carb_g, fat_g, fiber_g, sugar_g, sat_fat_g, sodium_mg)')
    // Food logged ahead for a later day is planned, not eaten, so it is not
    // "recent" yet, and it must not crowd real meals out of the 40.
    .lte('logged_at', new Date().toISOString())
    .order('logged_at', { ascending: false }).limit(40);
  if (!meals || meals.length === 0) return [];
  // Newest meal first, as the old sort by meal time put them.
  const sorted = entriesNewestFirst((meals ?? []) as { meal_entries?: any[] | null }[]);
  if (sorted.length === 0) return [];
  const seen = new Set<string>();
  const out: PickerFood[] = [];
  for (const e of sorted as any[]) {
    const key = (e.food_name ?? '').toLowerCase().trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const qty = num(e.quantity) || 1;
    const loggedGrams = num(e.grams_logged);
    // A parsed entry often has NO gram weight: Drona knew a scoop of whey was
    // 130 kcal without knowing what it weighed, so grams_logged is null. The
    // old `grams > 0 ? 100 / grams : 0` turned that into a per-100 basis of
    // ZERO, which multiplied every macro to nothing. The row then read
    // "0 cal · 0g P", and re-logging it from Recent wrote those zeros into a
    // real diary entry, so the bug laundered itself into the user's day.
    //
    // With no mass to scale by, treat one serving_unit as the 100-unit basis.
    // The per-UNIT macros are preserved exactly, which is all this list feeds:
    // the picker re-logs by serving, not by weight.
    const unitGrams = loggedGrams > 0 && qty > 0 ? loggedGrams / qty : 100;
    const totalGrams = unitGrams * qty;
    const per100 = totalGrams > 0 ? 100 / totalGrams : 0;
    out.push({
      id: e.food_id ?? null,
      name: e.food_name,
      food_category: 'other',
      base_unit: 'g',
      kcal: num(e.kcal) * per100, protein_g: num(e.protein_g) * per100,
      carb_g: num(e.carb_g) * per100, fat_g: num(e.fat_g) * per100,
      fiber_g: num(e.fiber_g) * per100, sugar_g: num(e.sugar_g) * per100,
      sat_fat_g: num(e.sat_fat_g) * per100, sodium_mg: num(e.sodium_mg) * per100,
      // A weightless entry keeps its own label ("scoop", "bowl") instead of
      // dropping to the generic "100 g". But NOT when that label is itself a
      // measurement unit: resolveBaseAmount matches a food's own servings
      // BEFORE the mass/volume tables, so a synthetic {label:'g', grams:100}
      // makes "1 g" resolve to 100 g. The weighed branch above is immune by
      // accident (grams/qty is already the right per-unit conversion); this
      // 100 fallback is not, so measurement labels keep the real converter.
      servings: isMeasurementUnit(e.serving_unit ?? '')
        ? []
        : [{ label: e.serving_unit || '100 g', grams: unitGrams, is_default: true }],
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Every food this user logged, one per name, for search to put first
 *  (lib/yourFoods). One read of the newest 600 meals, any day, AI and manual
 *  lines alike: search filters it on the device, so a keystroke never waits on
 *  the network. The cap bounds the download for a heavy logger (about 300
 *  meals in 90 days on prod, 2026-10-31). */
export async function loadYourFoods(supabase: Supa | null): Promise<YourFood[]> {
  if (!supabase) return [];
  const cols = 'food_id, food_name, serving_unit, grams_logged, quantity, kcal, protein_g, carb_g, fat_g, fiber_g, sugar_g, sat_fat_g, sodium_mg, logged_via, source, tier';
  const read = (entryCols: string) => supabase
    .from('meals')
    .select(`logged_at, meal_entries(${entryCols})`)
    .order('logged_at', { ascending: false })
    .limit(600);
  let { data, error } = await read(`${cols}, origin`);
  // A database before migration 20261107120000 has no origin column.
  if (error && missingColumn(error, ['origin'])) ({ data, error } = await read(cols));
  if (error || !data) return [];
  const nul = (v: unknown) => (v == null ? null : Number(v));
  const entries: YourFoodEntry[] = [];
  for (const m of data as any[]) {
    for (const e of (m.meal_entries ?? []) as any[]) {
      entries.push({
        food_id: e.food_id ?? null, food_name: String(e.food_name ?? ''),
        serving_unit: e.serving_unit ?? null, quantity: nul(e.quantity), grams_logged: nul(e.grams_logged),
        kcal: num(e.kcal), protein_g: num(e.protein_g), carb_g: num(e.carb_g), fat_g: num(e.fat_g),
        fiber_g: nul(e.fiber_g), sugar_g: nul(e.sugar_g), sat_fat_g: nul(e.sat_fat_g), sodium_mg: nul(e.sodium_mg),
        logged_via: e.logged_via ?? null, source: e.source ?? null, tier: e.tier ?? null,
        origin: typeof e.origin === 'string' ? e.origin : null,
        logged_at: m.logged_at,
      });
    }
  }
  return buildYourFoods(entries);
}

/** A food's serving options. Bundled foods carry them; catalog foods load from
 *  food_servings; everything always has a canonical "100 <base>" fallback. */
export async function loadServings(supabase: Supa | null, food: PickerFood): Promise<FoodServing[]> {
  const fallback: FoodServing = { label: `100 ${food.base_unit}`, grams: 100, is_default: true };
  if (food.servings && food.servings.length > 0) return food.servings;
  if (!food.id || !supabase) return [fallback];
  const { data } = await supabase
    .from('food_servings').select('label, grams, is_default, seq')
    .eq('food_id', food.id).order('seq');
  const servings: FoodServing[] = (data ?? []).map((s: any) => ({
    label: s.label, grams: num(s.grams), is_default: !!s.is_default,
  }));
  return servings.length > 0 ? servings : [fallback];
}

/** Per-100-base-unit macros, the basis every catalog line is scaled from. */
export interface Per100Macros {
  kcal: number; protein_g: number; carb_g: number; fat_g: number; fiber_g: number;
}

/** Everything the parsed-item editor needs for one food: its real serving
 *  options and per-100 macros, so switching "1 regular/large" to "1 small"
 *  recomputes the line locally with the SAME basis the parser used. Fetched on
 *  demand (only when a user actually taps a line to edit), so the parse
 *  response stays lean. Returns null for estimate/web lines (food_id null),
 *  where the editor falls back to free-form grams + macros. */
export async function loadFoodForEdit(
  supabase: Supa | null,
  foodId: string | null,
): Promise<{ servings: FoodServing[]; per100: Per100Macros; baseUnit: string } | null> {
  if (!foodId || !supabase) return null;
  const [foodRes, servRes] = await Promise.all([
    supabase.from('foods')
      .select('base_unit, kcal, protein_g, carb_g, fat_g, fiber_g')
      .eq('id', foodId).maybeSingle(),
    supabase.from('food_servings')
      .select('label, grams, is_default, seq').eq('food_id', foodId).order('seq'),
  ]);
  const f: any = foodRes.data;
  if (!f) return null;
  const baseUnit = String(f.base_unit ?? 'g');
  const servings: FoodServing[] = (servRes.data ?? []).map((s: any) => ({
    label: s.label, grams: num(s.grams), is_default: !!s.is_default,
  }));
  if (!servings.some((s) => s.grams === 100)) {
    servings.push({ label: `100 ${baseUnit}`, grams: 100, is_default: servings.length === 0 });
  }
  return {
    servings,
    per100: {
      kcal: num(f.kcal), protein_g: num(f.protein_g),
      carb_g: num(f.carb_g), fat_g: num(f.fat_g), fiber_g: num(f.fiber_g),
    },
    baseUnit,
  };
}

// ── AI food logging (Drona parse) ───────────────────────────────────────────
// The nutrition bar's free text ("2 roti and dal") is parsed by the ai-coach
// edge function's parse_meal mode, which resolves each item against the catalog
// and returns FINAL per-line macros. The client just calls it, then writes the
// returned entries straight to meal_entries with logged_via='ai' — no re-derive.

/** One resolved food line from the parser. Macros are the totals for this line
 *  (already scaled to grams), not per-100. Mirrors the edge ParsedItem. */
export interface ParsedMealItem {
  food_id: string | null;
  food_name: string;
  quantity: number;
  serving_label: string;
  grams: number;
  kcal: number; protein_g: number; carb_g: number; fat_g: number;
  fiber_g: number | null;
  // 'manual' = the user corrected this line in the review card before adding
  // it, so the numbers are theirs and nothing should recompute over them.
  // 'recipe': a dish the server added up from its parts (ai-coach/recipe.ts).
  source: 'catalog' | 'off' | 'fatsecret' | 'web' | 'estimate' | 'manual' | 'recipe';
  assumption: string | null;
  confidence: 'high' | 'medium' | 'low';
  /** Precise tier only: two INDEPENDENT sources landed within tolerance of this
   *  line's energy. Not "we are confident" - `confidence` already says that -
   *  but "more than one place off our own shelf agrees", which is the one claim
   *  worth putting a mark on the card for. */
  verified?: boolean;

  /** The name of the user's saved meal this line came from, when the server
   *  logged a saved meal's own rows. The card labels these "saved meal"
   *  instead of "edited": the numbers are the user's, from My Meals. */
  saved_meal?: string | null;

  /** Where the numbers came from (lib/foodOrigin): user_typed, label,
   *  catalog, recipe, guess, unknown. Written to meal_entries.origin; the food
   *  memory trusts this, never `source` ("manual" there only means the numbers
   *  are fixed). Absent from an older server: originOf reads the old fields. */
  origin?: FoodOrigin;
  /** A copied line keeps its origin and says where it was copied from. */
  copied_from?: CopiedFrom;
  /** A home dish's parts (RecipePart), when the server sent them. */
  recipe?: RecipePart[];

  /** Set on a line copied from one the user logged before (a usual food, or
   *  the day before's meal). Its original logged_via and tier are written
   *  back unchanged: the food memory trusts 'manual' lines as the user's own
   *  numbers, so labelling a copied AI estimate 'manual' would promote it. */
  relog?: RelogLabels;

  /** Other variants the user also logs, priced from their own numbers, for the
   *  one-tap swap chip (lib/variantSwap). Only on lines Drona answered from
   *  the user's memory; absent from an older server build. */
  alternatives?: SwapOption[];
  /** False once the user swapped to a variant they log less, so the card
   *  stops calling it their usual. Set only by swapToAlternative. */
  usual?: boolean;
  /** Drona's own estimate, with a close food the user saves in `alternatives`
   *  ("gobi sabji", their "Gobi matar sabji"). */
  guess?: boolean;
  /** The user's own words for this line, when the card names it differently
   *  (a catalog row, a product found under another name). The double check
   *  looks the food up by these, not by the card's name. */
  said_name?: string;
  /** The site a web-looked-up line's numbers came from ("fatsecret.co.in").
   *  Sent back with the card, so Drona knows the line was already looked up.
   *  Absent from an older server build. */
  source_site?: string;

  /** The diary section THIS line goes to. One message can cover a whole day
   *  ("eggs for breakfast, dal at lunch"), so lines in one parsed meal can
   *  belong to different sections. The server stamps every line; the client
   *  never infers it. */
  meal_type: MealType;
}

export interface ParsedMeal {
  /** The first line's section. Kept for the single-meal card, whose chip row
   *  moves EVERY line together; a multi-section meal is read off the lines. */
  meal_type: MealType;
  items: ParsedMealItem[];
  drona_line: string;
  /** These items are a corrected version of the meal that was on screen and
   *  REPLACE it. When false/absent they are new food, so a caller showing a
   *  pending meal appends them instead of throwing the old lines away. */
  corrects_previous?: boolean;
  continued_pending?: boolean;
}

/** parse_meal outcome: either a parsed meal to log, or a decline (non-food
 *  input) carrying Drona's redirect line, or a transport/parse error. */
/** Why the server did NOT write the diary on a "Just log it" send. The client
 *  falls back to the review card in every case; the value picks the notice. */
export type AutoLogSkipped = 'declined' | 'implausible' | 'write_error';

/** What this build's food bar can render, sent with every parse. A list rather
 *  than a boolean so the next capability (improvise, challenge) is one more
 *  string, not a second flag the server has to learn to read. */
// 'food_photo' (lib/foodPhoto): this build can send meal photos. The server
// reads it only on a request that carries `images`.
// 'coach_cards' (lib/coachSeed): the Nutrition screen can open one of Drona's
// change cards from a reply. The widget cannot, so it never says so.
// 'guess_swap' (lib/variantSwap): the card can show Drona's own estimate with
// the user's close saved food as the swap, and not call it "your usual".
export const FOOD_BAR_CAPABILITIES = ['food_create', 'variant_swap', 'guess_swap', FOOD_PHOTO_CAPABILITY, PHOTO_KEPT_CAPABILITY] as const;
const supportsOf = (coachCards?: boolean) => [...FOOD_BAR_CAPABILITIES, ...(coachCards ? ['coach_cards'] : [])];

/** Turns of a food conversation the app keeps and sends, and characters per
 *  turn. Mirrors FOOD_TURNS_KEPT / FOOD_TURN_CHARS in the ai-coach function's
 *  foodContext.ts, which caps what it receives to the same numbers. */
export const FOOD_TURNS_KEPT = 10;
export const FOOD_TURN_CHARS = 400;

/** Card lines sent with a follow-up. Mirrors CARD_MAX_LINES in the ai-coach
 *  function's foodContext.ts (the parse cap, 50). A correction rebuilds the
 *  whole card from what is sent, so the count rides along too: a card longer
 *  than this reads as cut and the server's card tools leave it alone. */
export const CARD_MAX_LINES = 50;

export interface PendingFoodMeal {
  status: 'awaiting_clarification';
  text: string;
  question: string;
  /** 'agent': the food agent asked, so the server sends the answer back to it.
   *  Copied through untouched; the app never reads it. */
  origin?: 'agent';
}

export type ParseMealResult =
  | {
    kind: 'parsed';
    meal: ParsedMeal;
    /** "Just log it": the server already wrote these lines. The card goes
     *  straight to "Added" and Undo uses this ref. */
    logged?: LoggedParseRef | null;
    /** "Just log it" was asked for and the server declined to write. */
    autoLogSkipped?: AutoLogSkipped | null;
    /** Saved meals to offer as a one-tap swap. Empty from an older server. */
    savedSuggestions?: SavedSuggestion[];
    /** A photo meal: the words the photo read made ("grilled chicken (~150 g)").
     *  The card keeps them as its text, so a follow-up corrects them like
     *  typed food. */
    photoText?: string;
    /** `drona_line` answers a question the user asked beside the food. */
    answers?: boolean;
  }
  // "Just log it" only: the request left and no answer came back (a dropped
  // stream). The server keeps working without us, so this is NOT retried
  // here; the pending list and the diary settle it.
  | { kind: 'sent'; message: string }
  // `proposal` carries researched numbers that materially disagree with what is
  // on screen (usually a different product variant). The user chooses; applying
  // is local, so it costs nothing.
  // `cleared` means the user emptied the meal by removing its last line. It is
  // the one decline the card must NOT survive.
  | {
    kind: 'declined';
    message: string;
    pendingMeal?: PendingFoodMeal | null;
    proposal?: { items: ParsedMealItem[]; note: string } | null;
    cleared?: boolean;
    /** A change Drona offers ("log my weight 78"): lib/coachSeed. */
    coachCard?: CoachSeed['card'] | null;
    /** Drona answered something that is not food (askCoach.ts). */
    answers?: boolean;
  }
  | {
    kind: 'error';
    message: string;
    /** Why, for analytics only (meal_parse_failed). */
    failure?: { reason: FailureReason; wentBackground: boolean; retried: boolean };
    /** The raw detail behind `message`; parseMeal reads it to decide on a
     *  resend, then drops it. Never shown. */
    detail?: string;
  }
  // The user asked to SAVE a food or meal. Drona drafted it with the same tools
  // the coach chat uses, so this is the chat's tool name and raw input, and the
  // card normalizes it with parseCoachFoodCreate exactly as the chat does.
  | { kind: 'create'; tool: string; input: Record<string, unknown> }
  // A 402 the paywall answers, not an error. `scope` says WHICH wall was hit:
  // 'free' is the daily allowance spent, 'pro' is a Pro-only feature. Both open
  // /upgrade, on different copy, instead of the app blaming itself.
  | { kind: 'cap'; scope: 'free' | 'pro'; used?: number; limit?: number };

/** Drona's line for a cap result. Shared so every parse call site says the same
 *  thing: this copy was written three times and a fourth site would drift. */
export function capNotice(cap: { scope: 'free' | 'pro'; limit?: number }): string {
  if (cap.scope === 'pro') return tr('That one is Overload Pro. Your logging stays free.');
  return cap.limit != null
    ? tr('That is your {limit} free logs for today. Pro logs as much as you eat.', { limit: cap.limit })
    : tr('That is your free logs for today. Pro logs as much as you eat.');
}

/** Which paywall a cap result opens. */
export function capUpgradeContext(cap: { scope: 'free' | 'pro' }): 'pro_feature' | 'cap_parse' {
  return cap.scope === 'pro' ? 'pro_feature' : 'cap_parse';
}

/** One raw item from the edge function -> a ParsedMealItem. Shared by the
 *  parsed path and the researched-proposal path so both stay in step. */
const isMealType = (v: unknown): v is MealType =>
  v === 'breakfast' || v === 'lunch' || v === 'dinner' || v === 'snack';

/** `fallbackMeal` is the section to use for a line that carries none - the
 *  meal-level one for a parsed meal, and NULL for a proposal, whose lines
 *  belong wherever the lines they replace are.
 *
 *  NO DEFAULT, deliberately. It had one, and `toParsedItem(i, undefined)` was
 *  written to mean "no fallback" - but a JS default fires on an explicitly
 *  passed undefined too, so that call still produced 'snack' and the opt-out
 *  did nothing at all. Requiring the argument makes the mistake unsayable
 *  rather than merely caught, which is worth more than a test here: lib/ has
 *  no test harness, so a test could not have run anyway. */
function toParsedItem(i: any, fallbackMeal: MealType | null): ParsedMealItem {
  // 15 x "100 g" behind 15 g reads, and logs, as 15 "g" (lib/servingSize).
  const amount = fixWeightLabel(num(i.quantity) || 1, String(i.serving_label ?? 'serving'), num(i.grams));
  const recipe = parseRecipe(i.recipe);
  return {
    // NULL is how a caller says "this line has no section of its own": a
    // proposal line belongs wherever the line it replaces is, and
    // onAcceptProposal fills it in. `??` treats null the same as undefined
    // downstream, so the inheritance chain reads naturally.
    meal_type: isMealType(i.meal_type) ? i.meal_type : (fallbackMeal as MealType),
    food_id: typeof i.food_id === 'string' && i.food_id ? i.food_id : null,
    food_name: String(i.food_name ?? tr('Food')),
    quantity: amount.quantity,
    serving_label: amount.serving_label,
    grams: num(i.grams),
    kcal: num(i.kcal), protein_g: num(i.protein_g), carb_g: num(i.carb_g), fat_g: num(i.fat_g),
    fiber_g: i.fiber_g == null ? null : num(i.fiber_g),
    // 'fatsecret' MUST be listed. Leaving it out coerced every FatSecret-backed
    // line to 'estimate', so the card labelled a real sourced row "Drona's
    // estimate" - undersells a number that came off a label. Same missing-enum
    // shape as the server's sanitizeItems bug; a new source has to be added in
    // BOTH whitelists or it silently degrades.
    source: i.source === 'catalog' || i.source === 'off' || i.source === 'fatsecret' ||
        i.source === 'web' || i.source === 'manual' || i.source === 'recipe'
      ? i.source
      : 'estimate',
    assumption: typeof i.assumption === 'string' && i.assumption.trim() ? i.assumption.trim() : null,
    confidence: i.confidence === 'high' || i.confidence === 'low' ? i.confidence : 'medium',
    // Only ever true when the server says so. Absent on every tier but Precise,
    // and absent from an older server build, so the badge simply does not
    // render rather than claiming a cross-check that never happened.
    verified: i.verified === true,
    ...(typeof i.saved_meal === 'string' && i.saved_meal.trim() ? { saved_meal: i.saved_meal.trim() } : {}),
    alternatives: readSwapOptions(i.alternatives),
    ...(i.guess === true ? { guess: true } : {}),
    ...(typeof i.said_name === 'string' && i.said_name.trim() ? { said_name: i.said_name.trim() } : {}),
    ...(typeof i.source_site === 'string' && i.source_site.trim() ? { source_site: i.source_site.trim().slice(0, 60) } : {}),
    ...(isFoodOrigin(i.origin) ? { origin: i.origin } : {}),
    ...((COPIED_FROM as readonly unknown[]).includes(i.copied_from) ? { copied_from: i.copied_from as CopiedFrom } : {}),
    ...(recipe ? { recipe } : {}),
  };
}

/** A saved meal to OFFER as a swap for one line on the card: the line names a
 *  food that is only part of a saved meal ("oats", saved "Oats with milk"). */
export interface SavedSuggestion { food_name: string; saved_id: string; saved_name: string }

/** A saved meal as card lines, one serving, the same numbers logSavedMeal
 *  writes. Marked as the user's own (manual) and named after the saved meal. */
export function savedMealAsItems(saved: SavedMeal, mealType: MealType): ParsedMealItem[] {
  // A saved meal's line keeps its own origin; saving a meal is not typing it.
  const base = {
    source: 'manual' as const, assumption: null, confidence: 'high' as const, meal_type: mealType, saved_meal: saved.name,
    copied_from: 'saved_meal' as const, origin: 'unknown' as FoodOrigin,
  };
  if (saved.kind === 'recipe' || saved.items.length === 0) {
    const f = saved.kind === 'recipe' && saved.servings > 0 ? 1 / saved.servings : 1;
    return [{
      food_id: null, food_name: saved.name, quantity: 1, serving_label: saved.serving_label ?? 'serving', grams: 0,
      kcal: Math.round(saved.kcal * f), protein_g: r1(saved.protein_g * f), carb_g: r1(saved.carb_g * f), fat_g: r1(saved.fat_g * f),
      fiber_g: null, ...base,
    }];
  }
  return saved.items.map((it) => ({
    food_id: it.food_id, food_name: it.food_name, quantity: num(it.quantity) || 1, serving_label: it.serving_unit,
    grams: num(it.grams_logged), kcal: num(it.kcal), protein_g: num(it.protein_g), carb_g: num(it.carb_g), fat_g: num(it.fat_g),
    fiber_g: it.fiber_g == null ? null : num(it.fiber_g), ...base,
    origin: isFoodOrigin((it as { origin?: unknown }).origin) ? (it as { origin: FoodOrigin }).origin : 'unknown',
  }));
}

/**
 * Shape an edge response into a ParseMealResult.
 *
 * Extracted so the JSON path and the SSE `end` frame cannot drift: they carry
 * the SAME payload, and two copies of this mapping is how a new field ends up
 * honoured on one path and silently dropped on the other.
 */
function toParseResult(data: any): ParseMealResult {
  if (data?.create && typeof data.create.tool === 'string' && data.create.input && typeof data.create.input === 'object') {
    return { kind: 'create', tool: data.create.tool, input: data.create.input };
  }
  if (data?.declined?.message) {
    const p = data?.proposal;
    const proposal = p && Array.isArray(p.items) && p.items.length > 0
      // null fallback on purpose. A proposal line has no section of its own:
      // it REPLACES a line on the card and belongs wherever that line is, so
      // guessing here (the default is 'snack') would re-file a breakfast item
      // the moment the user accepted better numbers for it. onAcceptProposal
      // does the inheriting; a null section is how it knows to.
      ? { items: (p.items as any[]).map((i) => toParsedItem(i, null)), note: String(p.note ?? tr('Use these numbers')) }
      : null;
    return {
      kind: 'declined',
      message: String(data.declined.message),
      proposal,
      cleared: data.declined.cleared === true,
      coachCard: readCoachCard(data.declined.coach_card),
      ...(data.declined.coach_answer === true ? { answers: true } : {}),
      pendingMeal: data.declined.pending_meal?.status === 'awaiting_clarification' &&
          typeof data.declined.pending_meal.text === 'string' && typeof data.declined.pending_meal.question === 'string'
        ? {
            status: 'awaiting_clarification',
            text: data.declined.pending_meal.text.slice(0, 2000),
            question: data.declined.pending_meal.question.slice(0, 400),
            ...(data.declined.pending_meal.origin === 'agent' ? { origin: 'agent' as const } : {}),
          }
        : null,
    };
  }
  const parsed = data?.parsed;
  if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    return { kind: 'error', message: tr('Drona AI could not read that one. Give it another shot.') };
  }
  const mealType: MealType =
    parsed.meal_type === 'breakfast' || parsed.meal_type === 'lunch' ||
    parsed.meal_type === 'dinner' || parsed.meal_type === 'snack'
      ? parsed.meal_type : 'snack';
  // "Just log it": the server wrote the diary and says which rows, or says why
  // it did not. Absent on a review-mode response.
  const rawLogged = data?.logged;
  const logged: LoggedParseRef | null = rawLogged && Array.isArray(rawLogged.sections)
    ? {
      sections: (rawLogged.sections as any[]).flatMap((s) => (
        typeof s?.meal_id === 'string' && Array.isArray(s.entry_ids)
          ? [{
            mealType: isMealType(s.meal_type) ? s.meal_type : mealType,
            mealId: String(s.meal_id),
            entryIds: (s.entry_ids as unknown[]).map(String),
            createdMeal: s.created_meal === true,
          }]
          : []
      )),
    }
    : null;
  const skipped = data?.auto_log_skipped;
  return {
    kind: 'parsed',
    ...(data.coach_answer === true ? { answers: true } : {}),
    meal: {
      meal_type: mealType,
      items: (parsed.items as any[]).map((i) => toParsedItem(i, mealType)),
      drona_line: String(parsed.drona_line ?? tr('Here it is. Keep the protein coming.')),
      corrects_previous: parsed.corrects_previous === true,
      continued_pending: parsed.continued_pending === true,
    },
    logged,
    autoLogSkipped: skipped === 'declined' || skipped === 'implausible' || skipped === 'write_error' ? skipped : null,
    savedSuggestions: Array.isArray(data?.saved_suggestions)
      ? (data.saved_suggestions as any[]).flatMap((x) => (
        typeof x?.food_name === 'string' && typeof x?.saved_id === 'string' && typeof x?.saved_name === 'string'
          ? [{ food_name: x.food_name, saved_id: x.saved_id, saved_name: x.saved_name }]
          : []
      ))
      : [],
    ...(typeof data?.photo_text === 'string' && data.photo_text.trim() ? { photoText: data.photo_text.trim().slice(0, 2000) } : {}),
  };
}

/** What the card can show before the meal is finished. */
export interface StreamedItem {
  name: string;
  quantity: number;
  unit: string;
  /** The model's own guess for the whole line, from the naming call. The
   *  shimmering numbers animate toward THESE, so they approach something true
   *  rather than spinning at nothing. Null when the model gave no usable
   *  estimate, in which case the row shimmers without a target.
   *
   *  All four move together. A row that settles a calorie count while its
   *  macros sit blank reads as broken, and showing the same four fields the
   *  final row shows is what stops the card resizing when the catalog answers. */
  est_kcal: number | null;
  est_protein_g: number | null;
  est_carb_g: number | null;
  est_fat_g: number | null;
}

/** "Just log it" request fields. `tz_offset_min` lets the server turn the
 *  diary day into the user's local window for its meals lookup, the same
 *  window dayRange() draws here. */
function autoLogFields(auto: { clientId: string; logDate: string } | null | undefined, now: Date) {
  return auto
    ? { auto_log: true, client_id: auto.clientId, log_date: auto.logDate, tz_offset_min: now.getTimezoneOffset() }
    : {};
}

/** The stream dropped after the request left. In "Just log it" the server
 *  keeps working without us, so re-sending here would only race it; the
 *  pending list settles it on the next look at the diary. */
const sentResult = (): ParseMealResult => ({
  kind: 'sent',
  message: tr('Sent. Drona AI is adding it to your diary; give it a moment.'),
});

/** The stream dropped and the user stayed away past RESEND_MAX_WAIT_MS
 *  (lib/netRetry): no resend, they send it again if they still want it. */
const awayResult = (): ParseMealResult => ({
  kind: 'error',
  message: coachErrorMessage('Network error: connection lost while away'),
  failure: { reason: 'connection_lost', wentBackground: true, retried: false },
});

/**
 * Fast mode over SSE: rows appear as soon as the names are known (~1.2s),
 * numbers settle when the catalog answers (~300ms later).
 *
 * Falls back to the plain JSON parseMeal on ANY streaming failure - no body,
 * a malformed frame, a mid-stream disconnect, or a server `error` event. A
 * user whose network dislikes long-lived responses gets the old behaviour
 * rather than an error, and the only cost is the wait they would have had
 * anyway.
 *
 * ONE EXCEPTION: a "Just log it" send (args.autoLog) whose stream drops AFTER
 * the request left comes back as `sent`, not as a second parse. The server
 * keeps working after the client hangs up in that mode and writes the diary
 * itself, so re-sending would race it; the pending list (lib/autoLog) settles
 * what happened on the next look at the diary.
 *
 * ABANDONED PARSES ARE CANCELLED, ON BOTH SIDES. Pass an AbortSignal and
 * navigating away (or discarding the card) aborts the request; the edge
 * function's stream has a `cancel()` handler that turns that disconnect into an
 * AbortSignal on its own model calls (see index.ts and ParseMealDeps.abortSignal).
 * Client-side abort alone was only half of it: the app stopped reading while
 * the server finished every Anthropic call, spending real tokens on a result
 * nobody would ever see.
 *
 * The server also emits a `fill` event, deliberately ignored here: it carries
 * the same payload as `end` and is sent immediately before it, so handling it
 * would repaint the card twice with identical data.
 */
export async function parseMealStreaming(
  supabase: Supa,
  args: Parameters<typeof parseMeal>[1],
  onItems: (items: StreamedItem[]) => void,
  signal?: AbortSignal,
  /** What Drona is doing right now on a multi-step message ("Checking
   *  yesterday's breakfast"). Only the food agent sends these. */
  onStatus?: (label: string) => void,
): Promise<ParseMealResult> {
  const text = args.text.trim();
  if (!text) return { kind: 'error', message: tr('Type what you ate first.') };

  // A correction, question or removal must NOT take the fast path: it needs the
  // full pipeline to read intent. Same rule the server enforces; checked here
  // too so we do not even open a stream we know will be ignored.
  if (args.previous && args.previous.items.length > 0) return parseMeal(supabase, { ...args, signal });

  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // When the app left the screen during this send (lib/netRetry). Its one
  // listener is dropped after ten minutes at most; no path here runs longer
  // and still resends.
  const streamWatch = backgroundWatch(AppState);
  setTimeout(() => streamWatch.stop(), 10 * 60_000);

  try {
    // Clerk owns the session; nothing is ever written to Supabase auth, so
    // `supabase.auth.getSession()` returns null for a signed-in user and every
    // stream fell back to the JSON path below without a trace.
    const token = await getSupabaseAccessToken();
    if (!token) return parseMeal(supabase, { ...args, signal });

    // Region pin, matching what supabase-js sends for FunctionRegion.UsEast1:
    // the x-region header below AND this query parameter. VERIFIED working
    // (curl shows x-sb-edge-region flip to us-east-1 with either one, and the
    // device trace agrees: pre_parse 1290->442ms, verifyItems 255->30ms).
    // An earlier round concluded "the pin does not work" - that test ran on a
    // stale bundle from a dead Metro watcher, not on this code.
    //
    // An expired token from Clerk's cache gets one retry with a fresh one
    // (lib/authRetry.ts) before the JSON fallback below: the 401 comes before
    // any parse starts, so the resend is safe even in "Just log it".
    const send = (t: string) => expoFetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/ai-coach?forceFunctionRegion=us-east-1`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${t}`,
        'Content-Type': 'application/json',
        'x-region': 'us-east-1',
      },
      signal,
      body: JSON.stringify({
        mode: 'parse_meal',
        ...languageField(),
        // `mode` dispatches the handler; `speed` picks the tier inside it. They
        // are separate fields on purpose - folding the tier into `mode` is what
        // made streaming unreachable, since `mode` is always 'parse_meal' here.
        speed: args.speed === 'auto' ? 'auto' : 'fast',
        stream: true,
        // This build can draw a save card in the food bar. Builds without this
        // flag get a create served as a log, because they have nothing to draw
        // one with (see clientSupportsFoodCreate in the edge function).
        supports: supportsOf(args.coachCards),
        text,
        ...(args.typedText ? { typed_text: args.typedText } : {}),
        local_hour: now.getHours(),
        local_date: localDate,
        ...(args.mealHint ? { meal_hint: args.mealHint } : {}),
        ...(args.turns && args.turns.length > 0
          ? { recent_turns: args.turns.slice(-FOOD_TURNS_KEPT).map((t) => ({ role: t.role, text: t.text.slice(0, FOOD_TURN_CHARS) })) }
          : {}),
        ...(args.pendingMeal ? { pending_meal: args.pendingMeal } : {}),
        ...(args.thread ? { thread: args.thread } : {}),
        ...autoLogFields(args.autoLog, now),
      }),
    });
    const res = await sendStreamWithFreshTokenRetry(send, token, getFreshSupabaseAccessToken);
    // A non-2xx is decided before any parse starts (auth, cap, rate limit), so
    // the JSON path can take over safely even in "Just log it": nothing has
    // been written and nothing is still running.
    if (!res.ok || !res.body) return parseMeal(supabase, { ...args, signal });

    // Abort releases the socket, which is what tells the edge function nobody
    // is listening. Without it the server finishes the whole model call for a
    // client that walked away - billed compute for a result no one sees.
    const reader = res.body.getReader();
    signal?.addEventListener('abort', () => { void reader.cancel().catch(() => {}); }, { once: true });
    const dec = new TextDecoder();
    let buf = '';
    let final: ParseMealResult | null = null;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf('\n\n')) !== -1) {
        const frame = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = frame.split('\n').find((l) => l.startsWith('event:'))?.slice(6).trim();
        const raw = frame.split('\n').find((l) => l.startsWith('data:'))?.slice(5).trim();
        if (!ev || !raw) continue;
        let payload: any;
        try { payload = JSON.parse(raw); } catch { continue; }
        if (ev === 'items' && Array.isArray(payload.items)) {
          const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : null);
          onItems(payload.items.map((i: any) => ({
            name: String(i.name ?? ''),
            quantity: Number(i.quantity) || 1,
            unit: String(i.unit ?? 'serving'),
            est_kcal: num(i.est_kcal),
            est_protein_g: num(i.est_protein_g),
            est_carb_g: num(i.est_carb_g),
            est_fat_g: num(i.est_fat_g),
          })));
        } else if (ev === 'status' && typeof payload.label === 'string') {
          onStatus?.(payload.label.slice(0, 80));
        } else if (ev === 'end') {
          final = toParseResult(payload);
        } else if (ev === 'error') {
          // Fall back like every other stream failure does. The docstring has
          // always claimed "ANY streaming failure" falls back, and this branch
          // was the one exception: a transient mid-stream error that the
          // buffered path would have answered fine became a dead end for the
          // user. The 200 is already sent, so this costs the wait again - the
          // same cost the truncated-stream path below already accepts.
          return parseMeal(supabase, { ...args, signal, resent: true });
        }
      }
    }
    // A stream that ended without an `end` frame is a truncated response, not a
    // parse. Re-running costs a wait; showing a half-meal costs trust. Both
    // outcomes take the same road - a stream that never produced a final frame
    // is unusable whether or not it painted rows first - so this is one call,
    // not a ternary onto itself.
    // In "Just log it" the server is still working on the parse we just lost
    // sight of, so a second send would only race it; see sentResult.
    if (!final) {
      if (args.autoLog) return sentResult();
      // A cut stream is nearly always the app leaving the screen. Resending
      // before it is back only fails again (lib/netRetry).
      const waitFrom = Date.now();
      if (!(await whenActive(AppState, signal))) return { kind: 'error', message: 'Cancelled.' };
      if (awayTooLong(streamWatch.since() ?? waitFrom, Date.now(), RESEND_MAX_WAIT_MS + RESUME_SETTLE_MS)) return awayResult();
      return parseMeal(supabase, { ...args, signal, resent: true });
    }
    return final;
  } catch (e) {
    // A deliberate abort is not a failure to retry: the caller has moved on, so
    // falling back would start a SECOND full parse for a card nobody is
    // watching - the exact waste the abort exists to prevent.
    //
    // But "the caller moved on" does NOT mean the send did. In "Just log it"
    // the request has already left and the server finishes without us, so an
    // abort answers `sent` like every other exit here rather than "Cancelled."
    // - a word that promises nothing was logged while the diary fills anyway.
    // Masked today because every deliberate abort in auto mode is preceded by a
    // parseTokenRef bump, so the stale result is dropped before it is read. The
    // asymmetry was still a footgun: it made this one branch depend on ordering
    // three files away rather than on the rule the comment beside it states.
    if (signal?.aborted || (e as { name?: string })?.name === 'AbortError') {
      return args.autoLog ? sentResult() : { kind: 'error', message: 'Cancelled.' };
    }
    // Same rule as the truncated stream above: in "Just log it" the request
    // may well have reached the server, which finishes without us.
    if (args.autoLog) return sentResult();
    // Same wait as a cut stream: no resend while the app is away.
    if (isDropped(String((e as { message?: string })?.message ?? e))) {
      const waitFrom = Date.now();
      if (!(await whenActive(AppState, signal))) return { kind: 'error', message: 'Cancelled.' };
      if (awayTooLong(streamWatch.since() ?? waitFrom, Date.now(), RESEND_MAX_WAIT_MS + RESUME_SETTLE_MS)) return awayResult();
    }
    return parseMeal(supabase, { ...args, signal, resent: true });
  }
}

/** Call the ai-coach edge function in parse_meal mode. The Clerk JWT rides on
 *  the client's fetch wrapper automatically, so a signed-out client (base anon
 *  client) would 401 — callers gate on isSignedIn before invoking. */
export async function parseMeal(
  supabase: Supa,
  args: ParseMealArgs,
): Promise<ParseMealResult> {
  // A drop (the phone locked, the app went to the background, the signal
  // blinked) is sent ONE more time, once the app is back on screen
  // (lib/netRetry). The server saw no error in these cases; the phone lost the
  // answer. "Just log it" is safe to resend: its clientId makes the server
  // write the diary once.
  // A non-auto send that was dropped after the server finished counts once
  // more against a free cap: the same as the user tapping Retry, which is
  // what they had to do before.
  const watch = backgroundWatch(AppState);
  try {
    const { result: res, retried, aborted } = await resendDropOnce({
      app: AppState,
      signal: args.signal,
      alreadyResent: args.resent,
      run: () => parseMealOnce(supabase, args),
      dropDetail: (r) => (r.kind === 'error' ? r.detail ?? null : null),
    });
    // Cancelled while away: the caller has moved on.
    if (aborted) return { kind: 'error', message: 'Cancelled.' };
    if (res.kind !== 'error') return res;
    const { detail, ...rest } = res;
    return detail
      ? { ...rest, failure: { reason: failureReason(detail), wentBackground: watch.left(), retried } }
      : rest;
  } finally {
    watch.stop();
  }
}

type ParseMealArgs = {
    text: string;
    mealHint?: MealType | null;
    /** The still-unlogged parse on screen, if any. Sending it lets a follow-up
     *  ("make it a small one", "actually 2") correct that meal instead of being
     *  read as a brand new one. The server resolves a pure serving/quantity
     *  change without a second model call, so refining is cheaper than parsing. */
    previous?: { text: string; words?: string; items: ParsedMealItem[] } | null;
    /** Index in previous.items of the line the user tapped "double check" on.
     *  The server then looks up only that line. */
    researchLine?: number | null;
    /** Original food retained even when parsing stopped before producing items. */
    pendingMeal?: PendingFoodMeal | null;
    /** Recent turns of this logging conversation, oldest first. Lets a bare
     *  "yes" answer whatever Drona just offered. */
    turns?: { role: 'user' | 'drona'; text: string }[];
    /** "Just log it": ask the server to write the diary itself. `clientId` is
     *  a fresh uuid per send (the idempotency key: a Retry re-uses it and the
     *  server writes once), `logDate` the diary day (YYYY-MM-DD) to land on. */
    autoLog?: { clientId: string; logDate: string } | null;
    /** This caller can draw a save card. ONLY the food bar sets it. Food
     *  search's "Ask Drona" is a one-food lookup with nowhere to put a save
     *  card, so it must not claim it can and gets a create served as a log. */
    canCreate?: boolean;
  /** The caller can open one of Drona's change cards (lib/coachSeed). */
  coachCards?: boolean;
  /** The message as typed, when `text` is that without its day (lib/logDay). */
  typedText?: string | null;
    /** Pipeline tier. Omitted means smart, which is what every existing caller
     *  wants and what the server assumes when the field is absent. 'super' is
     *  Precise, 'auto' is Auto. What a message says: lib/parseSpeed messageSpeed.
     *  The stream reads it too: 'auto' streams as Auto, anything else as Quick. */
    speed?: 'super' | 'fast' | 'auto';
    /** The mode the user picked in the food box, sent on EVERY message, first
     *  or correction. `speed` cannot carry it: a Precise correction sends no
     *  speed on purpose (it stays on the smart pipeline). The server routes a
     *  Precise thread's later messages on this (FOOD_AGENT_LATER, step 2). */
    tier?: 'precise' | 'quick' | 'auto';
    /** The food box thread this message belongs to (lib/foodThread.ts). The
     *  server keeps a durable copy under it when FOOD_THREADS is on or shadow,
     *  and ignores it otherwise. */
    thread?: FoodThreadSend | null;
    /** Meal photos (lib/foodPhoto), resized and JPEG encoded. `text` is then
     *  the user's note and may be empty. Only the food box sends these. */
    images?: { media_type: 'image/jpeg'; data: string; scale?: PhotoScale }[] | null;
    /** Cancels a resend that waits for the app to come back. Never sent. */
    signal?: AbortSignal;
    /** This call is already the second send of the message (the stream's
     *  fallback after the request left), so a drop here is not sent a third
     *  time. Never sent. */
    resent?: boolean;
};

async function parseMealOnce(supabase: Supa, args: ParseMealArgs): Promise<ParseMealResult> {
  const text = args.text.trim();
  const images = args.images && args.images.length > 0 ? args.images : null;
  if (!text && !images) return { kind: 'error', message: tr('Type what you ate first.') };

  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  let data: any;
  try {
    const res = await supabase.functions.invoke('ai-coach', {
      // Pin execution to us-east-1 (the DB + Anthropic region). By default the
      // function runs nearest the USER (ap-south-1 for India), so every DB query
      // and both model calls cross India->US; co-locating removes that on the
      // many internal round trips, at the cost of one cross-ocean user hop.
      // Measured: pre_parse 1.3s -> 0.34s, total ~8s -> ~5s for a 2-item meal.
      region: FunctionRegion.UsEast1,
      body: {
        mode: 'parse_meal',
        ...languageField(),
        // A caller that can't draw a save card claims only what it sends.
        ...(args.canCreate ? { supports: supportsOf(args.coachCards) } : images ? { supports: [FOOD_PHOTO_CAPABILITY, PHOTO_KEPT_CAPABILITY] } : {}),
        text,
        ...(args.typedText ? { typed_text: args.typedText } : {}),
        ...(images ? { images: images.map((i) => ({ media_type: i.media_type, data: i.data, ...(i.scale ? { scale: i.scale } : {}) })) } : {}),
        local_hour: now.getHours(),
        local_date: localDate,
        // Tier rides its OWN field: `mode` is the dispatch value and reading the
        // tier off it is the gate that could never open (see index.ts). Absent
        // = smart, which is every caller that does not ask.
        ...(args.speed ? { speed: args.speed } : {}),
        // The picked mode, apart from the pipeline tier (see `tier` above).
        ...(args.tier ? { tier: args.tier } : {}),
        ...(args.mealHint ? { meal_hint: args.mealHint } : {}),
        ...(args.turns && args.turns.length > 0
          ? { recent_turns: args.turns.slice(-FOOD_TURNS_KEPT).map((t) => ({ role: t.role, text: t.text.slice(0, FOOD_TURN_CHARS) })) }
          : {}),
        ...(args.pendingMeal ? { pending_meal: args.pendingMeal } : {}),
        ...(args.thread ? { thread: args.thread } : {}),
        ...autoLogFields(args.autoLog, now),
        ...(args.previous && args.previous.items.length > 0
          ? {
            previous_text: args.previous.text,
            // Everything the user wrote for this card; the server prefers it.
            ...(args.previous.words ? { previous_words: args.previous.words } : {}),
            // Only what the server needs to re-target a line: identity, the
            // amount, and where the numbers came from. Macros stay server-side.
            // Macros ride along so the server can hand an UNTOUCHED line back
            // verbatim: a correction replaces the whole meal, so anything it
            // cannot reconstruct would be silently dropped.
            previous_items: args.previous.items.slice(0, CARD_MAX_LINES).map((it, idx) => ({
              food_id: it.food_id,
              food_name: it.food_name,
              quantity: it.quantity,
              serving_label: it.serving_label,
              grams: it.grams,
              kcal: it.kcal,
              protein_g: it.protein_g,
              carb_g: it.carb_g,
              fat_g: it.fat_g,
              fiber_g: it.fiber_g,
              source: it.source,
              // Sent so a correction does not collapse a full-day log into one
              // section: the server rebuilds every line from these.
              meal_type: it.meal_type,
              assumption: it.assumption,
              confidence: it.confidence,
              // The user's words for the line, so a double check looks up what
              // they named rather than the row that may be the mistake.
              ...(it.said_name ? { said_name: it.said_name } : {}),
              ...(it.source_site ? { source_site: it.source_site } : {}),
              // Where the numbers came from, so a line kept through a
              // correction keeps its origin (an older server ignores these).
              ...(it.origin ? { origin: it.origin } : {}),
              ...(it.copied_from ? { copied_from: it.copied_from } : {}),
              ...(it.recipe ? { recipe: it.recipe } : {}),
              ...(idx === args.researchLine ? { research: true } : {}),
            })),
            // How many lines the card really has, so the server can tell a
            // whole card from one cut at CARD_MAX_LINES.
            previous_items_total: args.previous.items.length,
          }
          : {}),
      },
    });
    // Never hand the raw edge-function error to the card — it carries HTTP
    // statuses and provider error bodies. The helper pulls the real reason off
    // error.context for the log and returns user-safe copy.
    if (res.error) {
      // A 402 is the paywall, not a breakage. Checked BEFORE the message
      // helper, which buckets every non-2xx into "something broke on my end".
      const cap = await coachInvokeCapSignal(res.error);
      // Both kinds are paywalls. Handling only 'cap' would let a pro_required
      // 402 fall through to the generic "something broke" line, which is the
      // exact bug this branch exists to fix.
      if (cap) return { kind: 'cap', scope: cap.kind === 'pro' ? 'pro' : 'free', used: cap.used, limit: cap.limit };
      const { message, detail } = await coachInvokeError(res.error);
      return { kind: 'error', message, detail };
    }
    data = res.data;
  } catch (e) {
    return {
      kind: 'error',
      message: tr('No connection. Type it again when you are back online.'),
      detail: `Network error: ${String((e as { message?: string })?.message ?? e)}`,
    };
  }

  return toParseResult(data);
}

/** One diary section written by a parsed meal — the ids needed to Undo it. */
export interface LoggedSectionRef {
  mealType: MealType;
  mealId: string;
  entryIds: string[];
  createdMeal: boolean; // true if we created the meal row (so Undo can remove it)
}

/** The result of writing a parsed meal. One entry per section it touched:
 *  a single-meal message has one, "eggs for breakfast, dal at lunch" has two. */
export interface LoggedParseRef {
  sections: LoggedSectionRef[];
}

/** The sections a parsed meal's lines fall into, in first-seen order. Each
 *  line carries its own meal_type (server-stamped); the meal-level field is
 *  only the fallback for a line that somehow lacks one. */
export function sectionsOfItems(items: ParsedMealItem[], fallback: MealType): MealType[] {
  const seen: MealType[] = [];
  for (const it of items) {
    const m = it.meal_type ?? fallback;
    if (!seen.includes(m)) seen.push(m);
  }
  return seen.length ? seen : [fallback];
}

/** The same rule for a whole parsed meal, whose own meal_type is the fallback. */
export function sectionsOf(meal: ParsedMeal): MealType[] {
  return sectionsOfItems(meal.items, meal.meal_type);
}

/** Log a parsed meal, one section at a time, with the parser's FINAL macros.
 *  The lines are in the diary when this returns (lib/foodOutbox saves them
 *  behind it), and the ref's ids already work for Undo. */
/** Answers in the same tick, no promise: the caller's own screen changes (close
 *  the card, add the Undo) then land in ONE draw with the new lines. */
export function logParsedMeal(
  supabase: Supa,
  meal: ParsedMeal,
  date: Date = getLogDate(),
  /** How the user got here. Food detail reuses this writer for a single
   *  catalog item, which is a search log, not an AI parse. 'pattern' (a
   *  suggestion from the user's own habits) and 'copy_day' (copied from the
   *  day before) re-log earlier lines; those carry `relog` and keep their
   *  original labels. */
  via: 'ai' | 'search' | 'drona_search' | 'pattern' | 'copy_day' = 'ai',
): { ref?: LoggedParseRef; error?: string } {
  const done: LoggedSectionRef[] = [];
  for (const section of sectionsOf(meal)) {
    const lines = meal.items.filter((it) => (it.meal_type ?? meal.meal_type) === section);
    const r = logSection(section, lines, date);
    if (!r.ref) return { error: r.error ?? tr('Could not add that') };
    done.push(r.ref);
  }
  noteFoodLogged();
  track('meal_logged', {
    method: via,
    item_count: meal.items.length,
    kcal: Math.round(meal.items.reduce((t, it) => t + (it.kcal ?? 0), 0)),
    meal_type: meal.meal_type ?? null,
    section_count: done.length,
  });
  return { ref: { sections: done } };
}

function logSection(mealType: MealType, items: ParsedMealItem[], date: Date) {
  return logRows(mealType, date, items.map((it) => ({
    food_id: it.food_id,
    food_name: it.food_name,
    quantity: it.quantity,
    serving_unit: it.serving_label,
    // 0 means "no weight known" (a saved line from a quick add or a recipe).
    // The column allows null or > 0, never 0 (migration 0069), so 0 is null here.
    grams_logged: it.grams > 0 ? r1(it.grams) : null,
    kcal: r0(it.kcal), protein_g: r1(it.protein_g), carb_g: r1(it.carb_g), fat_g: r1(it.fat_g),
    // The parser returns fiber per line; sugar/sat_fat/sodium aren't parsed, so
    // they stay null (meal_entries snapshot columns are nullable as of 0069).
    fiber_g: it.fiber_g == null ? null : r1(it.fiber_g),
    sugar_g: null, sat_fat_g: null, sodium_mg: null,
    // A re-logged line keeps its original label and tier (see `relog` and
    // relogColumns). Every row names `tier`, null when unknown, so the bulk
    // insert's columns agree; the BEFORE INSERT stamp trigger only skips a
    // non-null tier, so a null one is still filled as before.
    ...relogColumns(it.source, it.relog),
    // Where the macros came from (catalog / off / web / estimate) so the diary can
    // later tell a real label/web hit from a pure estimate (migration 0076).
    source: it.source,
    ...originColumns(it),
  })));
}

/** Undo a logged meal: its lines go from every section it wrote, and each meal
 *  row too once it is empty. An error means they are still in the diary. */
export async function undoParsedMeal(supabase: Supa, ref: LoggedParseRef): Promise<{ error?: string }> {
  return undoEntries(supabase, ref.sections.flatMap((s) => s.entryIds));
}

/** Take lines off the diary by id. Those still waiting in the outbox need no
 *  internet for it; the rest leave the screen now and come back on an error. */
export async function undoEntries(supabase: Supa, ids: string[]): Promise<{ error?: string }> {
  const saved = foodOutbox.takeOff(ids);
  if (saved.length === 0) return {};
  foodOutbox.deleted(saved);
  try {
    await deleteRows(supabase, saved);
  } catch (e) {
    foodOutbox.putBack(saved);
    return { error: (e as { message?: string } | null)?.message ?? tr('Could not remove that') };
  }
  return {};
}

// ── Daily targets (the lifter framing: protein ring + calorie band) ─────────
// Stored as nullable columns on user_profiles; the ai-coach parse_meal fn reads
// them too. When unset we fall back to DEFAULT_TARGETS per-field so the ring
// always has a goal to draw against.
export interface NutritionTargets { kcal: number; protein: number; carb: number; fat: number }
export const DEFAULT_TARGETS: NutritionTargets = { kcal: 2000, protein: 125, carb: 250, fat: 56 };

// Macros carry the calories, so a new calorie goal has to move them with it.
// We keep the user's ENERGY SPLIT (the share of the day's kcal from each macro)
// and re-derive grams for the new total, rather than leaving stale grams that
// still add up to the old goal. Shared by the goal sheet and by the coach
// program sync, so both write a consistent set.
export const KCAL_PER_G = { protein: 4, carb: 4, fat: 9 } as const;

export interface EnergySplit { p: number; c: number; f: number }

/** Share of total energy from each macro. Falls back to the default split when
 *  the grams are all zero (nothing to take a ratio of). */
export function energySplit(t: { protein: number; carb: number; fat: number }): EnergySplit {
  const p = t.protein * KCAL_PER_G.protein;
  const c = t.carb * KCAL_PER_G.carb;
  const f = t.fat * KCAL_PER_G.fat;
  const total = p + c + f;
  if (!(total > 0)) {
    const dp = DEFAULT_TARGETS.protein * KCAL_PER_G.protein;
    const dc = DEFAULT_TARGETS.carb * KCAL_PER_G.carb;
    const df = DEFAULT_TARGETS.fat * KCAL_PER_G.fat;
    const dt = dp + dc + df;
    return { p: dp / dt, c: dc / dt, f: df / dt };
  }
  return { p: p / total, c: c / total, f: f / total };
}

/** Grams that hold `split` and add up to `kcal`. Protein and fat round first;
 *  carbs take the leftover so the three land on the goal, not near it. */
export function macrosForKcal(kcal: number, split: EnergySplit): { protein: number; carb: number; fat: number } {
  const protein = Math.max(0, Math.round((kcal * split.p) / KCAL_PER_G.protein));
  const fat = Math.max(0, Math.round((kcal * split.f) / KCAL_PER_G.fat));
  const carb = Math.max(
    0,
    Math.round((kcal - protein * KCAL_PER_G.protein - fat * KCAL_PER_G.fat) / KCAL_PER_G.carb),
  );
  return { protein, carb, fat };
}

/** Calories the three gram targets actually add up to. */
export function macroKcal(t: { protein: number; carb: number; fat: number }): number {
  return t.protein * KCAL_PER_G.protein + t.carb * KCAL_PER_G.carb + t.fat * KCAL_PER_G.fat;
}

/**
 * Fill in only the macros a caller left out, so all four targets add up to
 * `kcal`. Whatever the caller specified is kept EXACTLY; the omitted ones share
 * the calories left over, in the same proportion they had to each other before.
 *
 * This is the partial case `macrosForKcal` cannot express. A coach phase that
 * says "1300 kcal, keep protein at 100" must not have its 100 g overwritten,
 * and must not have carbs and fat derived from a split that still counts the
 * old protein: that lands back on four numbers that do not add up.
 */
export function fillMissingMacros(
  kcal: number,
  given: { protein?: number | null; carb?: number | null; fat?: number | null },
  current: { protein: number; carb: number; fat: number },
): { protein: number; carb: number; fat: number } {
  const KEYS = ['protein', 'carb', 'fat'] as const;
  const out = {
    protein: given.protein ?? current.protein,
    carb: given.carb ?? current.carb,
    fat: given.fat ?? current.fat,
  };
  const missing = KEYS.filter((k) => given[k] == null);
  if (missing.length === 0) return out;

  const fixedKcal = KEYS
    .filter((k) => given[k] != null)
    .reduce((sum, k) => sum + (given[k] as number) * KCAL_PER_G[k], 0);
  // A phase whose explicit macros already exceed its calorie target leaves
  // nothing to share out; zero beats a negative gram target.
  const remaining = Math.max(0, kcal - fixedKcal);

  const raw = missing.map((k) => current[k] * KCAL_PER_G[k]);
  const rawTotal = raw.reduce((a, b) => a + b, 0);
  const weights = rawTotal > 0 ? raw : missing.map((k) => DEFAULT_TARGETS[k] * KCAL_PER_G[k]);
  const wTotal = weights.reduce((a, b) => a + b, 0);
  const share = wTotal > 0 ? weights.map((w) => w / wTotal) : missing.map(() => 1 / missing.length);

  // The last omitted macro takes whatever is left rather than its own rounded
  // share, so the four land ON the target instead of near it.
  let used = 0;
  missing.forEach((k, i) => {
    if (i < missing.length - 1) {
      const grams = Math.max(0, Math.round((remaining * share[i]) / KCAL_PER_G[k]));
      out[k] = grams;
      used += grams * KCAL_PER_G[k];
    } else {
      out[k] = Math.max(0, Math.round((remaining - used) / KCAL_PER_G[k]));
    }
  });
  return out;
}

interface CachedTargets {
  targets: NutritionTargets; isCustom: boolean; fuelDays?: FuelDay[];
  history?: TargetHistoryRow[]; dayTargets?: DayTargetRow[];
}

/** Read the user's daily targets. isCustom = they've set at least one real goal
 *  (vs pure defaults), so the UI can nudge first-timers to set theirs.
 *
 *  `targets` is TODAY's base day. Anything that draws a specific day's ring or
 *  bars reads `targetsOn(date)`, never `targets` directly: fuel days
 *  (lib/fuelDays) add calories on their weekday, and a PAST day is held to the
 *  goal it had then (lib/targetHistory), not to today's. */
export function useNutritionTargets(): {
  targets: NutritionTargets; isCustom: boolean; reload: (opts?: { fresh?: boolean }) => void;
  apply: (t: NutritionTargets) => void;
  fuelDays: FuelDay[];
  applyFuelDays: (days: FuelDay[]) => void;
  targetsOn: (date: Date) => NutritionTargets;
  /** The goal set for this one day only ("... only" on the goal sheet), if any. */
  overrideOn: (date: Date) => NutritionTargets | null;
  applyDayTarget: (dayISO: string, t: NutritionTargets | null) => void;
} {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const clerkId = user?.id ?? null;
  // Seed from the read cache so a cold start paints the user's real goal, not
  // the 2000 kcal default that then snaps to (say) 1600 once the fetch lands.
  const cachedSeed = readCache<CachedTargets>('nutritionTargets', clerkId);
  const [targets, setTargets] = useState<NutritionTargets>(cachedSeed?.targets ?? DEFAULT_TARGETS);
  const [isCustom, setIsCustom] = useState(cachedSeed?.isCustom ?? false);
  const [fuelDays, setFuelDays] = useState<FuelDay[]>(cachedSeed?.fuelDays ?? []);
  const fuelRef = useRef(fuelDays);
  fuelRef.current = fuelDays;
  // The goal as it stood on each past day (0150). Null until read; a failed or
  // missing read leaves past days on today's goal, as they were before.
  const [history, setHistory] = useState<TargetHistoryRow[] | null>(cachedSeed?.history ?? null);
  const historyRef = useRef(history);
  historyRef.current = history;
  // Goals set for one day only (0151). Same fail-open rule as the history.
  const [dayTargets, setDayTargets] = useState<DayTargetRow[]>(cachedSeed?.dayTargets ?? []);
  const dayTargetsRef = useRef(dayTargets);
  dayTargetsRef.current = dayTargets;
  const [tick, setTick] = useState(0);
  // Set by reload({ fresh: true }): the next read skips the shared window.
  const freshNext = useRef(false);
  const reload = useCallback((opts?: { fresh?: boolean }) => {
    if (opts?.fresh === true) freshNext.current = true;
    setTick((t) => t + 1);
  }, []);
  // Optimistic update so the ring/pill reflect a saved goal instantly, without
  // waiting out read-after-write lag on the refetch.
  const apply = useCallback((t: NutritionTargets) => {
    setTargets(t); setIsCustom(true);
    writeCache<CachedTargets>('nutritionTargets', clerkId, {
      targets: t, isCustom: true, fuelDays: fuelRef.current, history: historyRef.current ?? undefined,
      dayTargets: dayTargetsRef.current,
    });
  }, [clerkId]);
  // Optimistic set/clear of one day's goal, so the ring moves on Save.
  const applyDayTarget = useCallback((dayISO: string, t: NutritionTargets | null) => {
    const rest = dayTargetsRef.current.filter((r) => r.day !== dayISO);
    const next = t
      ? [...rest, { day: dayISO, kcal: t.kcal, protein_g: t.protein, carb_g: t.carb, fat_g: t.fat }]
      : rest;
    // Ahead of the render, so a second call in the same tick (a lasting save
    // clears two days) builds on this one instead of putting the first back.
    dayTargetsRef.current = next;
    setDayTargets(next);
    const cur = readCache<CachedTargets>('nutritionTargets', clerkId);
    if (cur) writeCache<CachedTargets>('nutritionTargets', clerkId, { ...cur, dayTargets: next });
  }, [clerkId]);
  const applyFuelDays = useCallback((days: FuelDay[]) => {
    setFuelDays(days);
    const cur = readCache<CachedTargets>('nutritionTargets', clerkId);
    if (cur) writeCache<CachedTargets>('nutritionTargets', clerkId, { ...cur, fuelDays: days });
  }, [clerkId]);
  const targetsOn = useCallback(
    (date: Date) => targetsForDay({
      dayISO: ymd(date),
      todayISO: ymd(new Date()),
      dow: date.getDay(),
      live: targets,
      liveFuel: fuelDays,
      history,
      defaults: DEFAULT_TARGETS,
      overrides: dayTargets,
    }),
    [targets, fuelDays, history, dayTargets],
  );
  const overrideOn = useCallback((date: Date): NutritionTargets | null => {
    const row = dayTargets.find((r) => r.day === ymd(date));
    return row
      ? {
          kcal: Number(row.kcal),
          protein: row.protein_g == null ? targets.protein : Number(row.protein_g),
          carb: row.carb_g == null ? targets.carb : Number(row.carb_g),
          fat: row.fat_g == null ? targets.fat : Number(row.fat_g),
        }
      : null;
  }, [dayTargets, targets]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // The synchronous seed above misses when the cache hasn't hydrated from
      // disk yet (first render after launch), so re-read once it has.
      await hydrateCache(clerkId, ['nutritionTargets']);
      if (cancelled) return;
      const cached = readCache<CachedTargets>('nutritionTargets', clerkId);
      if (cached) {
        setTargets(unlessSame(cached.targets)); setIsCustom(cached.isCustom); setFuelDays(unlessSame(cached.fuelDays ?? []));
        if (cached.history) setHistory(unlessSame(cached.history));
        if (cached.dayTargets) setDayTargets(unlessSame(cached.dayTargets));
      }

      if (!supabase) return;
      // The profile row, the goal history and the one-day goals are each one
      // read shared app-wide (lib/profileReads): the dashboard, the trends
      // card, readiness and this hook in every screen answer from the same
      // rows. A failed history or day-goal read (a build ahead of 0150 / 0151)
      // only loses the past-day goals, never today's.
      // Every write to these tables clears them, so a refocus inside the
      // window reads nothing; a pull (reload({ fresh: true })) reads past it.
      const fresh = freshNext.current;
      freshNext.current = false;
      const settle = <T,>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), () => ({ ok: false as const, v: null }));
      const [profileRes, historyRes, dayRes] = clerkId
        ? await Promise.all([
          settle(loadProfileRow(supabase, clerkId, { fresh })),
          settle(loadTargetHistory(supabase, clerkId, { fresh })),
          settle(loadDayGoals(supabase, clerkId, ymd(new Date()), { fresh })),
        ])
        : [
          await settle((async () => {
            const { data: d } = await supabase.from('user_profiles')
              .select('daily_calorie_target, protein_target_g, carb_target_g, fat_target_g').limit(1).maybeSingle();
            return d as Record<string, unknown> | null;
          })()),
          { ok: false as const, v: null },
          { ok: false as const, v: null },
        ];
      const data = profileRes.ok ? profileRes.v : null;
      // A row read with every column: the fuel days are on it (a database
      // before 0139 just has no such key, and keeps the fuel days we had).
      const fuelRes = clerkId && data && 'calorie_day_boosts' in data
        ? { data: { calorie_day_boosts: data.calorie_day_boosts }, error: null }
        : null;
      if (cancelled || !data) return;
      const d = data as Record<string, unknown>;
      const pick = (v: unknown, def: number) => (v == null ? def : Number(v));
      const next: NutritionTargets = {
        kcal: pick(d.daily_calorie_target, DEFAULT_TARGETS.kcal),
        protein: pick(d.protein_target_g, DEFAULT_TARGETS.protein),
        carb: pick(d.carb_target_g, DEFAULT_TARGETS.carb),
        fat: pick(d.fat_target_g, DEFAULT_TARGETS.fat),
      };
      const nextIsCustom =
        d.daily_calorie_target != null || d.protein_target_g != null ||
        d.carb_target_g != null || d.fat_target_g != null;
      let nextFuel = fuelRef.current;
      if (fuelRes && !fuelRes.error) {
        nextFuel = normalizeFuelDays((fuelRes.data as { calorie_day_boosts?: unknown } | null)?.calorie_day_boosts);
      }
      let nextHistory = historyRef.current;
      if (historyRes.ok) nextHistory = (historyRes.v ?? []) as TargetHistoryRow[];
      // Same goal read again (a refocus): keep the old objects, so the screens
      // that show it do not redraw.
      setTargets(unlessSame(next));
      setIsCustom(nextIsCustom);
      setFuelDays(unlessSame(nextFuel));
      setHistory(unlessSame(nextHistory));
      let nextDays = dayTargetsRef.current;
      if (dayRes.ok) nextDays = (dayRes.v ?? []) as DayTargetRow[];
      setDayTargets(unlessSame(nextDays));
      writeCache<CachedTargets>('nutritionTargets', clerkId, {
        targets: next, isCustom: nextIsCustom, fuelDays: nextFuel, history: nextHistory ?? undefined,
        dayTargets: nextDays,
      });
    })();
    return () => { cancelled = true; };
  }, [supabase, clerkId, tick]);

  // Refetch when a consuming screen regains focus, so the dashboard FUEL card
  // reflects a goal set on the nutrition screen the moment the user returns.
  const firstFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) { firstFocus.current = false; return; }
      reload();
    }, [reload]),
  );

  return { targets, isCustom, reload, apply, fuelDays, applyFuelDays, targetsOn, overrideOn, applyDayTarget };
}

/** "<day> only": a goal for one local day. The plan and the profile are untouched. */
export async function saveDayTarget(
  supabase: Supa,
  clerkId: string,
  dayISO: string,
  t: NutritionTargets,
): Promise<{ error?: string }> {
  const { error } = await supabase.from('user_day_targets').upsert({
    user_id: clerkId, day: dayISO, kcal: t.kcal, protein_g: t.protein, carb_g: t.carb, fat_g: t.fat,
  }, { onConflict: 'user_id,day' });
  invalidateProfile(clerkId);
  return error ? { error: error.message } : {};
}

/** Drop a day's one-day goal, so the day reads the lasting goal again. */
export async function clearDayTarget(
  supabase: Supa,
  clerkId: string,
  dayISO: string,
): Promise<{ error?: string }> {
  const { error } = await supabase.from('user_day_targets').delete().eq('user_id', clerkId).eq('day', dayISO);
  invalidateProfile(clerkId);
  return error ? { error: error.message } : {};
}

/** Persist the user's fuel days (an empty list clears them). With `phaseId`
 *  (an edit made on Goal & Plan) the current phase's plan is updated too, so
 *  the plan and the live days say the same thing and Drona refines from it. */
export async function saveFuelDays(
  supabase: Supa,
  clerkId: string,
  days: FuelDay[],
  phaseId?: string | null,
): Promise<{ error?: string }> {
  const clean = normalizeFuelDays(days);
  // Two writes, not one transaction. Remember the live value first, so a
  // failed phase write can put it back: otherwise the sheet says "did not
  // save" while the live days changed and the plan did not.
  let before: unknown = null;
  if (phaseId) {
    const { data, error: readErr } = await supabase
      .from('user_profiles').select('calorie_day_boosts').eq('clerk_user_id', clerkId).maybeSingle();
    if (readErr) return { error: readErr.message };
    before = (data as { calorie_day_boosts?: unknown } | null)?.calorie_day_boosts ?? null;
  }
  const { error } = await supabase.from('user_profiles').upsert({
    clerk_user_id: clerkId,
    calorie_day_boosts: clean.length > 0 ? clean : null,
  }, { onConflict: 'clerk_user_id' });
  // The shared profile row (and the goal history its trigger keeps) is stale.
  invalidateProfile(clerkId);
  if (error) return { error: error.message };
  if (phaseId) {
    const { error: phaseErr } = await supabase
      .from('coach_program_phases')
      .update({ diet_fuel_days: clean })
      .eq('id', phaseId);
    // The phase's fuel days are part of the cached program (Goal & Plan).
    invalidateUserProgram(clerkId);
    if (phaseErr) {
      await supabase.from('user_profiles')
        .update({ calorie_day_boosts: before })
        .eq('clerk_user_id', clerkId);
      invalidateProfile(clerkId);
      return { error: phaseErr.message };
    }
  }
  return {};
}

/**
 * Save the fuel days PLANNED for a phase that has not started: only
 * coach_program_phases.diet_fuel_days, never the live days (those belong to
 * the phase running now, and the planned ones go live when this phase does).
 */
export async function savePlannedFuelDays(
  supabase: Supa,
  clerkId: string,
  phaseId: string,
  days: FuelDay[],
): Promise<{ error?: string }> {
  const { error } = await supabase
    .from('coach_program_phases')
    .update({ diet_fuel_days: normalizeFuelDays(days) })
    .eq('id', phaseId);
  // The phase's fuel days are part of the cached program (Goal & Plan).
  invalidateUserProgram(clerkId);
  return error ? { error: error.message } : {};
}

/** Persist daily targets to user_profiles (upsert on clerk_user_id, like the
 *  profile screen). Pass the Clerk id from useClerkUser().user?.id. */
export async function saveNutritionTargets(
  supabase: Supa,
  clerkId: string,
  t: NutritionTargets,
): Promise<{ error?: string }> {
  const { error } = await supabase.from('user_profiles').upsert({
    clerk_user_id: clerkId,
    daily_calorie_target: t.kcal,
    protein_target_g: t.protein,
    carb_target_g: t.carb,
    fat_target_g: t.fat,
  }, { onConflict: 'clerk_user_id' });
  invalidateProfile(clerkId);
  return error ? { error: error.message } : {};
}

// ── Saved meals + recipes (P3: create once, re-log in one tap) ──────────────
// A 'meal' is a named bundle of foods (logging expands to one meal_entry each);
// a 'recipe' is a batch you portion out (logging inserts a single per-serving
// entry named after the recipe). Cached macros are the WHOLE-batch totals, so
// per-serving = totals / servings for both (meal servings = 1).

export interface SavedMealItem {
  food_id: string | null;
  food_name: string;
  quantity: number;
  serving_unit: string;
  grams_logged: number | null;
  kcal: number; protein_g: number; carb_g: number; fat_g: number;
  fiber_g: number | null;
  /** saved_meal_items.origin (step 4); null on a line saved before it. */
  origin?: FoodOrigin | null;
}
export interface SavedMeal {
  id: string;
  name: string;
  kind: 'meal' | 'recipe';
  servings: number;
  serving_label: string | null;
  kcal: number; protein_g: number; carb_g: number; fat_g: number; // whole-batch totals
  items: SavedMealItem[];
  created_at: string;
}

/** Create a saved meal/recipe from parsed items. Header caches the summed
 *  whole-batch macros; items copy the parse snapshot. */
export async function createSavedMeal(
  supabase: Supa,
  args: { name: string; kind: 'meal' | 'recipe'; servings: number; serving_label: string | null; items: ParsedMealItem[] },
): Promise<{ id?: string; error?: string }> {
  const items = args.items;
  if (items.length === 0) return { error: tr('Nothing to save') };
  const sum = items.reduce(
    (a, it) => ({
      kcal: a.kcal + num(it.kcal), protein: a.protein + num(it.protein_g),
      carb: a.carb + num(it.carb_g), fat: a.fat + num(it.fat_g),
    }),
    { kcal: 0, protein: 0, carb: 0, fat: 0 },
  );
  const { data: created, error } = await supabase.from('saved_meals').insert({
    name: args.name.trim().slice(0, 80) || 'Saved meal',
    kind: args.kind,
    servings: Math.max(num(args.servings) || 1, 0.5),
    serving_label: args.kind === 'recipe' ? (args.serving_label?.trim().slice(0, 40) || 'serving') : null,
    kcal: r0(sum.kcal), protein_g: r1(sum.protein), carb_g: r1(sum.carb), fat_g: r1(sum.fat),
  }).select('id').single();
  if (error || !created) return { error: error?.message ?? tr('Could not save') };
  const savedId = (created as any).id as string;

  const rows = items.map((it, i) => ({
    saved_meal_id: savedId,
    food_id: it.food_id,
    food_name: it.food_name,
    quantity: num(it.quantity) || 1,
    serving_unit: it.serving_label,
    grams_logged: num(it.grams) > 0 ? r1(num(it.grams)) : null, // 0 = weightless (a quick add); the log CHECK wants null, not 0
    kcal: r0(num(it.kcal)), protein_g: r1(num(it.protein_g)), carb_g: r1(num(it.carb_g)), fat_g: r1(num(it.fat_g)),
    fiber_g: it.fiber_g == null ? null : r1(num(it.fiber_g)),
    position: i,
    // Where the line's numbers came from, so logging the meal later does not
    // make them the user's own.
    origin: originColumns(it).origin,
  }));
  const { error: itemsErr } = await insertSavedItems(supabase, rows);
  if (itemsErr) {
    await supabase.from('saved_meals').delete().eq('id', savedId); // no orphan header
    return { error: itemsErr.message };
  }
  return { id: savedId };
}

/** Insert saved meal lines; on a database without saved_meal_items.origin
 *  (migration 20261107120000 not applied yet) insert them without it. */
async function insertSavedItems(supabase: Supa, rows: Record<string, unknown>[]): Promise<{ error: { message: string } | null }> {
  const first = await supabase.from('saved_meal_items').insert(rows);
  if (!first.error || !missingColumn(first.error, ['origin'])) return { error: first.error };
  const retry = await supabase.from('saved_meal_items').insert(withoutColumns(rows, ['origin']));
  return { error: retry.error };
}

/** All of the user's saved meals + recipes, newest first, with their items. */
export async function listSavedMeals(supabase: Supa): Promise<SavedMeal[]> {
  // One trip: each saved meal with its items embedded.
  const itemCols = 'food_id, food_name, quantity, serving_unit, grams_logged, kcal, protein_g, carb_g, fat_g, fiber_g, position';
  const read = (ic: string) => supabase
    .from('saved_meals')
    .select(`id, name, kind, servings, serving_label, kcal, protein_g, carb_g, fat_g, created_at, saved_meal_items(${ic})`)
    .order('created_at', { ascending: false });
  let { data: heads, error } = await read(`${itemCols}, origin`);
  // A database before migration 20261107120000 has no origin column.
  if (error && missingColumn(error, ['origin'])) ({ data: heads, error } = await read(itemCols));
  if (error || !heads || heads.length === 0) return [];
  const itemOf = (it: any): SavedMealItem => ({
    food_id: it.food_id ?? null, food_name: it.food_name, quantity: num(it.quantity),
    serving_unit: it.serving_unit, grams_logged: it.grams_logged == null ? null : num(it.grams_logged),
    kcal: num(it.kcal), protein_g: num(it.protein_g), carb_g: num(it.carb_g), fat_g: num(it.fat_g),
    fiber_g: it.fiber_g == null ? null : num(it.fiber_g),
    origin: isFoodOrigin(it.origin) ? it.origin : null,
  });
  return (heads as any[]).map((h) => ({
    id: h.id, name: h.name, kind: h.kind, servings: num(h.servings), serving_label: h.serving_label ?? null,
    kcal: num(h.kcal), protein_g: num(h.protein_g), carb_g: num(h.carb_g), fat_g: num(h.fat_g),
    items: itemsInPositionOrder(h.saved_meal_items as any[] | null).map(itemOf), created_at: h.created_at,
  }));
}

/** Log a saved meal/recipe into today's meal of `mealType`. A MEAL expands its
 *  items (scaled by `servings`, default 1×); a RECIPE inserts one entry with
 *  per-serving macros times `servings` eaten. */
export async function logSavedMeal(
  supabase: Supa,
  saved: SavedMeal,
  mealType: MealType,
  servings = 1,
  date: Date = getLogDate(),
  /** Which surface logged it. The builder can log a meal that was never saved,
   *  which is a different behaviour from re-logging a saved one. 'drona_create'
   *  is a meal Drona built from what the user said and logged in the same tap,
   *  so it is both a create and a log and deserves to be tellable from either. */
  source: 'search_tab' | 'saved_sheet' | 'builder' | 'drona_create' = 'search_tab',
): Promise<{ error?: string }> {
  let rows: Record<string, unknown>[];
  if (saved.kind === 'recipe') {
    // Fraction of the whole batch eaten = servings / recipe yield.
    const f = saved.servings > 0 ? servings / saved.servings : servings;
    rows = [{
      food_id: null, food_name: saved.name,
      quantity: servings, serving_unit: saved.serving_label ?? 'serving', grams_logged: null,
      kcal: r0(saved.kcal * f), protein_g: r1(saved.protein_g * f), carb_g: r1(saved.carb_g * f), fat_g: r1(saved.fat_g * f),
      fiber_g: null, sugar_g: null, sat_fat_g: null, sodium_mg: null,
      logged_via: 'manual',
      // A saved recipe's total: saved on purpose, not typed. No proof of
      // where its numbers came from.
      origin: 'unknown', copied_from: 'saved_meal',
    }];
  } else {
    rows = saved.items.map((it) => ({
      food_id: it.food_id, food_name: it.food_name,
      quantity: r1(it.quantity * servings), serving_unit: it.serving_unit,
      grams_logged: num(it.grams_logged) > 0 ? r1(num(it.grams_logged) * servings) : null,
      kcal: r0(it.kcal * servings), protein_g: r1(it.protein_g * servings), carb_g: r1(it.carb_g * servings), fat_g: r1(it.fat_g * servings),
      fiber_g: it.fiber_g == null ? null : r1(it.fiber_g * servings), sugar_g: null, sat_fat_g: null, sodium_mg: null,
      logged_via: 'manual',
      origin: it.origin ?? 'unknown', copied_from: 'saved_meal',
    }));
  }
  const { error } = logRows(mealType, date, rows);
  if (error) return { error };
  noteFoodLogged();
  track('meal_logged', {
    method: 'saved',
    item_count: rows.length,
    kcal: Math.round(saved.kcal * (saved.kind === 'recipe' && saved.servings > 0 ? servings / saved.servings : servings)),
    meal_type: mealType,
    saved_kind: saved.kind,
    source,
    is_saved: !!saved.id,
  });
  return {};
}

/** Update a saved meal in place: rename + replace its items (whole-batch macros
 *  recomputed from the new items). Items are a small list, so we replace them
 *  wholesale rather than diffing. */
export async function updateSavedMeal(
  supabase: Supa,
  id: string,
  args: { name: string; items: ParsedMealItem[] },
): Promise<{ error?: string }> {
  const items = args.items;
  if (items.length === 0) return { error: tr('Nothing to save') };
  const sum = items.reduce(
    (a, it) => ({
      kcal: a.kcal + num(it.kcal), protein: a.protein + num(it.protein_g),
      carb: a.carb + num(it.carb_g), fat: a.fat + num(it.fat_g),
    }),
    { kcal: 0, protein: 0, carb: 0, fat: 0 },
  );
  const { error: headErr } = await supabase.from('saved_meals').update({
    name: args.name.trim().slice(0, 80) || 'Saved meal',
    kcal: r0(sum.kcal), protein_g: r1(sum.protein), carb_g: r1(sum.carb), fat_g: r1(sum.fat),
  }).eq('id', id);
  if (headErr) return { error: headErr.message };
  const { error: delErr } = await supabase.from('saved_meal_items').delete().eq('saved_meal_id', id);
  if (delErr) return { error: delErr.message };
  const rows = items.map((it, i) => ({
    saved_meal_id: id,
    food_id: it.food_id,
    food_name: it.food_name,
    quantity: num(it.quantity) || 1,
    serving_unit: it.serving_label,
    grams_logged: num(it.grams) > 0 ? r1(num(it.grams)) : null, // 0 = weightless (a quick add); the log CHECK wants null, not 0
    kcal: r0(num(it.kcal)), protein_g: r1(num(it.protein_g)), carb_g: r1(num(it.carb_g)), fat_g: r1(num(it.fat_g)),
    fiber_g: it.fiber_g == null ? null : r1(num(it.fiber_g)),
    position: i,
    origin: originColumns(it).origin,
  }));
  const { error: insErr } = await insertSavedItems(supabase, rows);
  if (insErr) return { error: insErr.message };
  return {};
}

/** Delete a saved meal/recipe (its items cascade). */
export async function deleteSavedMeal(supabase: Supa, id: string): Promise<{ error?: string }> {
  const { error } = await supabase.from('saved_meals').delete().eq('id', id);
  return error ? { error: error.message } : {};
}

// ── Editing logged entries (P2 fix-it affordances) ──────────────────────────

/** Delete a logged entry. If its parent meal is now empty, delete the meal too
 *  (so an emptied section collapses back to its "Add" prompt). Best-effort. */
export async function deleteMealEntry(
  supabase: Supa,
  entry: { id: string; meal_id: string },
): Promise<{ error?: string }> {
  return undoEntries(supabase, [entry.id]);
}

/** Change a logged line. The diary shows it from this moment; the write runs
 *  behind and is tried again until it lands (lib/foodOutbox). */
export function editEntry(entry: LoggedEntry, item: ParsedMealItem, date: Date): { error?: string } {
  const problem = editProblem(item);
  if (problem) return { error: problem };
  const payload: EditPayload = { entry, item, dayIso: ymd(date) };
  return foodOutbox.edit(entry.id, editedLook(entry, item), payload) ? {} : { error: tr('Reconnect before saving this food.') };
}

/** How long an edit waits for its line to reach the database. */
const EDIT_WAIT_MS = 8_000;

/** Edit the logged snapshot, keeping a meal move in the same row update. */
export async function updateLoggedEntry(
  supabase: Supa, entry: LoggedEntry, item: ParsedMealItem, date: Date = getLogDate(), moveDate = false,
): Promise<{ error?: string }> {
  // Logged a moment ago and still on its way: the edit needs the row itself.
  if (!(await foodOutbox.settled([entry.id], EDIT_WAIT_MS))) {
    return { error: tr('You seem to be offline. This food is logged. Try the change again when you are back online.') };
  }
  let mealId = entry.meal_id || foodOutbox.mealIdOf(entry.id) || '';
  if (!mealId) {
    const { data } = await supabase.from('meal_entries').select('meal_id').eq('id', entry.id).maybeSingle();
    mealId = (data as { meal_id?: string } | null)?.meal_id ?? '';
  }
  const row = { ...entry, meal_id: mealId };
  if (!row.meal_id) return { error: tr('This food could not be updated. Try again.') };
  return persistLoggedEntryEdit(supabase, row, item, date,
    (meal, day) => findOrCreateMeal(supabase, meal, day), moveDate);
}

/** Rescale a logged entry to a new quantity, scaling grams + the macro snapshot
 *  linearly from the current values (macros are linear in amount). Clamps to a
 *  sane range so a fat-fingered stepper can't write absurd rows. */
export async function updateEntryQuantity(
  supabase: Supa,
  entry: LoggedEntry,
  newQuantity: number,
): Promise<{ error?: string }> {
  // Cap only. Every CREATE path (the picker, a parse, a saved meal) writes an
  // unbounded quantity and the column has no CHECK, so clamping the EDIT path
  // to 50 made portions you could log but could not adjust: editing a 200 x
  // entry silently rewrote it to 50. The floor is an epsilon, not a quarter,
  // for the same reason — 0.1 of something is a real portion, and rounding it
  // up to 0.25 without saying so is the bug this pair used to have.
  const q1 = Math.min(Math.max(newQuantity, 0.01), 999);
  const q0 = entry.quantity > 0 ? entry.quantity : 1;
  const f = q1 / q0;
  const patch: Record<string, number> = {
    quantity: q1,
    kcal: r0(entry.kcal * f),
    protein_g: r1(entry.protein_g * f),
    carb_g: r1(entry.carb_g * f),
    fat_g: r1(entry.fat_g * f),
  };
  if (entry.grams_logged != null) patch.grams_logged = r1(entry.grams_logged * f);
  const { error } = await supabase.from('meal_entries').update(patch).eq('id', entry.id);
  return error ? { error: error.message } : {};
}

/** Move an entry to a different meal section for today: find-or-create the target
 *  meal, reassign the entry, and delete the source meal if it empties. No-op when
 *  the entry is already in the target section. */
export async function moveEntry(
  supabase: Supa,
  entry: LoggedEntry,
  target: MealType,
  date: Date = getLogDate(),
): Promise<{ error?: string }> {
  if (target === entry.meal_type) return {};
  const m = await findOrCreateMeal(supabase, target, date);
  if (m.error || !m.id) return { error: m.error ?? tr('Could not create the meal') };
  const targetMealId = m.id;
  const { error } = await supabase.from('meal_entries').update({ meal_id: targetMealId }).eq('id', entry.id);
  if (error) return { error: error.message };
  await deleteMealIfEmpty(supabase, entry.meal_id);
  return {};
}

/** Log a food to the day's meal of `mealType` (find-or-create the meal, insert the
 *  entry with the macro snapshot). Targets getLogDate() so a food logged while
 *  viewing a past day lands on that day. Returns { error } on failure. */
export async function logFood(
  supabase: Supa,
  args: { mealType: MealType; food: PickerFood; servingLabel: string; quantity: number; date?: Date },
): Promise<{ error?: string; ids?: string[] }> {
  const { mealType, food, servingLabel, quantity } = args;
  const grams = resolveBaseAmount(food, servingLabel, quantity) ?? 100 * quantity;
  const n = nutrientsForAmount(food, grams);
  // Extended nutrients scale per-100 -> grams while PRESERVING null: an unknown
  // value on the food stays unknown in the snapshot (meal_entries is nullable as
  // of 0069) instead of being logged as a real 0.
  const scaleExt = (per100: number | null | undefined, round0 = false): number | null => {
    if (per100 == null) return null;
    const v = per100 * (grams / 100);
    return round0 ? r0(v) : r1(v);
  };
  const { ref, error } = logRows(mealType, args.date ?? getLogDate(), [{
    food_id: food.id ?? null,
    food_name: food.name,
    quantity,
    serving_unit: servingLabel,
    grams_logged: r1(grams),
    kcal: r0(n.kcal), protein_g: r1(n.protein_g), carb_g: r1(n.carb_g), fat_g: r1(n.fat_g),
    fiber_g: scaleExt(food.fiber_g), sugar_g: scaleExt(food.sugar_g),
    sat_fat_g: scaleExt(food.sat_fat_g), sodium_mg: scaleExt(food.sodium_mg, true),
  }]);
  if (!error) {
    noteFoodLogged();
    track('meal_logged', { method: 'search', item_count: 1, kcal: r0(n.kcal), meal_type: mealType });
  }
  return { error, ids: ref?.entryIds };
}

// ── Quick add (calories you know, no catalog match) ──────────────────────────
// The escape hatch every tracker needs: a restaurant plate, a homemade dish, a
// label you are holding. The user types what they know — calories, and macros
// only if they have them — and it lands in the diary like any other entry. The
// row is a plain manual entry with NO food_id: nothing to re-derive from, so
// the typed numbers are the numbers, forever.

/** The title a quick add falls back to when the user names nothing. */
export const QUICK_ADD_NAME = tr('Quick add');

/** Quick adds carry no weight, so the portion is one abstract serving. That keeps
 *  the entry rescalable (quantity × the snapshot) without inventing grams. */
export const QUICK_ADD_SERVING = 'serving';

/** A title to prefill the quick-add form with (the search that came up empty),
 *  handed over the same way as the meal target: /quick-add is a retained Tabs
 *  screen, so a router param would still be there — and stale — next time.
 *  Reading it consumes it. */
let _quickAddSeed = '';
export const setQuickAddSeed = (name: string) => { _quickAddSeed = name.trim().slice(0, 60); };
export const takeQuickAddSeed = (): string => { const v = _quickAddSeed; _quickAddSeed = ''; return v; };

/** What the meal builder should open with: a saved meal to EDIT, or null for a
 *  blank "create a meal". /meal-builder is a retained Tabs screen, so its route
 *  params are read once at mount and then stay frozen for the session — the
 *  first visit's mode won a whole session in both directions. Set this right
 *  before navigating; the builder consumes it on focus.
 *
 *  Reading it CONSUMES it, which is also how the builder tells "entered afresh
 *  from search" (reset the form) from "regained focus" (keep unsaved edits). */
let _builderMeal: SavedMeal | null = null;
let _builderPending = false;
export const setBuilderMeal = (m: SavedMeal | null) => { _builderMeal = m; _builderPending = true; };
/** `pending` false means no fresh entry happened — leave the form alone. */
export const takeBuilderMeal = (): { pending: boolean; meal: SavedMeal | null } => {
  const out = { pending: _builderPending, meal: _builderMeal };
  _builderMeal = null; _builderPending = false;
  return out;
};

export interface QuickAddDraft {
  /** Blank falls back to QUICK_ADD_NAME. */
  name: string;
  kcal: number;
  /** Optional — null means the user did not say. The diary's core macro columns
   *  are NOT NULL, so a blank lands as 0; the distinction lives in the form,
   *  where it decides whether the calorie cross-check has anything to compare. */
  protein_g: number | null;
  carb_g: number | null;
  fat_g: number | null;
}

/** The title a draft will actually be logged under. */
export function quickAddName(draft: { name: string }): string {
  return draft.name.trim().slice(0, 80) || QUICK_ADD_NAME;
}

/** A quick-add draft as a one-line ParsedMealItem, so "save it as a meal" can go
 *  through the same createSavedMeal path the builder and the parse card use.
 *  `source: 'manual'` — the numbers are the user's own. */
export function quickAddToItem(draft: QuickAddDraft, mealType: MealType): ParsedMealItem {
  return {
    food_id: null,
    food_name: quickAddName(draft),
    quantity: 1,
    serving_label: QUICK_ADD_SERVING,
    grams: 0, // no weight was given; the entry is a serving, not a portion of one
    kcal: num(draft.kcal),
    protein_g: num(draft.protein_g), carb_g: num(draft.carb_g), fat_g: num(draft.fat_g),
    fiber_g: null,
    source: 'manual', assumption: null, confidence: 'high',
    origin: 'user_typed',
    meal_type: mealType,
  };
}

/** Log a quick add to the day's meal of `mealType`: one manual entry, no
 *  food_id, no grams — the typed numbers, stored as they were typed. Returns
 *  { error } on failure, and cleans up a meal row it created for an insert that
 *  then failed, so no empty section is left behind. */
export async function logQuickAdd(
  supabase: Supa,
  args: { mealType: MealType; draft: QuickAddDraft; date?: Date },
): Promise<{ error?: string }> {
  const { mealType, draft } = args;
  const kcal = num(draft.kcal);
  if (!(kcal > 0)) return { error: tr('Enter the calories first') };

  // Core macros are NOT NULL on meal_entries (0069: kcal/protein/carb/fat are
  // "always known" and the day-total trigger sums them), so a macro the user
  // left blank is written as 0. The null in the draft is the UI's business —
  // it drives the "macros add up to" hint — and stops at this boundary.
  const macro = (v: number | null) => r1(Math.max(num(v), 0));
  const { error } = logRows(mealType, args.date ?? getLogDate(), [{
    food_id: null,
    food_name: quickAddName(draft),
    quantity: 1,
    serving_unit: QUICK_ADD_SERVING,
    grams_logged: null,
    kcal: r0(kcal),
    protein_g: macro(draft.protein_g), carb_g: macro(draft.carb_g), fat_g: macro(draft.fat_g),
    fiber_g: null, sugar_g: null, sat_fat_g: null, sodium_mg: null,
    logged_via: 'manual',
    origin: 'user_typed', // the numbers were typed in the quick-add boxes
  }]);
  if (error) return { error };
  noteFoodLogged();
  track('meal_logged', {
    method: 'quick_add',
    item_count: 1,
    kcal: r0(kcal),
    meal_type: mealType,
    has_macros: draft.protein_g != null || draft.carb_g != null || draft.fat_g != null,
  });
  return {};
}

