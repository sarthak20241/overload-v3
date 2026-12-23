/**
 * Days the user (through Drona) planned by hand: "make today Pull", "move
 * today's session to tomorrow", "skip Saturday", "Legs on Monday".
 *
 * One row per user per local day in planned_days (migration
 * 20261209120000). A row beats the rotation for that day only: the TODAY
 * pick for that day becomes the planned session, or a rest day. Every other
 * day keeps the normal rules in todayPick.ts, which read what was actually
 * trained, so a moved or swapped session carries the rotation on by itself
 * once it is done.
 *
 * Written only by the daily-suggestion function (mode "plan"), which checks
 * every change here first. Pure: no imports, so the app and `deno test` both
 * reach it.
 */

export type PlannedKind = 'session' | 'rest';

/** One exercise of a day's own workout. */
export interface DayWorkoutExercise {
  name: string;
  muscle_group: string;
  category: string;
  metric_type: string;
  sets: number;
  reps_min: number;
  reps_max: number;
  rest_seconds: number;
  /** A weight to start each set at, when Drona set one. */
  weight_kg: number | null;
  target_duration_seconds: number | null;
  target_distance_m: number | null;
  note: string | null;
}

/**
 * A workout for one day only: a changed version of a saved routine (the row's
 * routine_id names it, and the session still counts as that routine in the
 * rotation) or a brand-new one-off (routine_id null). The saved routine is
 * never changed by it.
 */
export interface DayWorkout {
  name: string;
  exercises: DayWorkoutExercise[];
  /** The card's sentence, when Drona's morning plan set the day (drona-today). */
  why?: string;
}

/** A planned_days row, as the pick reads it. */
export interface PlannedDay {
  day: string; // YYYY-MM-DD, the user's local day
  kind: PlannedKind;
  /** session: the routine to train, or the routine a day's own workout was made from. rest: null. */
  routine_id: string | null;
  /** session: this day's own workout, when Drona set one. Absent: the routine as saved. */
  workout?: DayWorkout | null;
  /** 'drona' = Drona's morning plan set it (drona-today). Else the person did. */
  source?: string | null;
}

/** Days read back for restDaysOf: a rest holds its workout for a week. */
export const REST_DAYS_BACK = 8;

/** The days the person set as rest themselves. Drona's own rest days are the plan, not a session put off. */
export function restDaysOf(planned: ReadonlyArray<Pick<PlannedDay, 'day' | 'kind' | 'source'>> | null | undefined): string[] {
  return (planned ?? []).filter((p) => p.kind === 'rest' && p.source !== 'drona').map((p) => p.day);
}

/** One change Drona asked for, checked. */
export type PlanChange =
  | { day: string; action: 'session'; routine_id: string }
  | { day: string; action: 'rest' }
  /** Back to the normal pick for that day. */
  | { day: string; action: 'clear' }
  /** A workout for that day only; routine_id is the routine it was made from, if any. */
  | { day: string; action: 'workout'; routine_id: string | null; workout: DayWorkout };

/** How far ahead a day can be planned. Four weeks covers "next week's Monday". */
export const PLAN_DAYS_AHEAD = 28;
/** Changes in one request: a fortnight planned day by day. */
export const MAX_PLAN_CHANGES = 14;
/** Exercises in one day's own workout. */
export const MAX_DAY_EXERCISES = 20;

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const METRIC_TYPES = [
  'weight_reps', 'bodyweight_reps', 'weighted_bodyweight', 'assisted_bodyweight',
  'duration', 'duration_weight', 'distance_duration', 'weight_distance', 'resistance_duration',
];

/** "8-12", "10", 10 -> [min, max]; null when it holds no number. */
export function repRange(v: unknown): [number, number] | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return [Math.round(v), Math.round(v)];
  if (typeof v !== 'string') return null;
  const m = /(\d+)\s*(?:-|–|to)\s*(\d+)/.exec(v) ?? /(\d+)/.exec(v);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] != null ? Number(m[2]) : a;
  return a > 0 ? [Math.min(a, b), Math.max(a, b)] : null;
}

/**
 * Check and clamp a day's own workout, from Drona's tool input or the app's
 * request. Each exercise takes reps as reps_min/reps_max or as "8-12". Refused
 * when it has no name or no exercise, or too many exercises.
 */
export function cleanDayWorkout(raw: unknown): { workout: DayWorkout } | { error: string } {
  const w = (raw ?? {}) as Record<string, unknown>;
  const name = words(w.name, 80);
  if (!name) return { error: 'The workout needs a name.' };
  const list = Array.isArray(w.exercises) ? w.exercises : [];
  if (list.length === 0) return { error: 'The workout needs at least one exercise.' };
  if (list.length > MAX_DAY_EXERCISES) return { error: `At most ${MAX_DAY_EXERCISES} exercises in one workout.` };
  const exercises: DayWorkoutExercise[] = [];
  for (const [i, item] of list.entries()) {
    const e = (item ?? {}) as Record<string, unknown>;
    const exName = words(e.name, 80);
    if (!exName) return { error: `Exercise ${i + 1} needs a name.` };
    const sets = num(e.sets);
    const dur = num(e.target_duration_seconds ?? e.duration_seconds);
    const dist = num(e.target_distance_m ?? e.distance_m);
    const lo = num(e.reps_min);
    const hi = num(e.reps_max);
    const range: [number, number] | null = lo != null && lo > 0
      ? [Math.round(lo), Math.round(hi != null && hi >= lo ? hi : lo)]
      : repRange(e.reps);
    // A timed or distance slot may have no reps at all.
    const repsMin = range ? Math.min(range[0], 100) : 0;
    const repsMax = range ? Math.min(range[1], 100) : 0;
    const weight = num(e.weight_kg);
    const rest = num(e.rest_seconds);
    exercises.push({
      name: exName,
      muscle_group: words(e.muscle_group, 40) || 'Other',
      category: words(e.category, 40) || 'Other',
      metric_type: METRIC_TYPES.includes(e.metric_type as string) ? (e.metric_type as string) : 'weight_reps',
      sets: Math.min(Math.max(Math.round(sets ?? 3), 1), 10),
      reps_min: repsMin,
      reps_max: repsMax,
      rest_seconds: Math.min(Math.max(Math.round(rest ?? 90), 15), 600),
      weight_kg: weight != null && weight > 0 ? Math.round(Math.min(weight, 1000) * 10) / 10 : null,
      target_duration_seconds: dur != null && dur > 0 ? Math.round(Math.min(dur, 21600)) : null,
      target_distance_m: dist != null && dist > 0 ? Math.round(Math.min(dist, 200000)) : null,
      note: words(e.note, 200) || null,
    });
  }
  return { workout: { name, exercises } };
}

