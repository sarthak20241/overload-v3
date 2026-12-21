/**
 * Today's workout, made fresh for one person and one day.
 *
 * It starts from the week plan (weekPlan.ts) and answers to what is true today:
 * the place, equipment, time and injuries Drona's notes give for this date, the
 * muscles still tired, a low readiness score, the muscles the week is about to
 * leave behind, and what was lifted last time. The saved routine is only the
 * starting point and is never changed.
 *
 * Code decides everything here. Nothing is guessed: each change is kept with
 * its reason (`changes`), and the line on the card is made from those reasons,
 * so it can never claim something the data does not say.
 *
 * Design and order of the steps: .planning/today-engine.md. Pure; tested in
 * dayPlan.test.ts; run on real past days by scripts/today-engine/replay.mts.
 */
import { estimateWorkoutMinutes } from '../ai-coach/sessionTime.ts';
import { kitAllows as labelAllows } from './exerciseKit.ts';
import { rankSwaps } from './exerciseSwaps.ts';
import { HOME_MOVE_NAMES, homeMoves } from './homeMoves.ts';
import type { DayWorkout, DayWorkoutExercise } from './plannedDays.ts';
import { countsReps } from './slotTarget.ts';
import { muscleParent } from './todayPick.ts';
import {
  daysApart, type EngineExercise, exerciseMuscle, type LoggedSession, type MuscleSets, type PlanRoutine,
  type PlanSlot, routineSets, sessionSets, sumSets, type WeekPlan, weekSoFar,
} from './weekPlan.ts';

/** What the person has to train with. */
export type Kit = 'none' | 'weights' | 'gym';

/** A dated limit, read from Drona's notes. An absent date has no end on that side. */
export interface DayLimit {
  from?: string | null; // YYYY-MM-DD, first day it counts
  until?: string | null; // YYYY-MM-DD, last day it counts
  kit?: Kit | null;
  /** The most minutes a session may take. */
  minutes?: number | null;
  /** Parent muscles to leave alone ("shoulders"). */
  avoid_muscles?: string[] | null;
  /** Movements to leave out (exerciseVocab SWAP_PATTERN_VALUES). */
  avoid_patterns?: string[] | null;
  /** Why, in a few words that can follow "for": "your trip", "your knee". */
  why?: string | null;
}

export interface DayPlanInput {
  today: string;
  /** First day of this phase week. */
  weekStart: string;
  /** First day of the phase. Weeks before it say nothing about how this plan is kept. */
  phaseStart: string;
  week: WeekPlan;
  routines: PlanRoutine[];
  /** Finished sessions of the last 12 weeks, any order. Sessions of today count as work already done. */
  sessions: LoggedSession[];
  limits?: DayLimit[] | null;
  /** The readiness score says to go easy. Null or absent: not known. */
  lowReadiness?: boolean | null;
  /** Every exercise the person can be given: the catalog and their own. */
  catalog: EngineExercise[];
  /** Lower-case names of well-known exercises; they lead in a swap. */
  commonNames?: ReadonlySet<string> | null;
}

export type DayChange =
  | { kind: 'swapped'; from: string; to: string; why: string | null }
  | { kind: 'left_out'; exercise: string; why: string | null }
  | { kind: 'moved'; instead_of: string; muscles: string[] }
  | { kind: 'eased'; muscles: string[] }
  | { kind: 'lighter_day' }
  | { kind: 'added'; muscle: string; sets: number; exercises: string[] }
  | { kind: 'shorter'; minutes: number }
  | { kind: 'weight_up'; exercise: string; from: number; to: number }
  | { kind: 'weight_back'; exercise: string; from: number; to: number };

export interface DayPlan {
  /** The routine it grew from. */
  routine_id: string;
  workout: DayWorkout;
  changes: DayChange[];
  /** One or two true sentences for the card. */
  reason: string;
  /** The week's sessions are all done: this one is extra. */
  extra: boolean;
}

