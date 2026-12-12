/**
 * Build one user's saved TODAY pick for their local day. Run by the
 * daily-suggestion function at the user's local 00:00 (cron) and when the app
 * finds no pick, or a stale one, on open.
 *
 * "As of midnight": only workouts finished before the day began count, so a
 * pick made at 07:00 after a 06:00 session is the same pick 00:00 would have
 * made (the app shows that session as done; the saved pick is untouched).
 *
 * Pure: the rules come from todayPick/weekPattern, shared with the app.
 */
import { BASIS_DAYS, pickToday, planKey, suggestionBasis, type PickProgram, type PickRoutine, type PickSet, type TodayPick } from './todayPick.ts';
import { weekPatternFor } from './weekPattern.ts';
import { wallClock } from './wallClock.ts';
import { addDaysISO, plannedFor, type PlannedDay } from './plannedDays.ts';

export interface SuggestionRoutine {
  id: string;
  name: string | null;
  created_at: string | null;
  program_phase_id: string | null;
  /** Its exercises' muscle groups: what the day trains. */
  routine_exercises?: PickRoutine['routine_exercises'];
}
export interface SuggestionWorkout {
  name: string | null;
  routine_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string | null;
  /** Its sets' muscle groups: what the session trained. */
  workout_sets?: PickSet[] | null;
}
export interface SuggestionProgram {
  id: string;
  start_date: string;
  phases: { id: string; duration_weeks: number; start_offset_weeks: number; training_block: unknown }[];
}

export interface SuggestionRow {
  day: string; // YYYY-MM-DD in the user's zone
  kind: 'planned' | 'rest' | 'new';
  routine_id: string | null;
  resumes_on: string | null;
  scheduled: boolean;
  basis: string;
}

export function buildSuggestion(input: {
  routines: SuggestionRoutine[];
  workouts: SuggestionWorkout[];
  program: SuggestionProgram | null;
  timeZone: string;
  now: Date;
  /** Days planned by hand (plannedDays.ts). The row for this day, if any,
   *  replaces the rotation's pick for this day only. */
  planned?: PlannedDay[] | null;
}): SuggestionRow | null {
  const { timeZone } = input;
  const nowWall = wallClock(input.now, timeZone);
  if (!nowWall) return null;
  const day = nowWall.slice(0, 10);
  const midnightWall = `${day}T00:00:00`;
  const wall = (iso: string | null) => (iso ? wallClock(iso, timeZone) : null);

  // Only sessions finished before the user's day began.
  const before = input.workouts
    .map((w) => ({ raw: w, doneWall: wall(w.finished_at || w.started_at || w.created_at) }))
    .filter((w) => w.doneWall !== null && w.doneWall < midnightWall);
  // The basis counts only what the phone's 90-day read also has (BASIS_DAYS).
  const oldest = new Date(Date.parse(`${day}T12:00:00Z`) - BASIS_DAYS * 86_400_000).toISOString().slice(0, 10);
  const oldestWall = `${oldest}T00:00:00`;
  const latestMs = before.filter((w) => w.doneWall! >= oldestWall).reduce((max, w) => {
    const t = Date.parse(w.raw.finished_at || w.raw.started_at || w.raw.created_at || '');
    return Number.isFinite(t) && t > max ? t : max;
  }, 0);

  const routines = input.routines.map((r) => ({ ...r, created_at: wall(r.created_at) }));
  const workouts = before.map(({ raw }) => ({
    name: raw.name,
    routine_id: raw.routine_id,
    started_at: wall(raw.started_at),
    finished_at: wall(raw.finished_at),
    created_at: wall(raw.created_at),
    workout_sets: raw.workout_sets,
  }));
  const program = toPickProgram(input.program);

  // Runtime-local reading of the user's wall clock (see wallClock).
  const now = new Date(nowWall);
  // Someone who trains around their plan or routines gets their own split on
  // the phone (todayPick 'history' with `instead`). The row keeps what the plan
  // or routines offer: it names a routine or none.
  const picked = pickToday({ routines, workouts, program, now });
  const pick = picked.kind === 'history' && picked.instead ? picked.instead : picked;
  // A planned day never moves the basis: the app's basis cannot see it, and a
  // basis it cannot match would make every open ask again. The plan request
  // remakes the day's row itself (daily-suggestion, mode "plan").
  const basis = suggestionBasis(planKey(program, routines, now), latestMs);

  let row: SuggestionRow;
  if (pick.kind === 'planned') {
    row = { day, kind: 'planned', routine_id: pick.routine.id, resumes_on: null, scheduled: pick.scheduled, basis };
  } else if (pick.kind === 'rest') {
    row = { day, kind: 'rest', routine_id: pick.next.id, resumes_on: localISO(pick.resumesOn), scheduled: true, basis };
  } else {
    // 'complete' cannot happen (today's sessions were filtered out); 'new' = no
    // routines. 'history' (no routines, a split read from the sessions) saves as
    // 'new' too: the row names a routine or none, and the app makes the day
    // from the same workouts (todayPick resolveToday).
    return { day, kind: 'new', routine_id: null, resumes_on: null, scheduled: false, basis };
  }

  const ids = new Set(routines.map((r) => r.id));
  const planned = plannedFor(input.planned, day, ids);
  if (!planned) return row;
  if (planned.kind === 'session') {
    // A one-off workout has no routine to name: the row keeps the rotation's
    // pick, and the app shows the day's own workout over it (planned_days).
    if (!planned.routine_id) return row;
    return { day, kind: 'planned', routine_id: planned.routine_id, resumes_on: null, scheduled: true, basis };
  }

  // A planned rest day. It names the session that comes after it and when:
  // the first day after this one that is not planned as rest too. That day's
  // planned session wins; otherwise the rotation's pick for it, which may
  // itself be a rest day of the phase's week pattern.
  let next = addDaysISO(day, 1);
  for (let i = 0; i < 28 && input.planned?.some((p) => p.day === next && p.kind === 'rest'); i++) next = addDaysISO(next, 1);
  const then = plannedFor(input.planned, next, ids);
  if (then?.kind === 'session' && then.routine_id) {
    return { day, kind: 'rest', routine_id: then.routine_id, resumes_on: next, scheduled: true, basis };
  }
  const laterPicked = pickToday({ routines, workouts, program, now: new Date(`${next}T12:00:00`) });
  const later = laterPicked.kind === 'history' && laterPicked.instead ? laterPicked.instead : laterPicked;
  if (later.kind === 'rest') {
    return { day, kind: 'rest', routine_id: later.next.id, resumes_on: localISO(later.resumesOn), scheduled: true, basis };
  }
  if (later.kind === 'planned') {
    return { day, kind: 'rest', routine_id: later.routine.id, resumes_on: next, scheduled: true, basis };
  }
  return { ...row, kind: 'rest', routine_id: row.routine_id, resumes_on: next, scheduled: true };
}

