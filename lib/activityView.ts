/**
 * Activity vs workouts: walks, runs, rides and other cardio sessions are kept
 * apart from strength training on screen. History has an Activity view of its
 * own, and the dashboard's workout tiles and "Recent workouts" count strength
 * sessions only.
 *
 * Nothing is moved in the database: an activity is still a row in `workouts`
 * (cardio goals, readiness and Drona read them there). This file only decides,
 * on the phone, which rows are activities, and works out what an activity card
 * shows (distance, time, pace) and the 7 days of steps beside them.
 *
 * Pure on purpose, so `deno test lib/activityView.test.ts` reaches it.
 */
import { METERS_PER_MILE, type DistanceUnit } from './unitPrefs.ts';

/** workouts.source values for a session brought in from a health hub. */
const HUB_SOURCES = new Set(['healthkit', 'health_connect']);
/**
 * The same split as a filter for a read of `workouts` that counts sessions
 * against the weekly goal: pass it to `.or()`. A walk the watch sent is not one
 * of the sessions the plan asks for (get_workout_push_candidates counts so too).
 */
export const SESSIONS_ONLY = `source.is.null,source.not.in.(${[...HUB_SOURCES].join(',')})`;
const CARDIO = 'cardio';

/** Muscle groups a workout row names, from any of the shapes the screens hold. */
function muscleGroups(w: any): string[] {
  const out: string[] = [];
  // History rows (lib/historyRows, lib/pendingAdapters, guest workouts).
  for (const ex of w?.exercises ?? []) {
    const g = ex?.muscle_group ?? ex?.def?.muscle_group;
    if (typeof g === 'string' && g) out.push(g);
  }
  // Server rows (workout_sets) and the dashboard's copy of them (sets).
  for (const s of [...(w?.workout_sets ?? []), ...(w?.sets ?? [])]) {
    const g = s?.exercises?.muscle_group ?? s?.exercise?.muscle_group;
    if (typeof g === 'string' && g) out.push(g);
  }
  return out;
}

/**
 * Is this workout an activity (a walk, run, ride...) rather than a training
 * session? Yes when it came from Apple Health or Health Connect, or when every
 * exercise in it is a Cardio exercise. "Push + 20 min bike" stays a workout,
 * and so does a session with no exercises at all (nothing says it is cardio).
 */
export function isActivityWorkout(w: any): boolean {
  if (!w) return false;
  if (HUB_SOURCES.has(w.source)) return true;
  const groups = muscleGroups(w);
  return groups.length > 0 && groups.every((g) => g.toLowerCase() === CARDIO);
}

/** Split a list into training sessions and activities, each in its own order. */
export function splitActivities<T>(list: readonly T[]): { workouts: T[]; activities: T[] } {
  const workouts: T[] = [];
  const activities: T[] = [];
  for (const w of list) (isActivityWorkout(w) ? activities : workouts).push(w);
  return { workouts, activities };
}

/** The kind of activity, for its icon. Read from the name the import gives (lib/healthCardio labels). */
export type ActivityKind = 'walk' | 'run' | 'ride' | 'swim' | 'row' | 'hike' | 'other';

const KIND_WORDS: [ActivityKind, RegExp][] = [
  ['hike', /\bhik(e|ing)\b/],
  ['walk', /\bwalk(ing)?\b/],
  ['run', /\b(run|running|jog|jogging)\b/],
  ['ride', /\b(ride|bike|biking|cycl(e|ing)|spin)\b/],
  ['swim', /\bswim(ming)?\b/],
  ['row', /\b(row|rowing|erg)\b/],
];

export function activityKind(w: any): ActivityKind {
  const names = [w?.name, ...(w?.exercises ?? []).map((e: any) => e?.name)]
    .filter((s): s is string => typeof s === 'string')
    .join(' ')
    .toLowerCase();
  for (const [kind, re] of KIND_WORDS) if (re.test(names)) return kind;
  return 'other';
}

/** Distance and moving time an activity card shows. */
export interface ActivityStats {
  /** Metres over every completed set; null when no set has a distance. */
  distanceM: number | null;
  /** Seconds: the sets' own time when they have one, else the workout's. */
  seconds: number | null;
}

function setsOf(w: any): any[] {
  if (Array.isArray(w?.exercises) && w.exercises.length > 0) {
    return w.exercises.flatMap((ex: any) => ex?.sets ?? []);
  }
  return [...(w?.workout_sets ?? []), ...(w?.sets ?? [])];
}

