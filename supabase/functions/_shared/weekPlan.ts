/**
 * This week's sessions, in order, for someone who follows a phase of a program.
 *
 * The phase says WHAT the week holds (its routines) and how many days it
 * trains. This file says in WHICH ORDER, from what last week really was:
 *
 *   - a day missed last week comes first;
 *   - the rest goes on from the last day trained, in the plan's own order;
 *   - unless that puts the same muscles on two days in a row.
 *
 * A missed day is first in line. It is never extra work on top of the week.
 *
 * A week is a PHASE week: 7 days counted from the program start, so a new phase
 * always opens a new week. The order reads only sessions from before the week
 * began, so it is the same on every day of the week and needs no saved state.
 *
 * Design: .planning/today-engine.md. Pure; tested in weekPlan.test.ts.
 */
import { sessionKey } from './historySplit.ts';
import { muscleParent } from './todayPick.ts';
import { addDaysISO } from './plannedDays.ts';

/** An exercise as the engine reads it, from the catalog or the person's own. */
export interface EngineExercise {
  id: string;
  name: string;
  muscle_group?: string | null;
  target_muscle?: string | null;
  swap_pattern?: string | null;
  equipment?: string[] | null;
  category?: string | null;
  metric_type?: string | null;
}

/** One exercise of a phase routine. */
export interface PlanSlot {
  exercise: EngineExercise;
  sets: number;
  reps_min: number;
  reps_max: number;
  rest_seconds: number;
  note?: string | null;
  target_duration_seconds?: number | null;
  target_distance_m?: number | null;
}

/** A routine of the phase. The list is in plan order (Day 1 first). */
export interface PlanRoutine {
  id: string;
  name: string;
  slots: PlanSlot[];
}

export interface LoggedSet {
  weight_kg: number | null;
  reps: number | null;
}

/** A finished session: its completed working sets, per exercise. */
export interface LoggedSession {
  day: string; // YYYY-MM-DD, the user's local day
  routine_id: string | null;
  name: string | null;
  exercises: { exercise: EngineExercise; sets: LoggedSet[] }[];
}

/** Working sets per parent muscle ("back", "quads"). */
export type MuscleSets = Map<string, number>;

/** The exact tag leads: imported exercises say "Other" as their group but carry the tag. */
export const exerciseMuscle = (e: EngineExercise): string | null =>
  muscleParent(e.target_muscle) ?? muscleParent(e.muscle_group);

const add = (m: MuscleSets, muscle: string | null, n: number) => {
  if (muscle && muscle !== 'cardio' && n > 0) m.set(muscle, (m.get(muscle) ?? 0) + n);
};

export function routineSets(r: PlanRoutine): MuscleSets {
  const out: MuscleSets = new Map();
  for (const s of r.slots) add(out, exerciseMuscle(s.exercise), s.sets);
  return out;
}

export function sessionSets(s: LoggedSession): MuscleSets {
  const out: MuscleSets = new Map();
  for (const e of s.exercises) add(out, exerciseMuscle(e.exercise), e.sets.length);
  return out;
}

export function sumSets(list: Iterable<MuscleSets>): MuscleSets {
  const out: MuscleSets = new Map();
  for (const m of list) for (const [k, n] of m) add(out, k, n);
  return out;
}

const total = (m: MuscleSets) => [...m.values()].reduce((a, b) => a + b, 0);

/** Whole days from `a` to `b` (both YYYY-MM-DD). */
export const daysApart = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** At least this share of a day's work is that day. */
const COVERS_DAY = 0.5;

/**
 * The plan day a session was: its own routine, else one of the same name, else
 * the day whose work it covered best (at least half, set for set). A push
 * session with one row in it is still push. Null = something else.
 */