/** Sets on a muscle that still show the next day, and two days later. */
const TIRED_AFTER_1 = 4;
const TIRED_AFTER_2 = 10;
/** A session mostly on tired muscles waits for another day of the week. */
const TOO_TIRED = 0.5;
/** A muscle this many sets behind gets work today. */
const REAL_GAP = 3;
const MAX_ADDED_MUSCLES = 2;
const MAX_ADDED_SETS = 6;
/** Sets of one muscle in one session, with what is added. */
const MAX_SETS_PER_MUSCLE = 10;
/** With no stated time, added work may stretch the session by this much. */
const STRETCH_MINUTES = 10;
/** Away from a muscle this long: start lighter. */
const AWAY_DAYS = 21;
const HABIT_WEEKS = 3;

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

// ── Limits ──────────────────────────────────────────────────────────────────

interface Today {
  kit: Kit;
  kitWhy: string | null;
  minutes: number | null;
  muscles: Map<string, string | null>;
  patterns: Map<string, string | null>;
}

/** The limits that hold on `day`, put together: the strictest of each wins. */
export function limitsOn(limits: DayLimit[] | null | undefined, day: string): Today {
  const out: Today = { kit: 'gym', kitWhy: null, minutes: null, muscles: new Map(), patterns: new Map() };
  const order: Kit[] = ['none', 'weights', 'gym'];
  for (const l of limits ?? []) {
    if ((l.from && day < l.from) || (l.until && day > l.until)) continue;
    const why = l.why?.trim() || null;
    if (l.kit && order.indexOf(l.kit) < order.indexOf(out.kit)) {
      out.kit = l.kit;
      out.kitWhy = why;
    }
    if (l.minutes && l.minutes > 0) out.minutes = Math.min(out.minutes ?? Infinity, l.minutes);
    for (const m of l.avoid_muscles ?? []) {
      const p = muscleParent(m);
      if (p) out.muscles.set(p, why);
    }
    for (const p of l.avoid_patterns ?? []) out.patterns.set(lower(p), why);
  }
  return out;
}

// Bodyweight moves that still need a bar, a bench, rings or a wheel.
const NEEDS_GEAR = /pull-?\s?ups?|chin-?\s?ups?|muscle-?\s?ups?|\bhang|inverted|\bdips?\b|\bbars?\b|\brings?\b|\bropes?\b|\bbands?\b|bench|\bbox\b|wheel|roller|captain|suspen|trx|machine|\bball\b|roman|ghd|glute[- ]?ham|\bsled\b|parallel/i;
// Moves filed under dumbbells that need more than a pair of them.
const NEEDS_BENCH = /incline|decline|bench|preacher|seated|machine|cable|kettlebell/i;

/** Can this exercise be done with what they have today? */
export function kitAllows(kit: Kit, e: EngineExercise): boolean {
  if (kit === 'gym') return true;
  // The label says it; the name rules below are for a row with none.
  if (e.equipment) return labelAllows(e.equipment, kit === 'weights' ? ['dumbbells'] : []);
  if (HOME_MOVE_NAMES.has(lower(e.name))) return true;
  const category = lower(e.category);
  if (category === 'bodyweight' && lower(e.metric_type) !== 'weighted_bodyweight' && !NEEDS_GEAR.test(e.name)) return true;
  // An imported exercise can be filed under "Other"; its name still says it.
  const dumbbell = category === 'dumbbell' || /dumbbell|\bdb\b|goblet/i.test(e.name);
  return kit === 'weights' && dumbbell && !NEEDS_BENCH.test(e.name);
}

// ── Recovery ────────────────────────────────────────────────────────────────

/** Muscles not ready for hard work today, from what was done in the last two days. */
export function tiredMuscles(sessions: LoggedSession[], today: string): Set<string> {
  const oneDay: MuscleSets[] = [];
  const twoDays: MuscleSets[] = [];
  for (const s of sessions) {
    const ago = daysApart(s.day, today);
    if (ago === 0 || ago === 1) oneDay.push(sessionSets(s));
    if (ago === 2) twoDays.push(sessionSets(s));
  }
  const out = new Set<string>();
  for (const [m, n] of sumSets(oneDay)) if (n >= TIRED_AFTER_1) out.add(m);
  for (const [m, n] of sumSets(twoDays)) if (n >= TIRED_AFTER_2) out.add(m);
  return out;
}

