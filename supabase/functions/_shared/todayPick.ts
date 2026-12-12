/**
 * Which session the dashboard's TODAY card offers.
 *
 * When the user follows a coach program, the pick comes from the split built
 * for the phase they are in today. A routine outside that split (an old one,
 * a one-off) is never offered over the program's own days.
 *
 * Without a split (no program, or the phase's split not built yet), the pick
 * comes from what the person trains. Someone who trains (3+ sessions in the
 * last 14 days) is offered only the routines their sessions counted as in the
 * last 4 weeks; a blank workout counts as the routine it covers best. Otherwise,
 * or when no session matched a routine, any routine can win except one with
 * under 3 exercises or no known muscle. A real account was offered a never-done
 * one-exercise "Push" (dead hang) for 13 days while it trained Push / Pull /
 * Legs from blank workouts. With no split, "most due" is read from the muscles:
 * a routine counts as trained by any session that covered half of it, so
 * copies of one day share its date.
 *
 * Inside the candidates the rule is "most due": the routine done longest ago,
 * never-done first. In a program split, ties go to day order, which is
 * created_at ascending, because the coach saves a split one day at a time,
 * Day 1 first. So a fresh split opens on Day 1, and a skipped day stays due
 * instead of being jumped.
 *
 * A session counts as the program day it trained, however it was logged. One
 * of the phase's own routines counts as that routine. Any other session (no
 * routine, or the person's own) counts as the day whose muscle groups it
 * covers best, when it covers at least half of them. No tester had ever opened
 * an active program's routine, so without this the pick never moved.
 *
 * What comes next weighs the last 7 days first: a day at least half of whose
 * muscle groups were trained in them, by any mix of sessions, waits behind a
 * day whose muscles were left alone. Then "most due", then day order.
 *
 * Rest days come from the phase's week pattern (Day 1..Day 7, "Rest" for a day
 * off), and the pattern follows the user, not the calendar. The n-th session of
 * the phase sits on the n-th training day of the pattern; the rest days after
 * that training day must pass before the next session is due. A missed day
 * never piles up: once the rest has passed, the session simply stays due.
 *
 * With no routines at all, the pick comes from the split the person's own
 * sessions follow (historySplit.ts): someone who imported their history, or
 * logs every session as a blank workout, is offered the most due day of it,
 * built from their last session of that day.
 *
 * The same goes for someone who has a plan or routines but trains their own
 * way: when most of their lifting sessions of the last 2 weeks (since the
 * phase began, for a plan) count as none of the plan's days or routines, the
 * pick follows the split those other sessions make, and `instead` keeps what
 * the plan or routines would have offered.
 *
 * Pure: no React, no network; its one import is the history reading, pure too.
 * Unit-tested in todayPick.test.ts and historySplit.test.ts.
 */
import { detectHistorySplit, familyOf, isLiftingSession, sessionKey, type HistorySplit, type InsteadOf } from './historySplit.ts';

/**
 * An embedded exercise row: all the pick reads is its muscle group. PostgREST
 * sends a to-one embed as one object; supabase-js without generated types
 * calls it a list, so both are read.
 */
type PickExerciseRow = {
  muscle_group?: string | null;
  /** Read only by the history pick (historySplit.ts), which builds a day from a session. */
  name?: string | null;
  category?: string | null;
  metric_type?: string | null;
};
type PickExercise = PickExerciseRow | PickExerciseRow[] | null;
const muscleGroupOf = (e: PickExercise | undefined) => (Array.isArray(e) ? e[0] : e)?.muscle_group;

export interface PickRoutine {
  id: string;
  name?: string | null;
  created_at?: string | null;
  program_phase_id?: string | null;
  /** Its exercises, as `routine_exercises(exercises(...))` embeds them. Absent = muscles unknown. */
  routine_exercises?: { exercises?: PickExercise }[] | null;
}

export interface PickSet {
  completed?: boolean | null;
  set_type?: string | null;
  exercises?: PickExercise;
  // What the history pick copies into the day it builds. Absent = not read.
  weight_kg?: number | string | null;
  reps?: number | string | null;
  duration_seconds?: number | null;
  distance_m?: number | string | null;
  order?: number | null;
}