export function planDayOf(s: LoggedSession, routines: PlanRoutine[]): string | null {
  const byId = routines.find((r) => r.id === s.routine_id);
  if (byId) return byId.id;
  const key = sessionKey(s.name);
  const named = key ? routines.filter((r) => sessionKey(r.name) === key) : [];
  if (named.length === 1) return named[0].id;
  const did = sessionSets(s);
  const didTotal = total(did);
  if (didTotal === 0) return named[0]?.id ?? null;
  let best: { id: string; score: number } | null = null;
  for (const r of routines) {
    const plan = routineSets(r);
    const planTotal = total(plan);
    if (planTotal === 0) continue;
    let muscles = 0;
    let shared = 0;
    for (const [m, n] of plan) {
      if (!did.has(m)) continue;
      muscles += n / planTotal;
      shared += did.get(m)! / didTotal;
    }
    if (muscles < COVERS_DAY) continue;
    const score = muscles + shared + (named.some((x) => x.id === r.id) ? 0.2 : 0);
    if (!best || score > best.score + 1e-9) best = { id: r.id, score };
  }
  return best?.id ?? null;
}

export interface WeekPlanInput {
  /** The phase's routines, in plan order. */
  routines: PlanRoutine[];
  /** 7 entries, true on a training day (weekPattern.ts). Absent: one day per routine, rests spread at the end. */
  trains?: boolean[] | null;
  /** Finished sessions, any order; those from the week on are ignored here. */
  sessions: LoggedSession[];
  /** First day of this phase week. */
  weekStart: string;
  /** First day of the phase: before it, nothing was planned, so nothing was missed. */
  phaseStart: string;
}

export interface WeekPlan {
  /** Routine ids, one per session of the week, in order. */
  order: string[];
  /** Routine ids planned last week and not done. Empty when last week was empty. */
  missed: string[];
  /** The weekday (0 to 6 from the week's first day) the plan means for each session of `order`. */
  days?: number[];
}

/** No muscle wants hard work again before this many days. */
const RECOVER_DAYS = 2;