/** Skill and speed moves: never a stand-in for an ordinary lift. */
const SPORT = new Set(['olympic', 'jump', 'throw', 'other']);

/**
 * The best stand-in for `from`. At the gym and with weights at home the shared
 * list ranks them; with nothing but the body, only the hand-picked home moves
 * count (homeMoves.ts): the same movement first, then the list's own order.
 */
function standIn(from: EngineExercise, kit: Kit, pool: EngineExercise[], home: EngineExercise[], used: Set<string>, doneIds: Set<string>, common?: ReadonlySet<string> | null): EngineExercise | null {
  const fit = home.filter((e) => !used.has(e.id) && exerciseMuscle(e) === exerciseMuscle(from));
  const same = fit.find((e) => e.swap_pattern === lower(from.swap_pattern)) ?? null;
  if (kit === 'none') return same ?? fit[0] ?? null;
  const ranked = rankSwaps({ from, exercises: pool, doneIds, commonNames: common, excludeIds: used });
  return ranked.find((o) => !SPORT.has(lower(o.exercise.swap_pattern)))?.exercise ?? same ?? fit[0] ?? null;
}

const tiredShare = (work: MuscleSets, tired: Set<string>) => {
  let all = 0;
  let hit = 0;
  for (const [m, n] of work) {
    all += n;
    if (tired.has(m)) hit += n;
  }
  return all === 0 ? 0 : hit / all;
};

/**
 * Is today's session the one the plan means, with at least the rest the plan
 * gave it? Then its two days in a row for a muscle are meant, and stay whole.
 */
function onSchedule(week: WeekPlan, done: string[], sessionsThisWeek: number, lastDay: string | null, today: string): boolean {
  const k = done.length;
  const days = week.days;
  if (!days || days.length !== week.order.length || k >= days.length || sessionsThisWeek !== k) return false;
  if (done.some((id, i) => id !== week.order[i])) return false;
  const planned = k === 0 ? days[0] + 7 - days[days.length - 1] : days[k] - days[k - 1];
  return !lastDay || daysApart(lastDay, today) >= planned;
}

// ── Weights ─────────────────────────────────────────────────────────────────

const HEAVY = new Set(['squat', 'hinge', 'hip_thrust']);

/** The step up for a lift: plates on a bar, the next pair of dumbbells. */
function step(e: EngineExercise): number {
  if (lower(e.category) === 'dumbbell') return 2;
  return lower(e.category) === 'barbell' && HEAVY.has(lower(e.swap_pattern)) ? 5 : 2.5;
}

/**
 * The weight to start at, from the last session that had this exercise.
 * Up one step only when every set at the top weight (2 or more) reached the
 * top of the rep range, and only when the step is at most a tenth of the weight.
 */
export function nextWeight(
  slot: Pick<PlanSlot, 'exercise' | 'reps_max'>,
  sessions: LoggedSession[],
  today: string,
  hold = false,
): { weight: number; last: number; move: 'up' | 'same' | 'back' } | null {
  if ((lower(slot.exercise.metric_type) || 'weight_reps') !== 'weight_reps') return null;
  let last: { day: string; sets: LoggedSession['exercises'][number]['sets'] } | null = null;
  for (const s of sessions) {
    if (s.day > today || (last && s.day <= last.day)) continue;
    const sets = s.exercises
      .filter((x) => x.exercise.id === slot.exercise.id || lower(x.exercise.name) === lower(slot.exercise.name))
      .flatMap((x) => x.sets).filter((x) => (x.weight_kg ?? 0) > 0);
    if (sets.length > 0) last = { day: s.day, sets };
  }
  if (!last) return null;
  const top = Math.max(...last.sets.map((s) => s.weight_kg!));
  const atTop = last.sets.filter((s) => s.weight_kg === top);
  // A break is three weeks without the muscle. Three weeks on other lifts for
  // the same muscle is not one.
  const muscle = exerciseMuscle(slot.exercise);
  const trained = sessions.some((s) => s.day <= today && daysApart(s.day, today) < AWAY_DAYS && !!muscle && (sessionSets(s).get(muscle) ?? 0) >= 2);
  if (daysApart(last.day, today) >= AWAY_DAYS && !trained) {
    const back = Math.round((top * 0.9) / 0.5) * 0.5;
    return back < top ? { weight: back, last: top, move: 'back' } : { weight: top, last: top, move: 'same' };
  }
  const by = step(slot.exercise);
  const earned = !hold && slot.reps_max > 0 && atTop.length >= 2 && atTop.every((s) => (s.reps ?? 0) >= slot.reps_max) && by <= top / 10;
  return earned ? { weight: top + by, last: top, move: 'up' } : { weight: top, last: top, move: 'same' };
}