export interface PickWorkout {
  name?: string | null;
  routine_id?: string | null;
  started_at?: string | null;
  /** Null on a legacy row, or while a finished workout is still syncing. */
  finished_at?: string | null;
  created_at?: string | null;
  /** Its sets: the app names them `sets`, the database `workout_sets`. */
  sets?: PickSet[] | null;
  workout_sets?: PickSet[] | null;
}

/** The persisted program shape the pick needs: when it started, and its phases. */
export interface PickProgram {
  /** The program row id. A new program is a new plan, so it re-picks the day. */
  id?: string;
  start_date: string; // YYYY-MM-DD, local
  phases: {
    id: string;
    duration_weeks: number;
    start_offset_weeks: number;
    /** 7 labels, Day 1 first, "Rest" for a day off. Already normalized by the
     *  caller (lib/weekPattern weekPatternFor); absent = no rest days known. */
    week_pattern?: string[] | null;
  }[];
}

export const REST_LABEL = 'Rest';

export type TodayPick<R extends PickRoutine> =
  /** A rest day in the phase's week. `next` is the session due after it, on `resumesOn`. */
  | { kind: 'rest'; routine: null; fromProgram: true; next: R; resumesOn: Date }
  | { kind: 'complete'; routine: null; completedWorkout: PickWorkout; fromProgram: false }
  | { kind: 'new'; routine: null; fromProgram: false }
  /**
   * The sessions follow a split of their own: `split.days[0]` is today's, as a
   * day's own workout. With no routines, `instead` is absent. With routines or
   * a plan the person mostly trains around, `instead` is what those would have
   * offered (the plan's day, or its rest day).
   */
  | {
    kind: 'history';
    routine: null;
    fromProgram: false;
    split: HistorySplit;
    instead?: { kind: 'planned'; routine: R; fromProgram: boolean; scheduled: boolean } | { kind: 'rest'; routine: null; fromProgram: true; next: R; resumesOn: Date };
  }
  /** `scheduled`: a week pattern was applied, so this session is due on this very day. */
  | { kind: 'planned'; routine: R; fromProgram: boolean; scheduled: boolean };

export interface TodayPickInput<R extends PickRoutine> {
  routines: R[] | null | undefined;
  workouts: PickWorkout[] | null | undefined;
  program?: PickProgram | null;
  /** Defaults to now; injectable for tests. */
  now?: Date;
}

const ms = (iso: string | null | undefined) => {
  const t = new Date(iso || 0).getTime();
  return Number.isFinite(t) ? t : 0;
};

/** Local-midnight day count from a YYYY-MM-DD to `now`. Never UTC. */
function daysSince(startISO: string, now: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(startISO);
  if (!m) return null;
  const start = new Date(+m[1], +m[2] - 1, +m[3]).getTime();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((today - start) / 86_400_000);
}

/** The phase today falls in, or null (not started, ended, or no program). */
function currentPhase(program: PickProgram | null | undefined, now: Date) {
  if (!program) return null;
  const days = daysSince(program.start_date, now);
  if (days == null || days < 0) return null;
  for (const ph of program.phases) {
    if (days >= ph.start_offset_weeks * 7 && days < (ph.start_offset_weeks + ph.duration_weeks) * 7) {
      return ph;
    }
  }
  return null;
}

/** The id of the phase today falls in, or null (not started, ended, or no program). */
export function currentPhaseId(program: PickProgram | null | undefined, now: Date = new Date()): string | null {
  return currentPhase(program, now)?.id ?? null;
}

// ── Muscles ─────────────────────────────────────────────────────────────────
// Compared at the parent group, so a day of Lats and a day of Back are the same
// work. Heads follow lib/exercises MUSCLE_GROUP_REFINEMENTS (Adductors, listed
// under three legs groups, goes to the first). An unknown name is its own group.
const PARENT_OF: Record<string, string> = {};
for (const [parent, heads] of Object.entries({
  chest: ['upper chest', 'mid chest', 'lower chest'],
  back: ['lats', 'upper back', 'lower back', 'traps'],
  shoulders: ['front delts', 'side delts', 'rear delts', 'neck'],
  biceps: ['biceps long head', 'biceps short head', 'brachialis'],
  triceps: ['triceps long head', 'triceps lateral head', 'triceps medial head'],
  forearms: ['wrist flexors', 'wrist extensors', 'brachioradialis', 'grip'],
  core: ['abs', 'lower abs', 'obliques'],
  quads: ['outer quads', 'inner quads', 'hip flexors', 'adductors'],
  glutes: ['glute max', 'glute medius'],
  calves: ['gastrocnemius', 'soleus', 'tibialis'],
})) {
  PARENT_OF[parent] = parent;
  for (const head of heads) PARENT_OF[head] ??= parent;
}

