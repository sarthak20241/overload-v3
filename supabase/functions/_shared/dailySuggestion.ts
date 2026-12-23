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
import { BASIS_DAYS, pickToday, planKey, suggestionBasis, type PickProgram, type PickRoutine, type PickSet } from './todayPick.ts';
import { weekPatternFor } from './weekPattern.ts';
import { patternLine } from './ownPattern.ts';
import { recommendationSnapshot, type RecommendationSnapshot } from './todayRecommendationHistory.ts';
import { wallClock } from './wallClock.ts';
import { addDaysISO, plannedFor, restDaysOf, type PlannedDay } from './plannedDays.ts';
import { stillOpen } from './stillOpen.ts';

export interface SuggestionRoutine {
  id: string;
  name: string | null;
  created_at: string | null;
  program_phase_id: string | null;
  /** Its exercises' names and muscles: what the day trains. */
  routine_exercises?: PickRoutine['routine_exercises'];
}
export interface SuggestionWorkout {
  name: string | null;
  routine_id: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string | null;
  /** Its sets, with exercise names and muscles: what the session trained. */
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
}): (SuggestionRow & { snapshot: RecommendationSnapshot }) | null {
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
  const program: PickProgram | null = input.program
    ? {
        id: input.program.id,
        start_date: input.program.start_date,
        phases: input.program.phases.map((ph) => ({
          id: ph.id,
          duration_weeks: ph.duration_weeks,
          start_offset_weeks: ph.start_offset_weeks,
          week_pattern: weekPatternFor(ph.training_block as Parameters<typeof weekPatternFor>[0]) ?? null,
        })),
      }
    : null;

  // Runtime-local reading of the user's wall clock (see wallClock).
  const now = new Date(nowWall);
  const restDays = restDaysOf(input.planned);
  const pick = pickToday({ routines, workouts, program, now, restDays });
  // A planned day never moves the basis: the app's basis cannot see it, and a
  // basis it cannot match would make every open ask again. The plan request
  // remakes the day's row itself (daily-suggestion, mode "plan").
  const basis = suggestionBasis(planKey(program, routines, now), latestMs);

  const ids = new Set(routines.map((r) => r.id));
  const planned = plannedFor(input.planned, day, ids);
  const withSnapshot = (row: SuggestionRow, source: RecommendationSnapshot['source'], reason: string | null = null) => {
    const routine = routines.find((r) => r.id === row.routine_id);
    return { ...row, snapshot: recommendationSnapshot({
      kind: row.kind, source, name: row.kind === 'rest' ? null : routine?.name,
      reason, slots: routine?.routine_exercises,
      stillOpen: !planned && pick.kind === 'planned' && !!stillOpen(pick.dueDay, restDays, now)?.first,
    }) };
  };
  let row: SuggestionRow;
  if (pick.kind === 'planned') {
    row = { day, kind: 'planned', routine_id: pick.routine.id, resumes_on: null, scheduled: pick.scheduled, basis };
  } else if (pick.kind === 'rest') {
    row = { day, kind: 'rest', routine_id: pick.next.id, resumes_on: localISO(pick.resumesOn), scheduled: true, basis };
  } else {
    // 'complete' cannot happen (today's sessions were filtered out); 'new' = no
    // routines. 'history' (a day built from their sessions, no saved routine is
    // it) saves as 'new' too: the row names a routine or none, and the app makes
    // the day from the same workouts (todayPick resolveToday).
    row = { day, kind: 'new', routine_id: null, resumes_on: null, scheduled: false, basis };
  }

  if (!planned) {
    if (pick.kind === 'history') {
      const workout = pick.split.days[0].workout;
      return { ...row, snapshot: recommendationSnapshot({
        kind: 'planned', source: 'history', name: workout.name, reason: patternLine(pick.why), slots: workout.exercises,
      }) };
    }
    return withSnapshot(row, pick.kind === 'planned' ? (pick.fromProgram ? 'plan' : 'routine') :
      pick.kind === 'rest' ? 'rest' : 'none', pick.kind === 'planned' && pick.why ? patternLine(pick.why) :
      pick.kind === 'rest' ? 'Recovery is part of the plan.' : null);
  }
  if (planned.kind === 'session') {
    // Preserve the wire format for old apps, even for a one-off with no routine.
    const saved: SuggestionRow = planned.routine_id
      ? { day, kind: 'planned', routine_id: planned.routine_id, resumes_on: null, scheduled: true, basis }
      : row;
    if (!planned.workout) return withSnapshot(saved, 'plan');
    return { ...saved, snapshot: recommendationSnapshot({
      kind: 'planned', source: 'drona', name: planned.workout.name, reason: planned.workout.why,
      slots: planned.workout.exercises,
    }) };
  }

  // A planned rest day. It names the session that comes after it and when:
  // the first day after this one that is not planned as rest too. That day's
  // planned session wins; otherwise the rotation's pick for it, which may
  // itself be a rest day of the phase's week pattern.
  let next = addDaysISO(day, 1);
  for (let i = 0; i < 28 && input.planned?.some((p) => p.day === next && p.kind === 'rest'); i++) next = addDaysISO(next, 1);
  const then = plannedFor(input.planned, next, ids);
  if (then?.kind === 'session' && then.routine_id) {
    return withSnapshot({ day, kind: 'rest', routine_id: then.routine_id, resumes_on: next, scheduled: true, basis }, 'rest', 'Rest day on the schedule.');
  }
  const later = pickToday({ routines, workouts, program, now: new Date(`${next}T12:00:00`), restDays });
  if (later.kind === 'rest') {
    return withSnapshot({ day, kind: 'rest', routine_id: later.next.id, resumes_on: localISO(later.resumesOn), scheduled: true, basis }, 'rest', 'Rest day on the schedule.');
  }
  if (later.kind === 'planned') {
    return withSnapshot({ day, kind: 'rest', routine_id: later.routine.id, resumes_on: next, scheduled: true, basis }, 'rest', 'Rest day on the schedule.');
  }
  // The day after is one built from their sessions, or there is nothing to pick.
  return withSnapshot({ ...row, kind: 'rest', routine_id: null, resumes_on: next, scheduled: true }, 'rest', 'Rest day on the schedule.');
}

/** A runtime-local Date as YYYY-MM-DD (todayPick hands its days out that way). */
const localISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