// ── The day ─────────────────────────────────────────────────────────────────

interface Row {
  slot: PlanSlot;
  sets: number;
  added: boolean;
}

// A run or a plank carries filler reps: its time is what counts (slotTarget.ts).
const repsText = (s: PlanSlot) =>
  s.reps_max > 0 && countsReps({ ...s, metric_type: s.exercise.metric_type }) ? `${s.reps_min}-${s.reps_max}` : s.target_duration_seconds ? `${s.target_duration_seconds}s` : '';
const minutesOf = (rows: Row[]) =>
  estimateWorkoutMinutes({ exercises: rows.map((r) => ({ sets: r.sets, reps: repsText(r.slot), rest_seconds: r.slot.rest_seconds })) });
const rowSets = (rows: Row[]) =>
  routineSets({ id: '', name: '', slots: rows.map((r) => ({ ...r.slot, sets: r.sets })) });

const SWAP_METRICS = new Set(['weight_reps', 'bodyweight_reps', 'duration']);

/** The slot with another exercise in it, its reps fitted to how that one is measured. */
function refit(slot: PlanSlot, exercise: EngineExercise): PlanSlot {
  const was = lower(slot.exercise.metric_type) || 'weight_reps';
  const is = lower(exercise.metric_type) || 'weight_reps';
  const next: PlanSlot = { ...slot, exercise, note: null };
  if (is === 'duration' && was !== 'duration') return { ...next, reps_min: 0, reps_max: 0, target_duration_seconds: 30, target_distance_m: null };
  if (was === 'duration' && is !== 'duration') return { ...next, reps_min: 8, reps_max: 12, target_duration_seconds: null, target_distance_m: null };
  // Without a load, the same muscle needs more reps.
  if (is === 'bodyweight_reps' && was === 'weight_reps') return { ...next, reps_min: Math.max(10, slot.reps_min), reps_max: Math.max(20, slot.reps_max) };
  return next;
}

/** Sessions this person really does in a week of this phase, or null before its first full week. */
function weeklyHabit(sessions: LoggedSession[], weekStart: string, phaseStart: string): number | null {
  const weeks = Math.min(HABIT_WEEKS, Math.floor(daysApart(phaseStart, weekStart) / 7));
  if (weeks < 1) return null;
  const counts = Array.from({ length: weeks }, () => 0);
  for (const s of sessions) {
    const ago = daysApart(s.day, weekStart);
    if (ago > 0 && ago <= weeks * 7) counts[Math.floor((ago - 1) / 7)] += 1;
  }
  const trained = counts.filter((n) => n > 0);
  return trained.length === 0 ? null : Math.ceil(trained.reduce((a, b) => a + b, 0) / trained.length);
}