/** The parent group of a muscle, lower case. "Other" and blanks say nothing.
 *  Kept in step with lib/exercises by a test in todayPick.test.ts. */
export function muscleParent(group: string | null | undefined): string | null {
  const g = (group ?? '').trim().toLowerCase();
  if (!g || g === 'other') return null;
  return PARENT_OF[g] ?? g;
}

function routineMuscles(r: PickRoutine): Set<string> {
  const out = new Set<string>();
  for (const re of r.routine_exercises ?? []) {
    const p = muscleParent(muscleGroupOf(re?.exercises));
    if (p) out.add(p);
  }
  return out;
}

/** What a session trained: its completed working sets. Warm-ups train nothing. */
function workoutMuscles(w: PickWorkout): Set<string> {
  const out = new Set<string>();
  for (const s of w.sets ?? w.workout_sets ?? []) {
    if (!s || s.completed === false || s.set_type === 'warmup') continue;
    const p = muscleParent(muscleGroupOf(s.exercises));
    if (p) out.add(p);
  }
  return out;
}

/** Share of a day's muscle groups found in `trained`. */
const coverage = (day: Set<string>, trained: Set<string>) => {
  if (day.size === 0) return 0;
  let hit = 0;
  for (const m of day) if (trained.has(m)) hit += 1;
  return hit / day.size;
};

/** At least this share of a day's muscle groups is that day's work. */
const COVERS_DAY = 0.5;
/** How far back "trained lately" looks, in days before today. */
const LATELY_DAYS = 7;
/** With no split: this many sessions in ACTIVE_DAYS make a person who trains. */
const ACTIVE_SESSIONS = 3;
const ACTIVE_DAYS = 14;
/** With no split, a trainer's TODAY comes from the routines used in this many days. */
const IN_USE_DAYS = 28;
/** Their own way: lifting sessions of this many days that counted as no day or routine... */
const OWN_DAYS = 14;
/** ...at least this many of them... */
const OWN_MIN_SESSIONS = 3;
/** ...and at least this share of the lifting sessions in that time. */
const OWN_SHARE = 0.6;
/** A routine smaller than this is never offered on its own merit. */
const MIN_EXERCISES = 3;

/**
 * Worth offering when nothing says the person uses it: 3+ exercises and at
 * least one known muscle (not all "Other"). A routine whose exercises were not
 * read (no routine_exercises at all) is not judged.
 */
function isOfferable(r: PickRoutine, muscles: Set<string>): boolean {
  if (r.routine_exercises == null) return true;
  return r.routine_exercises.length >= MIN_EXERCISES && muscles.size > 0;
}

/** A local calendar day as a whole number, so day arithmetic never meets DST. */
const dayNumber = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
const fromDayNumber = (n: number) => {
  const u = new Date(n * 86_400_000);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), 12);
};