/** The parts of an `exercises` row fillMuscles reads. */
export interface MuscleRow {
  name: string;
  muscle_group: string | null;
  category: string | null;
  /** The owner of a person's own exercise. Null: the catalog's. */
  created_by?: string | null;
}

const noMuscle = (m: string | null | undefined) => !m || m === 'Other';

/** True when an exercise has no real muscle: Drona left it out, so it was saved as "Other". */
export const missingMuscle = (w: DayWorkout): boolean => w.exercises.some((e) => noMuscle(e.muscle_group));

/**
 * Give each exercise Drona sent with no muscle the one its `exercises` row
 * has, by name (and the category, when that is missing too). Without it the
 * dashboard's body lights nothing for the day. The person's own row wins over
 * the catalog's. What Drona did send, and a name in no list, stay as they are.
 */
export function fillMuscles(workout: DayWorkout, rows: ReadonlyArray<MuscleRow>): DayWorkout {
  const key = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();
  const byName = new Map<string, MuscleRow>();
  for (const r of rows) {
    if (noMuscle(r.muscle_group)) continue;
    if (r.created_by || !byName.has(key(r.name))) byName.set(key(r.name), r);
  }
  return {
    ...workout,
    exercises: workout.exercises.map((e) => {
      const row = noMuscle(e.muscle_group) ? byName.get(key(e.name)) : undefined;
      if (!row?.muscle_group) return e;
      return {
        ...e,
        muscle_group: row.muscle_group,
        category: e.category === 'Other' && row.category ? row.category : e.category,
      };
    }),
  };
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day as YYYY-MM-DD, or false. "2026-02-30" is not one. */
export function isISODay(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = ISO_DAY.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** `iso` plus `n` calendar days. Pure date arithmetic, no time zone. */
export function addDaysISO(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/**
 * Check Drona's changes before anything is written. Days are the user's own
 * (today = their local day). Refused, with a reason the coach can repeat:
 * a day in the past, more than PLAN_DAYS_AHEAD ahead, a routine that is not
 * theirs, the same day twice, or nothing to do.
 */
export function cleanPlanChanges(
  raw: unknown,
  today: string,
  routineIds: ReadonlySet<string>,
): { changes: PlanChange[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: 'changes must hold at least one day.' };
  if (raw.length > MAX_PLAN_CHANGES) return { error: `At most ${MAX_PLAN_CHANGES} days at once.` };
  const last = addDaysISO(today, PLAN_DAYS_AHEAD);
  const seen = new Set<string>();
  const changes: PlanChange[] = [];
  for (const [i, item] of raw.entries()) {
    const c = (item ?? {}) as Record<string, unknown>;
    const where = `Change ${i + 1}`;
    if (!isISODay(c.day)) return { error: `${where}: day must be YYYY-MM-DD.` };
    const day = c.day;
    if (day < today) return { error: `${where}: ${day} has passed. Only today and later days can be planned.` };
    if (day > last) return { error: `${where}: ${day} is more than ${PLAN_DAYS_AHEAD} days ahead.` };
    if (seen.has(day)) return { error: `${where}: ${day} appears twice. Give each day once.` };
    seen.add(day);
    if (c.action === 'rest' || c.action === 'clear') {
      changes.push({ day, action: c.action });
      continue;
    }
    if (c.action === 'workout') {
      const base = c.routine_id == null || c.routine_id === '' ? null : typeof c.routine_id === 'string' ? c.routine_id : '';
      if (base !== null && !routineIds.has(base)) return { error: `${where}: that routine is not one of this account's routines.` };
      const w = cleanDayWorkout(c.workout);
      if ('error' in w) return { error: `${where}: ${w.error}` };
      changes.push({ day, action: 'workout', routine_id: base, workout: w.workout });
      continue;
    }
    if (c.action !== 'session') return { error: `${where}: action must be session, workout, rest or clear.` };
    const id = typeof c.routine_id === 'string' ? c.routine_id : '';
    if (!id || !routineIds.has(id)) return { error: `${where}: that routine is not one of this account's routines.` };
    changes.push({ day, action: 'session', routine_id: id });
  }
  return { changes };
}

/** The planned row for `day` that still applies: a rest, a session whose
 *  routine still exists, or a day's own one-off workout. A deleted routine's
 *  day falls back to the rotation. */
export function plannedFor(
  planned: ReadonlyArray<PlannedDay> | null | undefined,
  day: string,
  routineIds: ReadonlySet<string>,
): PlannedDay | null {
  const p = (planned ?? []).find((x) => x.day === day);
  if (!p) return null;
  if (p.kind === 'rest') return p;
  if (p.kind !== 'session') return null;
  if (p.routine_id) return routineIds.has(p.routine_id) ? p : null;
  return p.workout ? p : null;
}