export function planDay(input: DayPlanInput): DayPlan | null {
  const { today, routines, sessions } = input;
  if (routines.length === 0 || input.week.order.length === 0) return null;
  const byId = new Map(routines.map((r) => [r.id, r] as const));
  const so = weekSoFar(input.week, routines, sessions, input.weekStart, today);
  const limit = limitsOn(input.limits, today);
  const tired = tiredMuscles(sessions, today);
  const lastDay = sessions.reduce<string | null>((d, s) => (s.day <= today && (!d || s.day > d) ? s.day : d), null);
  const meant = onSchedule(input.week, so.done, so.sessions, lastDay, today);
  const changes: DayChange[] = [];

  // 1. Base: the first day left whose muscles are ready. A finished week
  //    starts its list again.
  const extra = so.left.length === 0;
  const queue = extra ? [...input.week.order] : so.left;
  const share = (id: string) => tiredShare(routineSets(byId.get(id)!), tired);
  const baseId = (meant ? queue[0] : queue.find((id) => share(id) < TOO_TIRED))
    ?? [...queue].sort((a, b) => share(a) - share(b))[0];
  const base = byId.get(baseId)!;
  if (baseId !== queue[0]) {
    const first = byId.get(queue[0])!;
    changes.push({ kind: 'moved', instead_of: first.name, muscles: [...routineSets(first).keys()].filter((m) => tired.has(m)) });
  }

  // 2. Limits: swap what cannot be done today, leave out what must rest.
  const doneCount = new Map<string, number>();
  for (const s of sessions) for (const e of s.exercises) doneCount.set(e.exercise.id, (doneCount.get(e.exercise.id) ?? 0) + 1);
  const doneIds = new Set(doneCount.keys());
  const allowed = (e: EngineExercise) => {
    const m = exerciseMuscle(e);
    return kitAllows(limit.kit, e) && !(m && limit.muscles.has(m)) && !limit.patterns.has(lower(e.swap_pattern));
  };
  const home = homeMoves(input.catalog).filter(allowed);
  // With weights at home a bodyweight swap is a home move too, not any row of the list.
  const swapPool = input.catalog.filter((e) => SWAP_METRICS.has(lower(e.metric_type) || 'weight_reps') && allowed(e)
    && (limit.kit === 'gym' || lower(e.category) !== 'bodyweight' || HOME_MOVE_NAMES.has(lower(e.name))));
  let rows: Row[] = [];
  const inSession = new Set(base.slots.map((s) => s.exercise.id));
  for (const slot of base.slots) {
    if (allowed(slot.exercise)) {
      rows.push({ slot, sets: slot.sets, added: false });
      continue;
    }
    const m = exerciseMuscle(slot.exercise);
    const resting = !!m && limit.muscles.has(m);
    const why = resting
      ? limit.muscles.get(m!) ?? null
      : limit.patterns.has(lower(slot.exercise.swap_pattern)) ? limit.patterns.get(lower(slot.exercise.swap_pattern)) ?? null : limit.kitWhy;
    const to = resting ? null : standIn(slot.exercise, limit.kit, swapPool, home, inSession, doneIds, input.commonNames);
    if (!to) {
      changes.push({ kind: 'left_out', exercise: slot.exercise.name, why });
      continue;
    }
    inSession.add(to.id);
    changes.push({ kind: 'swapped', from: slot.exercise.name, to: to.name, why });
    rows.push({ slot: refit(slot, to), sets: slot.sets, added: false });
  }

  // 3. Tired muscles get half; a low day takes one set off everything.
  const eased = new Set<string>();
  for (const r of rows) {
    const m = exerciseMuscle(r.slot.exercise);
    if (!meant && m && tired.has(m) && r.sets > 1) {
      r.sets = Math.ceil(r.sets / 2);
      eased.add(m);
    }
  }
  if (eased.size > 0) changes.push({ kind: 'eased', muscles: [...eased] });
  if (input.lowReadiness) {
    for (const r of rows) if (r.sets > 2) r.sets -= 1;
    changes.push({ kind: 'lighter_day' });
  }

  // 4. Missed muscles: what the week planned, minus what is done, minus what
  //    today and the sessions still to come can hold. Someone who trains three
  //    days of a five-day plan gets the two days they never reach blended in.
  const target = sumSets(input.week.order.map((id) => routineSets(byId.get(id)!)));
  const later = [...so.left];
  if (!extra) later.splice(later.indexOf(baseId), 1);
  const daysLeft = Math.max(0, 6 - daysApart(input.weekStart, today));
  const habit = weeklyHabit(sessions, input.weekStart, input.phaseStart);
  const room = Math.min(later.length, daysLeft, habit == null ? Infinity : Math.max(0, habit - so.sessions - 1));
  const comes = sumSets(later.slice(0, room).map((id) => routineSets(byId.get(id)!)));
  const behind = (m: string) => (target.get(m) ?? 0) - (so.sets.get(m) ?? 0) - (comes.get(m) ?? 0) - (rowSets(rows).get(m) ?? 0);

  const cap = limit.minutes ?? Math.round(minutesOf(base.slots.map((s) => ({ slot: s, sets: s.sets, added: false })))) + STRETCH_MINUTES;
  if (!extra && !input.lowReadiness) {
    // Their own way first: an exercise of the plan they do, then one they do
    // anyway, then one of the plan they have not tried.
    const ownSlot = (e: EngineExercise): PlanSlot => ({ exercise: e, sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90 });
    const planSlots = routines.flatMap((r) => r.slots);
    const planIds = new Set(planSlots.map((s) => s.exercise.id));
    const own = sessions.flatMap((s) => s.exercises.map((e) => e.exercise))
      .filter((e, i, all) => !planIds.has(e.id) && (doneCount.get(e.id) ?? 0) >= 2 && all.findIndex((x) => x.id === e.id) === i
        && (lower(e.metric_type) || 'weight_reps') === 'weight_reps')
      .map(ownSlot);
    const pool = [...planSlots.filter((s) => doneIds.has(s.exercise.id)), ...own, ...planSlots.filter((s) => !doneIds.has(s.exercise.id))]
      .filter((s) => allowed(s.exercise));

    const gaps = [...target.keys()]
      .map((m) => ({ m, gap: behind(m), part: behind(m) / (target.get(m) || 1) }))
      .filter((g) => g.gap >= REAL_GAP && !tired.has(g.m) && !limit.muscles.has(g.m))
      .sort((a, b) => b.part - a.part || b.gap - a.gap);
    let budget = MAX_ADDED_SETS;
    let muscles = 0;
    for (const g of gaps) {
      if (muscles >= MAX_ADDED_MUSCLES || budget < 2) break;
      let want = Math.min(g.gap, budget, muscles === 0 && gaps.length > 1 ? 4 : budget, MAX_SETS_PER_MUSCLE - (rowSets(rows).get(g.m) ?? 0));
      const names: string[] = [];
      let got = 0;
      for (const s of pool) {
        if (want < 2) break;
        if (inSession.has(s.exercise.id) || exerciseMuscle(s.exercise) !== g.m) continue;
        const row: Row = { slot: s, sets: Math.min(3, want), added: true };
        // Make room first: take sets from muscles the week already covers.
        const trial = rows.map((r) => ({ ...r }));
        const over = () => minutesOf([...trial, row]) > cap;
        const spare = (r: Row) => {
          const m = exerciseMuscle(r.slot.exercise);
          return !r.added && r.sets > 2 && !!m && (target.get(m) ?? 0) + 1 <= (so.sets.get(m) ?? 0) + (comes.get(m) ?? 0) + (rowSets(trial).get(m) ?? 0);
        };
        while (over()) {
          const give = [...trial].reverse().find(spare);
          if (!give) break;
          give.sets -= 1;
        }
        while (over() && row.sets > 2) row.sets -= 1;
        if (over()) break;
        rows = [...trial, row];
        inSession.add(s.exercise.id);
        names.push(s.exercise.name);
        got += row.sets;
        want -= row.sets;
        budget -= row.sets;
      }
      if (got > 0) {
        muscles += 1;
        changes.push({ kind: 'added', muscle: g.m, sets: got, exercises: names });
      }
    }
  }

  // 5. Time: the person's minutes are a hard limit. Sets go first, from the
  //    exercise with the most, then whole exercises from the end.
  if (limit.minutes && minutesOf(rows) > limit.minutes) {
    const fits = () => minutesOf(rows) <= limit.minutes!;
    while (!fits() && rows.some((r) => r.sets > 2)) {
      const most = Math.max(...rows.map((r) => r.sets));
      [...rows].reverse().find((r) => r.sets === most)!.sets -= 1;
    }
    while (!fits() && rows.length > 1) rows.pop();
    while (!fits() && rows.some((r) => r.sets > 1)) rows.find((r) => r.sets > 1)!.sets -= 1;
    changes.push({ kind: 'shorter', minutes: limit.minutes });
  }
  if (rows.length === 0) return null;

  // 6. Weights, from the last time.
  const exercises: DayWorkoutExercise[] = rows.map((r) => {
    const e = r.slot.exercise;
    const w = nextWeight(r.slot, sessions, today, !!input.lowReadiness || tired.has(exerciseMuscle(e) ?? ''));
    if (w?.move === 'up') changes.push({ kind: 'weight_up', exercise: e.name, from: w.last, to: w.weight });
    if (w?.move === 'back') changes.push({ kind: 'weight_back', exercise: e.name, from: w.last, to: w.weight });
    return {
      name: e.name,
      muscle_group: e.muscle_group || 'Other',
      category: e.category || 'Other',
      metric_type: e.metric_type || 'weight_reps',
      sets: r.sets,
      reps_min: r.slot.reps_min,
      reps_max: r.slot.reps_max,
      rest_seconds: r.slot.rest_seconds,
      weight_kg: w?.weight ?? null,
      target_duration_seconds: r.slot.target_duration_seconds ?? null,
      target_distance_m: r.slot.target_distance_m ?? null,
      note: r.slot.note ?? null,
    };
  });
  const blended = changes.flatMap((c) => (c.kind === 'added' ? [c.muscle] : []));
  return {
    routine_id: baseId,
    workout: { name: [base.name, ...blended.map(title)].join(' + '), exercises },
    changes,
    reason: reasonFor(base, changes, input.week.missed.includes(baseId) && !so.done.includes(baseId), extra),
    extra,
  };
}