export function pickToday<R extends PickRoutine>(input: TodayPickInput<R>): TodayPick<R> {
  const now = input.now ?? new Date();
  const workouts = input.workouts ?? [];
  const routines = input.routines ?? [];

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  // "Done today" means FINISHED today: a session that ran past midnight still
  // counts. Rows without finished_at fall back to when they started.
  const doneAt = (w: PickWorkout) => ms(w.finished_at || w.started_at || w.created_at);
  const completedWorkout = workouts.reduce<PickWorkout | null>((latest, workout) => {
    const at = doneAt(workout);
    if (at < startOfToday) return latest;
    const latestAt = latest ? doneAt(latest) : -1;
    return at > latestAt ? workout : latest;
  }, null);
  if (completedWorkout) {
    return { kind: 'complete', routine: null, completedWorkout, fromProgram: false };
  }
  if (routines.length === 0) {
    const split = detectHistorySplit(workouts, now);
    return split
      ? { kind: 'history', routine: null, fromProgram: false, split }
      : { kind: 'new', routine: null, fromProgram: false };
  }

  const phase = currentPhase(input.program, now);
  const phaseRoutines = phase ? routines.filter((r) => r.program_phase_id === phase.id) : [];
  const fromProgram = phaseRoutines.length > 0;

  const muscles = new Map(routines.map((r) => [r, routineMuscles(r)] as const));
  const startedAt = (w: PickWorkout) => ms(w.started_at || w.created_at);
  const offerable = (r: R) => isOfferable(r, muscles.get(r)!);
  // Day order: a split's days by created_at; otherwise the list's own order
  // (the dashboard's routines arrive newest first, and onboarding staggers
  // created_at so Day A leads it).
  const dayOrder = (a: R, b: R) =>
    fromProgram ? ms(a.created_at) - ms(b.created_at) : routines.indexOf(a) - routines.indexOf(b);

  // Which routine each session counts as, oldest first.
  // - In a split: a session of one of its days counts as that day. Any other
  //   counts as the day it covers best (at least half), a tie going to the day
  //   that was due then.
  // - With no split: a session of any routine counts as that routine (by id,
  //   else by name). Any other counts as the offerable routine it covers best,
  //   a tie going to the one the person counted last, so copies of one day do
  //   not each soak up a session.
  const sessionOf = (w: PickWorkout): R | undefined => {
    const pool = fromProgram ? phaseRoutines : routines;
    const byId = w.routine_id ? pool.find((r) => r.id === w.routine_id) : undefined;
    if (byId) return byId;
    const name = (w.name ?? '').trim().toLowerCase();
    if (!name) return undefined;
    let named = pool.filter((r) => (r.name ?? '').trim().toLowerCase() === name);
    // "Push 1 + Cardio" and "mini Push 1" are Push 1 sessions too (historySplit
    // sessionKey), when no routine has the exact name. Imported sessions carry
    // names like these and muscle group "Other", so their muscles cannot match them.
    if (named.length === 0) {
      const key = sessionKey(name);
      if (key) named = pool.filter((r) => sessionKey(r.name) === key);
    }
    return fromProgram ? named[0] : named.find(offerable) ?? named[0];
  };
  const coverPool = fromProgram ? phaseRoutines : routines.filter(offerable);
  const lastDone = new Map<R, number>(); // never done -> absent -> most due
  const countsAs = new Map<PickWorkout, R>();
  for (const w of [...workouts].sort((a, b) => startedAt(a) - startedAt(b))) {
    let day = sessionOf(w);
    if (!day) {
      const trained = workoutMuscles(w);
      day = coverPool
        .map((r) => ({ r, c: coverage(muscles.get(r)!, trained), back: coverage(trained, muscles.get(r)!) }))
        .filter((x) => x.c >= COVERS_DAY)
        .sort((a, b) => b.c - a.c
          // With no split, a shoulders-only routine is not a push session:
          // the routine that holds more of the session wins.
          || (fromProgram ? 0 : b.back - a.back)
          || (fromProgram
            ? (lastDone.get(a.r) ?? 0) - (lastDone.get(b.r) ?? 0)
            : (lastDone.get(b.r) ?? 0) - (lastDone.get(a.r) ?? 0))
          || dayOrder(a.r, b.r))[0]?.r;
    }
    if (!day) continue;
    countsAs.set(w, day);
    lastDone.set(day, Math.max(lastDone.get(day) ?? 0, startedAt(w)));
  }

  // Muscle groups trained in the last 7 days, by any session.
  const since = startOfToday - LATELY_DAYS * 86_400_000;
  const lately = new Set<string>();
  let recentSessions = 0;
  for (const w of workouts) {
    const at = doneAt(w);
    if (at >= since && at < startOfToday) for (const m of workoutMuscles(w)) lately.add(m);
    if (at >= startOfToday - ACTIVE_DAYS * 86_400_000 && at < startOfToday) recentSessions += 1;
  }

  // The routines that can win.
  // - A split: its days.
  // - No split, and the person trains (3+ sessions in 14 days): the routines
  //   their sessions counted as in the last 4 weeks.
  // - Otherwise (or none of those): every offerable routine, else every one.
  let candidates: R[];
  if (fromProgram) {
    candidates = phaseRoutines;
  } else {
    const inUseSince = startOfToday - IN_USE_DAYS * 86_400_000;
    const inUse = recentSessions >= ACTIVE_SESSIONS
      ? routines.filter((r) => (lastDone.get(r) ?? 0) >= inUseSince)
      : [];
    const usable = routines.filter(offerable);
    candidates = inUse.length > 0 ? inUse : usable.length > 0 ? usable : routines;
  }

  // When a routine's work was last done. In a split, the day a session counted
  // as. With no split, also any session that covered it (at least half), so
  // copies of one day share its date and the rotation is read from the muscles.
  const lastTrained = new Map<R, number>();
  for (const r of candidates) {
    let t = lastDone.get(r) ?? 0;
    if (!fromProgram && muscles.get(r)!.size > 0) {
      for (const w of workouts) {
        if (startedAt(w) > t && coverage(muscles.get(r)!, workoutMuscles(w)) >= COVERS_DAY) t = startedAt(w);
      }
    }
    lastTrained.set(r, t);
  }

  // A day done in the window counts too: its sets may still be syncing, or it
  // has no muscles to read.
  const trainedLately = (r: R) =>
    ((lastDone.get(r) ?? 0) >= since || coverage(muscles.get(r)!, lately) >= COVERS_DAY ? 1 : 0);

  // Numbered days of one family ("Pull 1", "Pull 2") wait together: with no
  // split, "Pull 1" is not due the day after "Pull 2". Muscles say the same
  // when they are known; a routine saved from imported sessions (all "Other")
  // has only its name to go by.
  const familyLast = new Map<string, number>();
  const familyKey = (r: R) => {
    const k = sessionKey(r.name);
    return k && familyOf(k) !== k ? familyOf(k) : null;
  };
  if (!fromProgram) {
    for (const r of candidates) {
      const f = familyKey(r);
      if (f) familyLast.set(f, Math.max(familyLast.get(f) ?? 0, lastTrained.get(r) ?? 0));
    }
  }
  const familyTrained = (r: R) => {
    const f = fromProgram ? null : familyKey(r);
    return f ? familyLast.get(f) ?? 0 : lastTrained.get(r) ?? 0;
  };

  // ── Their own way ─────────────────────────────────────────────────────────
  // Lifting sessions of the last OWN_DAYS (since the phase began, for a plan)
  // that counted as no day or routine. When most of them did, the person trains
  // a split of their own: offer that, read from those sessions alone.
  const ownSince = Math.max(
    startOfToday - OWN_DAYS * 86_400_000,
    fromProgram && input.program
      ? startOfToday - ((daysSince(input.program.start_date, now) ?? 0) - phase!.start_offset_weeks * 7) * 86_400_000
      : 0,
  );
  const recentLifts = workouts.filter((w) => {
    const at = doneAt(w);
    return at >= ownSince && at < startOfToday && isLiftingSession(w);
  });
  const offRoutine = recentLifts.filter((w) => !countsAs.has(w));
  const ownSplit = offRoutine.length >= OWN_MIN_SESSIONS && offRoutine.length / recentLifts.length >= OWN_SHARE
    ? detectHistorySplit(workouts.filter((w) => !countsAs.has(w)), now)
    : null;
  const own = (instead: NonNullable<Extract<TodayPick<R>, { kind: 'history' }>['instead']>): TodayPick<R> =>
    ownSplit ? { kind: 'history', routine: null, fromProgram: false, split: ownSplit, instead } : instead;

  const pick = [...candidates].sort(
    (a, b) => trainedLately(a) - trainedLately(b)
      || familyTrained(a) - familyTrained(b)
      || (lastTrained.get(a) ?? 0) - (lastTrained.get(b) ?? 0)
      || (fromProgram
        ? dayOrder(a, b)
        // Copies of one day: the one the person uses, then the list's order.
        : (lastDone.get(b) ?? 0) - (lastDone.get(a) ?? 0) || dayOrder(a, b)),
  )[0];

  // Rest days: only for a built split with a usable week pattern.
  const pattern = fromProgram && phase?.week_pattern?.length === 7 ? phase.week_pattern : null;
  const trainingSlots = pattern ? pattern.flatMap((label, i) => (label === REST_LABEL ? [] : [i])) : [];
  if (!pattern || trainingSlots.length === 0 || !input.program) {
    return own({ kind: 'planned', routine: pick, fromProgram, scheduled: false });
  }

  // This phase's sessions so far, oldest first.
  // (currentPhase found a phase, so the start date parsed.)
  const programStartDay = dayNumber(now) - (daysSince(input.program.start_date, now) ?? 0);
  const phaseStartDay = programStartDay + phase!.start_offset_weeks * 7;
  const sessions = workouts
    .filter((w) => countsAs.has(w))
    .map((w) => doneAt(w))
    .filter((t) => t > 0 && dayNumber(new Date(t)) >= phaseStartDay)
    .sort((a, b) => a - b);
  if (sessions.length === 0) {
    return own({ kind: 'planned', routine: pick, fromProgram, scheduled: true });
  }

  // The last session sat on training slot k; the next one is k + 1 (wrapping
  // into the next week). The days between them in the pattern are rest.
  const T = trainingSlots.length;
  const k = (sessions.length - 1) % T;
  const here = trainingSlots[k];
  const there = trainingSlots[(k + 1) % T];
  const restDays = T === 1 ? 6 : (there - here - 1 + 7) % 7;
  const dueDay = dayNumber(new Date(sessions[sessions.length - 1])) + restDays + 1;

  if (dayNumber(now) < dueDay) {
    return own({ kind: 'rest', routine: null, fromProgram: true, next: pick, resumesOn: fromDayNumber(dueDay) });
  }
  return own({ kind: 'planned', routine: pick, fromProgram, scheduled: true });
}

