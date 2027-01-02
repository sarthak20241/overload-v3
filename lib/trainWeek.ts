/**
 * The "This week" strip on the Train screen (app/goal-plan-pillar.tsx), told
 * by the same rules as the dashboard's TODAY card.
 *
 * The strip used to print the phase's week pattern with Day 1 on Monday. The
 * pattern has no weekdays: it follows the person (todayPick.ts), so the two
 * screens named different workouts for the same day. Now:
 *   - a past day shows the session that was done, or nothing;
 *   - today is what the TODAY card shows (resolveToday and Drona's own workout
 *     for the day);
 *   - a coming day is the same pick, run forward as if each session before it
 *     gets done on its day, with the days planned by hand put in.
 *
 * Pure: covered by lib/trainWeek.test.ts.
 */
import { isHubImport, pickToday, resolveToday, type PickProgram, type PickRoutine, type PickWorkout, type SavedPick } from '@/lib/todayPick';
import { splitTodayTitle } from '@/lib/todayTitle';
import { shortDayLabel } from '@/lib/weekPattern';
import { plannedFor, type DayWorkout, type PlannedDay } from '../supabase/functions/_shared/plannedDays';
import { tr } from './i18n.ts';

export interface TrainWeekDay {
  /** done: a finished session. today: not done yet. none: nothing to say about the day. */
  kind: 'done' | 'today' | 'upcoming' | 'rest' | 'none';
  /** The session's full name, "Rest", or '' for none. */
  name: string;
}

export interface TrainWeekInput {
  routines: PickRoutine[];
  workouts: PickWorkout[];
  program: PickProgram | null;
  /** Today's saved pick (daily_suggestions). */
  saved: SavedPick | null;
  /** planned_days rows from today on. */
  planned: PlannedDay[];
  now?: Date;
}

const REST_DAY = tr('Rest');
const SESSION = tr('Session');

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nameOf = (n: string | null | undefined) => n?.trim() || SESSION;
const doneAt = (w: PickWorkout) => {
  const t = Date.parse(w.finished_at || w.started_at || w.created_at || '');
  return Number.isFinite(t) ? t : 0;
};

/** A session not done yet, as if it gets done on its day, so the days after it can be picked. */
function asDone(at: Date, name: string, routineId: string | null, exercises: PickRoutine['routine_exercises']): PickWorkout {
  const when = at.toISOString();
  return {
    name, routine_id: routineId, started_at: when, finished_at: when,
    sets: (exercises ?? []).map((e) => ({ completed: true, set_type: 'normal', exercises: e.exercises })),
  };
}
const fromRoutine = (at: Date, r: PickRoutine) => asDone(at, nameOf(r.name), r.id, r.routine_exercises);
const fromDayWorkout = (at: Date, w: DayWorkout, routineId: string | null) =>
  asDone(at, w.name, routineId, w.exercises.map((e) => ({ exercises: e })));

/** This local week, Monday first. */
export function trainWeek(input: TrainWeekInput): TrainWeekDay[] {
  const { routines, program, saved, planned } = input;
  const now = input.now ?? new Date();
  const todayIdx = (now.getDay() + 6) % 7;
  /** Noon, so a clock change never moves the day. */
  const dayAt = (i: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i - todayIdx, 12);
  const ids = new Set(routines.map((r) => r.id));
  const workouts = [...input.workouts];
  const out: TrainWeekDay[] = [];

  for (let i = 0; i < todayIdx; i++) {
    const day = iso(dayAt(i));
    // The latest session of the day, as the TODAY card picks today's.
    const done = workouts
      .filter((w) => !isHubImport(w) && doneAt(w) > 0 && iso(new Date(doneAt(w))) === day)
      .sort((a, b) => doneAt(b) - doneAt(a))[0];
    out.push(done ? { kind: 'done', name: nameOf(done.name) } : { kind: 'none', name: '' });
  }

  // Today, in the TODAY card's own order: done, Drona's workout for the day, the pick.
  const { view } = resolveToday({ routines, workouts, program, saved, now, dataReady: true, requesting: false });
  const noon = dayAt(todayIdx);
  const own = planned.find((p) => p.day === iso(noon) && p.workout);
  if (view.kind === 'complete') {
    out.push({ kind: 'done', name: nameOf(view.completedWorkout.name) });
  } else if (own?.workout) {
    out.push({ kind: 'today', name: own.workout.name });
    workouts.push(fromDayWorkout(noon, own.workout, own.routine_id));
  } else if (view.kind === 'planned') {
    out.push({ kind: 'today', name: nameOf(view.routine.name) });
    workouts.push(fromRoutine(noon, view.routine));
  } else if (view.kind === 'history') {
    const day = view.split.days[0].workout;
    out.push({ kind: 'today', name: day.name });
    workouts.push(fromDayWorkout(noon, day, null));
  } else {
    out.push(view.kind === 'rest' ? { kind: 'today', name: REST_DAY } : { kind: 'none', name: '' });
  }

  for (let i = todayIdx + 1; i < 7; i++) {
    const at = dayAt(i);
    const set = plannedFor(planned, iso(at), ids);
    if (set?.kind === 'rest') { out.push({ kind: 'rest', name: REST_DAY }); continue; }
    if (set?.workout) {
      out.push({ kind: 'upcoming', name: set.workout.name });
      workouts.push(fromDayWorkout(at, set.workout, set.routine_id));
      continue;
    }
    const byHand = set ? routines.find((r) => r.id === set.routine_id) : undefined;
    const pick = byHand ? null : pickToday({ routines, workouts, program, now: at });
    // With no week pattern behind it a pick says what is next, not on which day.
    const routine = byHand ?? (pick?.kind === 'planned' && pick.scheduled ? pick.routine : null);
    if (routine) {
      out.push({ kind: 'upcoming', name: nameOf(routine.name) });
      workouts.push(fromRoutine(at, routine));
    } else {
      out.push(pick?.kind === 'rest' ? { kind: 'rest', name: REST_DAY } : { kind: 'none', name: '' });
    }
  }
  return out;
}

/** A session's name for one of seven columns: the dashboard's headline part, cut short. */
export const stripName = (name: string) => (name ? shortDayLabel(splitTodayTitle(name).main).replace(/[,;:.]+$/, '') : '');