// ── Words ───────────────────────────────────────────────────────────────────

const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** The card's line: the two changes that matter most to the person, said plainly. */
function reasonFor(base: PlanRoutine, changes: DayChange[], missed: boolean, extra: boolean): string {
  const of = <K extends DayChange['kind']>(k: K) => changes.filter((c): c is Extract<DayChange, { kind: K }> => c.kind === k);
  const out: string[] = [];
  const swaps = of('swapped');
  const cut = of('left_out');
  if (swaps.length + cut.length > 0) {
    const why = [...swaps, ...cut].find((c) => c.why)?.why;
    out.push(why ? `Changed for ${why}.` : 'Changed to fit what you can do today.');
  }
  for (const c of of('moved')) out.push(`${c.instead_of} waits a day: your ${list(c.muscles.slice(0, 2))} worked hard.`);
  if (of('lighter_day').length > 0) out.push('You are low on recovery, so today is lighter.');
  const added = of('added');
  if (added.length > 0) out.push(`I added ${list(added.map((c) => `${c.sets} ${c.muscle} sets`))}, so your week does not end short on ${added.length > 1 ? 'them' : 'it'}.`);
  if (missed) out.push(`You missed ${base.name} last week, so today is its day.`);
  for (const c of of('eased')) out.push(`Fewer sets for your ${list(c.muscles.slice(0, 2))}, still tired.`);
  const up = of('weight_up')[0];
  if (up) out.push(`${up.exercise} goes up to ${up.to} kg.`);
  const back = of('weight_back')[0];
  if (back) out.push(`${back.exercise} starts lighter, at ${back.to} kg, after the break.`);
  if (out.length === 0) out.push(extra ? 'Your week is done. This one is extra.' : `${base.name} is next in your plan.`);
  return out.slice(0, 2).join(' ');
}