/** What the plan or routines would have offered, for a day from the person's own way (else null). */
export function insteadOf<R extends PickRoutine>(p: TodayPick<R> | { kind: string }): InsteadOf | null {
  if (p.kind !== 'history') return null;
  const i = (p as Extract<TodayPick<R>, { kind: 'history' }>).instead;
  if (!i) return null;
  return i.kind === 'rest'
    ? { name: i.next.name?.trim() || 'Your next session', fromPlan: true, rest: true }
    : { name: i.routine.name?.trim() || 'a session', fromPlan: i.fromProgram };
}

/**
 * The session after today's, for the "up next" line once today is done.
 * It is the same pick run from tomorrow: today's workout is then in the past,
 * so its routine drops to the back of the rotation. Noon, not now + 24h, so a
 * DST change can never land it on the wrong calendar day.
 */
export function pickUpNext<R extends PickRoutine>(
  input: TodayPickInput<R>,
): { tomorrow: Date; pick: TodayPick<R> } {
  const now = input.now ?? new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12);
  return { tomorrow, pick: pickToday({ ...input, now: tomorrow }) };
}

// ── The day's saved pick ─────────────────────────────────────────────────────
// The server makes each user's pick at their local 00:00 (daily-suggestion) and
// saves it. The app shows that saved pick all day, and asks for a new one only
// when the plan behind it changed: a new program or phase, the phase's split
// built or rebuilt, a workout from before today that synced late, or the saved
// routine gone. A session finished today still shows as done.