const positive = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function activityStats(w: any): ActivityStats {
  let distance = 0;
  let hasDistance = false;
  let setSeconds = 0;
  for (const s of setsOf(w)) {
    if (s?.completed === false || s?.set_type === 'warmup') continue;
    const d = positive(s?.distance_m);
    if (d != null) { distance += d; hasDistance = true; }
    const t = positive(s?.duration_seconds);
    if (t != null) setSeconds += t;
  }
  const seconds = setSeconds > 0 ? setSeconds : positive(w?.duration_seconds);
  return { distanceM: hasDistance ? distance : null, seconds };
}

/** 8240 -> "8.24 km", 640 -> "640 m"; in miles "5.12 mi", and "0.40 mi" for a short one. */
export function formatDistance(m: number, unit: DistanceUnit): string {
  if (unit === 'km' && m < 1000) return `${Math.round(m)} m`;
  const d = m / (unit === 'mi' ? METERS_PER_MILE : 1000);
  return `${d >= 100 ? Math.round(d) : d.toFixed(d >= 10 ? 1 : 2)} ${unit}`;
}

/**
 * Pace per km (or mile) for walks, runs and hikes ("6:12 /km"), speed for rides
 * ("24.3 km/h", "15.1 mph"); null when it would mislead (no distance, under 200 m, a
 * pace slower than 30 min/km or a ride under 5 km/h, which is a watch left
 * running).
 */
export function formatPace(kind: ActivityKind, stats: ActivityStats, unit: DistanceUnit): string | null {
  const { distanceM, seconds } = stats;
  if (distanceM == null || seconds == null || distanceM < 200) return null;
  if (kind === 'ride') {
    const kmh = (distanceM / 1000) / (seconds / 3600);
    if (!Number.isFinite(kmh) || kmh < 5) return null;
    return unit === 'mi' ? `${((kmh * 1000) / METERS_PER_MILE).toFixed(1)} mph` : `${kmh.toFixed(1)} km/h`;
  }
  if (kind === 'swim' || kind === 'row') return null;
  const secPerKm = seconds / (distanceM / 1000);
  if (!Number.isFinite(secPerKm) || secPerKm > 30 * 60) return null;
  const whole = Math.round(unit === 'mi' ? (secPerKm * METERS_PER_MILE) / 1000 : secPerKm);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')} /${unit}`;
}

/** This week's activities in one line: count, time and distance. */
export interface ActivityWeek {
  count: number;
  seconds: number;
  distanceM: number;
}

/** Local midnight on the Monday of `now`'s week (the device's week, like the dashboard). */
export function weekStartLocal(now: Date = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

export function activityWeek(activities: readonly any[], now: Date = new Date()): ActivityWeek {
  const from = weekStartLocal(now).getTime();
  const out: ActivityWeek = { count: 0, seconds: 0, distanceM: 0 };
  for (const w of activities) {
    const t = Date.parse(w?.started_at);
    if (!Number.isFinite(t) || t < from || t > now.getTime()) continue;
    const s = activityStats(w);
    out.count += 1;
    out.seconds += s.seconds ?? 0;
    out.distanceM += s.distanceM ?? 0;
  }
  return out;
}

/** 'YYYY-MM-DD' for a local calendar day. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** One day's steps; null when the phone sent no reading for it. */
export interface StepsDay {
  date: string;
  steps: number | null;
}

/**
 * The last `days` local days, oldest first, each with its steps reading
 * (daily_metrics rows: metric_date + value). A 0 is kept as no reading: a hub
 * that writes 0 for a day the phone was off would read as a lazy day.
 */
export function stepsDays(
  rows: readonly { metric_date?: unknown; value?: unknown }[],
  now: Date = new Date(),
  days = 7,
): StepsDay[] {
  const byDay = new Map<string, number>();
  for (const r of rows) {
    const v = positive(r?.value);
    if (typeof r?.metric_date === 'string' && v != null) byDay.set(r.metric_date, Math.round(v));
  }
  const out: StepsDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = localDay(d);
    out.push({ date: key, steps: byDay.get(key) ?? null });
  }
  return out;
}

/**
 * The average over the days that have a reading, today left out (it is not
 * over), with how many days it rests on; null with none.
 */