export function planWeek(input: WeekPlanInput): WeekPlan {
  const { routines, weekStart } = input;
  if (routines.length === 0) return { order: [], missed: [] };
  const trainIdx = (input.trains?.length === 7 ? input.trains : routines.map(() => true).slice(0, 7))
    .flatMap((t, i) => (t ? [i] : []));
  const slots = trainIdx.length > 0 ? trainIdx : [0];

  // When each plan day, and each muscle, was last trained before this week.
  const before = input.sessions.filter((s) => s.day < weekStart).sort((a, b) => a.day.localeCompare(b.day));
  const lastDay = new Map<string, string>();
  const lastMuscle = new Map<string, number>(); // days from weekStart, negative
  const lastWeek = new Set<string>();
  let lastDone: string | null = null;
  let lastWeekSessions = 0;
  const weekAgo = addDaysISO(weekStart, -7);
  for (const s of before) {
    for (const [m, n] of sessionSets(s)) if (n >= 2) lastMuscle.set(m, daysApart(weekStart, s.day));
    if (s.day >= weekAgo) lastWeekSessions += 1;
    const id = planDayOf(s, routines);
    if (!id) continue;
    lastDay.set(id, s.day);
    // Work from before this phase does not say where in its rotation they are.
    if (s.day >= input.phaseStart) lastDone = id;
    if (s.day >= weekAgo) lastWeek.add(id);
  }

  // Which days the week holds. Every routine as often as fits; what is left
  // over goes to the days not trained for longest.
  const byDue = [...routines].sort((a, b) =>
    (lastDay.get(a.id) ?? '').localeCompare(lastDay.get(b.id) ?? '') || routines.indexOf(a) - routines.indexOf(b));
  const each = Math.floor(slots.length / routines.length);
  const items: PlanRoutine[] = [];
  for (let i = 0; i < each; i += 1) items.push(...routines);
  items.push(...byDue.slice(0, slots.length - items.length));

  // Missed = the week before was a week of this phase, they trained in it, and
  // this day was not among it. An empty week is a break, not a list of misses.
  const hadPlan = weekAgo >= input.phaseStart && lastWeekSessions > 0 && slots.length >= routines.length;
  const missed = hadPlan ? routines.filter((r) => !lastWeek.has(r.id)).map((r) => r.id) : [];

  // Best order: every order is tried (at most 7 sessions) and the cheapest wins.
  const sets = new Map(routines.map((r) => [r.id, routineSets(r)] as const));
  const index = new Map(routines.map((r, i) => [r.id, i] as const));
  const n = routines.length;
  const first = lastDone == null ? 0 : (index.get(lastDone)! + 1) % n;
  const stepsFrom = (from: number, to: number) => (to - from + n) % n;
  const isMissed = new Set(missed);

  let best: { cost: number; order: string[] } = { cost: Infinity, order: items.map((r) => r.id) };
  const walk = (left: PlanRoutine[], order: string[], last: Map<string, number>, cost: number) => {
    if (cost >= best.cost) return;
    if (left.length === 0) {
      best = { cost, order };
      return;
    }
    const pos = order.length;
    const day = slots[pos];
    const tried = new Set<string>();
    for (const r of left) {
      if (tried.has(r.id)) continue;
      tried.add(r.id);
      const work = sets.get(r.id)!;
      const size = total(work) || 1;
      let c = cost;
      const next = new Map(last);
      for (const [m, s] of work) {
        const gap = day - (last.get(m) ?? -99);
        // Two days in a row for a muscle costs its share of the session.
        if (gap < RECOVER_DAYS) c += 4 * (s / size) * (RECOVER_DAYS - gap);
        if (s >= 2) next.set(m, day);
      }
      // A missed day waits: each place further back costs.
      if (isMissed.has(r.id) && !order.includes(r.id)) c += pos;
      // Otherwise the plan's own order, from where they left off.
      const prev = pos === 0 ? (first - 1 + n) % n : index.get(order[pos - 1])!;
      if (stepsFrom(prev, index.get(r.id)!) !== 1 % n) c += 0.3;
      const rest = [...left];
      rest.splice(left.indexOf(r), 1);
      walk(rest, [...order, r.id], next, c);
    }
  };
  walk(items, [], lastMuscle, 0);
  return { order: best.order, missed, days: slots.slice(0, best.order.length) };
}

export interface WeekSoFar {
  /** Plan days done this week, in the order they were done. */
  done: string[];
  /** Plan days left, in order. */
  left: string[];
  /** Working sets done this week, from every session. */
  sets: MuscleSets;
  /** Sessions this week, plan days or not. */
  sessions: number;
}

/** Sets that make a session real training, not one opened and left. */
const REAL_SESSION_SETS = 4;

/**
 * What is left of the week on the morning of `today` (sessions of today not
 * counted). A day that was first in line when they trained something else was
 * passed over: it moves back one place, so the same day is never offered again
 * and again to someone who does not want it now.
 */
export function weekSoFar(plan: WeekPlan, routines: PlanRoutine[], sessions: LoggedSession[], weekStart: string, today: string): WeekSoFar {
  const inWeek = sessions.filter((s) => s.day >= weekStart && s.day < today).sort((a, b) => a.day.localeCompare(b.day));
  const left = [...plan.order];
  const done: string[] = [];
  for (const s of inWeek) {
    const first = left[0];
    const id = planDayOf(s, routines);
    const at = id ? left.indexOf(id) : -1;
    if (id && at >= 0) {
      left.splice(at, 1);
      done.push(id);
    }
    const passedOver = at !== 0 && (at > 0 || total(sessionSets(s)) >= REAL_SESSION_SETS);
    if (passedOver && left.length > 1) {
      // Only behind a day this week has not seen yet, never behind a repeat.
      const next = left.findIndex((x) => x !== first && !done.includes(x));
      if (next > 0) left.unshift(...left.splice(next, 1));
    }
  }
  return { done, left, sets: sumSets(inWeek.map(sessionSets)), sessions: inWeek.length };
}