/** A saved day's pick, as the daily_suggestions row carries it. */
export interface SavedPick {
  day: string; // YYYY-MM-DD, local
  kind: 'planned' | 'rest' | 'new';
  routine_id: string | null;
  resumes_on: string | null;
  scheduled: boolean;
  basis: string;
}

const localISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const atNoon = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};

/**
 * The plan a day's pick depends on: which program, which phase today falls
 * in, and which routines make up that phase's split.
 */
export function planKey<R extends PickRoutine>(
  program: PickProgram | null | undefined,
  routines: R[] | null | undefined,
  now: Date,
): string {
  const phase = currentPhase(program, now);
  if (!program || !phase) return 'no-program';
  const split = (routines ?? [])
    .filter((r) => r.program_phase_id === phase.id)
    .map((r) => r.id)
    .sort()
    .join(',');
  return `${program.id ?? program.start_date}|${phase.id}|${split}`;
}

/**
 * How far back, in days before the day began, a workout moves the basis. The
 * dashboard reads 90 days of workouts and the server 200, so an older session
 * would be in the server's basis and not the phone's: every open would ask
 * again and show the phone's own pick. 89 days before the day began is always
 * inside the phone's read (it reads from `now` - 90 days, and `now` is within
 * a day of the day's start).
 */