export function stepsAverage(days: readonly StepsDay[]): { steps: number; days: number } | null {
  const past = days.slice(0, -1).map((d) => d.steps).filter((s): s is number => s != null);
  if (past.length === 0) return null;
  return { steps: Math.round(past.reduce((a, b) => a + b, 0) / past.length), days: past.length };
}

/**
 * "6-day average": how many days an average rests on, so one reading never
 * passes for a week's habit. The days are any of the 6 before today, not
 * always the latest ones, so no day is named.
 */
export function averageLabel(days: number): string {
  return `${days}-day average`;
}

/** Steps a day the no-goal bar runs to with no earlier reading. */
export const DEFAULT_STEPS_MARK = 10000;
/** The bar never runs to less than this, so a few hundred steps of history do not fill it at once. */
export const MIN_STEPS_MARK = 2000;

const shortCount = (n: number): string => {
  const v = Math.max(0, Math.round(n));
  if (v < 1000) return String(v);
  const k = Math.round(v / 100) / 10;
  return `${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(1)}k`;
};

/**
 * The dashboard's steps bar when the plan has no step goal: today against the
 * person's own recent average (never under 2k), or 10k with no history.
 */
export function noGoalStepsBar(week: readonly StepsDay[], today: number): {
  done: number; target: number; left: number; met: boolean; fraction: number; value: string; line: string;
} {
  const avg = stepsAverage(week);
  const target = avg ? Math.max(MIN_STEPS_MARK, avg.steps) : DEFAULT_STEPS_MARK;
  const done = Math.max(0, Math.round(today));
  const left = Math.max(0, target - done);
  const met = done >= target;
  const byAverage = avg != null && avg.steps >= MIN_STEPS_MARK;
  const name = byAverage ? `your ${averageLabel(avg!.days)}` : shortCount(target);
  const line = met
    ? (byAverage ? `Above ${name}` : `Past ${name} today`)
    : `${shortCount(left)} to ${name}`;
  return { done, target, left, met, fraction: Math.min(1, done / target), value: `${shortCount(done)} / ${shortCount(target)}`, line };
}

/** Steps of each local day ('YYYY-MM-DD'). A 0 is no reading, so it has no entry. */
export type StepsByDay = ReadonlyMap<string, number>;

export function stepsByDay(rows: { metric_date: string; value: unknown }[]): StepsByDay {
  const out = new Map<string, number>();
  for (const r of rows) {
    const v = Number(r.value);
    if (r.metric_date && Number.isFinite(v) && v > 0) out.set(r.metric_date.slice(0, 10), Math.round(v));
  }
  return out;
}

/** The same days with the same counts. (lib/sameJson cannot tell: a Map's JSON is always {}.) */
export function sameSteps(a: StepsByDay, b: StepsByDay): boolean {
  if (a.size !== b.size) return false;
  for (const [d, n] of a) if (b.get(d) !== n) return false;
  return true;
}

/** How strong a day's green is in History's grid: 0 no steps, 1 under 5k, 2 from 5k, 3 from 7.5k, 4 from 10k. */
export function stepsLevel(steps: number | null | undefined): 0 | 1 | 2 | 3 | 4 {
  if (!steps || steps <= 0) return 0;
  if (steps < 5000) return 1;
  if (steps < 7500) return 2;
  if (steps < 10000) return 3;
  return 4;
}

/** Local days with a walk, a run, a ride or steps, from `from` on. */
export function daysLogged(activities: { started_at: string }[], steps: StepsByDay, from: Date): number {
  const first = localDay(from);
  const days = new Set<string>();
  for (const a of activities) days.add(localDay(new Date(a.started_at)));
  for (const d of steps.keys()) days.add(d);
  return [...days].filter((d) => d >= first).length;
}

export type ActivityItem<W> =
  | { kind: 'card'; date: string; workout: W }
  | { kind: 'steps'; date: string; steps: number };

/** The Activity list: newest day first; in a day its activities, then its steps. */
export function activityItems<W extends { started_at: string }>(activities: W[], steps: StepsByDay): ActivityItem<W>[] {
  const cards = activities
    .map((workout) => ({ kind: 'card' as const, date: localDay(new Date(workout.started_at)), workout, at: Date.parse(workout.started_at) }))
    .sort((a, b) => b.at - a.at)
    .map(({ at: _at, ...item }): ActivityItem<W> => item);
  const days = [...steps].map(([date, n]): ActivityItem<W> => ({ kind: 'steps', date, steps: n }));
  // A stable sort: on one day the cards stay ahead of the steps row.
  return [...cards, ...days].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