/** The saved program as the pick reads it: each phase's week pattern normalized. */
function toPickProgram(p: SuggestionProgram | null): PickProgram | null {
  return p
    ? {
        id: p.id,
        start_date: p.start_date,
        phases: p.phases.map((ph) => ({
          id: ph.id,
          duration_weeks: ph.duration_weeks,
          start_offset_weeks: ph.start_offset_weeks,
          week_pattern: weekPatternFor(ph.training_block as Parameters<typeof weekPatternFor>[0]) ?? null,
        })),
      }
    : null;
}

/**
 * The TODAY pick itself for the user's current day, as of its midnight, with
 * the same reading of their wall clock as buildSuggestion. Drona's context uses
 * it (ai-coach 4e) to see what the phone shows when that is not a saved row:
 * a day from the person's own split. Workouts need their sets' exercise names
 * for that (historySplit.ts). Null for an unknown time zone.
 */
export function pickForUserDay(input: {
  routines: SuggestionRoutine[];
  workouts: SuggestionWorkout[];
  program: SuggestionProgram | null;
  timeZone: string;
  now: Date;
}): TodayPick<SuggestionRoutine> | null {
  const nowWall = wallClock(input.now, input.timeZone);
  if (!nowWall) return null;
  const midnightWall = `${nowWall.slice(0, 10)}T00:00:00`;
  const wall = (iso: string | null) => (iso ? wallClock(iso, input.timeZone) : null);
  const workouts = input.workouts
    .map((w) => ({ ...w, started_at: wall(w.started_at), finished_at: wall(w.finished_at), created_at: wall(w.created_at) }))
    .filter((w) => {
      const done = w.finished_at || w.started_at || w.created_at;
      return done !== null && done < midnightWall;
    });
  const routines = input.routines.map((r) => ({ ...r, created_at: wall(r.created_at) }));
  // Runtime-local reading of the user's wall clock (see wallClock).
  return pickToday({ routines, workouts, program: toPickProgram(input.program), now: new Date(nowWall) });
}

/** A runtime-local Date as YYYY-MM-DD (todayPick hands its days out that way). */
const localISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