export const BASIS_DAYS = 89;

/** Newest workout finished before `now`'s local day began, and within
 *  BASIS_DAYS of it (epoch ms, 0 if none). */
export function latestWorkoutBeforeDay(workouts: PickWorkout[] | null | undefined, now: Date): number {
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const oldest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - BASIS_DAYS).getTime();
  let latest = 0;
  for (const w of workouts ?? []) {
    const t = ms(w.finished_at || w.started_at || w.created_at);
    if (t >= oldest && t < startOfDay && t > latest) latest = t;
  }
  return latest;
}

export type TodayView<R extends PickRoutine> = TodayPick<R> | { kind: 'preparing'; routine: null; fromProgram: false };

/**
 * What the TODAY card shows, given the day's saved pick (if any).
 *
 * - `dataReady`: the dashboard's server reads of routines, program and
 *   workouts have settled. Before that its data may be a stale cache, so a
 *   saved pick is trusted as is and nothing is requested.
 * - `requesting`: a request for a new pick is in flight. With no usable saved
 *   pick the card says so ("preparing") instead of guessing.
 *
 * Returns the view, this device's basis, and whether a new pick is needed.
 * Without a usable saved pick and no request in flight, the phone's own pick
 * is shown, so the card is never empty offline.
 */
export function resolveToday<R extends PickRoutine>(input: TodayPickInput<R> & {
  saved: SavedPick | null | undefined;
  dataReady: boolean;
  requesting: boolean;
}): { view: TodayView<R>; basis: string; needsRequest: boolean } {
  const now = input.now ?? new Date();
  const routines = input.routines ?? [];
  const local = pickToday({ ...input, now });
  const basis = suggestionBasis(planKey(input.program, routines, now), latestWorkoutBeforeDay(input.workouts, now));

  if (local.kind === 'complete') return { view: local, basis, needsRequest: false };
  // A day from history is the phone's own: the saved row can only say "no
  // routines" ('new'), and it is made from the same workouts.
  if (local.kind === 'history') return { view: local, basis, needsRequest: false };

  const saved = input.saved && input.saved.day === localISO(now) ? input.saved : null;
  const current = !!saved && (!input.dataReady || saved.basis === basis);
  let mapped: TodayPick<R> | null = null;
  if (saved && current) {
    const routine = saved.routine_id ? routines.find((r) => r.id === saved.routine_id) : undefined;
    const phaseId = currentPhaseId(input.program, now);
    if (saved.kind === 'new' && routines.length === 0) {
      mapped = { kind: 'new', routine: null, fromProgram: false };
    } else if (saved.kind === 'planned' && routine) {
      mapped = { kind: 'planned', routine, fromProgram: !!phaseId && routine.program_phase_id === phaseId, scheduled: saved.scheduled };
    } else if (saved.kind === 'rest' && routine && saved.resumes_on) {
      mapped = { kind: 'rest', routine: null, fromProgram: true, next: routine, resumesOn: atNoon(saved.resumes_on) };
    }
  }
  if (mapped) return { view: mapped, basis, needsRequest: false };

  const needsRequest = input.dataReady;
  if (input.requesting) return { view: { kind: 'preparing', routine: null, fromProgram: false }, basis, needsRequest };
  return { view: local, basis, needsRequest };
}

/**
 * What a saved day's pick was made from: the plan (planKey) plus the newest
 * workout finished before that day began, as epoch seconds. The app compares
 * its own basis with the saved row's; a mismatch (a workout that synced late,
 * a split built, a new program) asks the server to pick again.
 */
export function suggestionBasis(plan: string, latestWorkoutMs: number): string {
  return `${plan}#${latestWorkoutMs > 0 ? Math.floor(latestWorkoutMs / 1000) : 0}`;
}
