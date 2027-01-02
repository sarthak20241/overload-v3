/**
 * Drona adding a workout the app never saw: one done in another app (Bevel,
 * Strong), on paper, or told from memory, from the user's words or a
 * screenshot.
 *
 * The return path for the `log_outside_workout` tool. The model never writes:
 * this module checks and clamps its input, the card shows every set, and the
 * user's tap queues the workout exactly as a finished session or a logged
 * cardio session is queued (lib/syncQueue, flushed by the SyncProvider). So
 * history, stats, XP and the TODAY rotation all see it the same way.
 *
 * Linked to the routine it was (routine_name), the session counts as that day
 * of the rotation, which is what moves the TODAY card on. That is the case
 * that asked for this (2026-12-08): Push done in Bevel, Push still offered.
 *
 * No React and no storage on purpose, so `deno test lib/coachWorkoutLog.test.ts`
 * reaches it. The entry shape mirrors lib/syncQueue's PendingWorkout; the
 * caller's assignment to that type keeps them in step (like lib/cardioLog).
 */
import { weightsHeld } from '../supabase/functions/_shared/handWeights.ts';
import { distanceNum, weightText, type Units } from './unitPrefs.ts';
import { tr } from './i18n.ts';

/** How far back a session can be added. */
export const OUTSIDE_DAYS_BACK = 30;
const MAX_EXERCISES = 20;
const MAX_SETS = 20;
/** Highest weight and reps one set can hold. XP comes from volume, so a typed
 *  or misread number must not mint a huge amount. */
export const OUTSIDE_MAX_WEIGHT_KG = 500;
export const OUTSIDE_MAX_REPS = 200;
/** Above this working volume a session is refused as a likely misread. */
export const OUTSIDE_MAX_VOLUME_KG = 60_000;
const SET_TYPES = ['normal', 'warmup', 'dropset', 'failure'] as const;
type OutsideSetType = (typeof SET_TYPES)[number];
const METRIC_TYPES = [
  'weight_reps', 'bodyweight_reps', 'weighted_bodyweight', 'assisted_bodyweight',
  'duration', 'duration_weight', 'distance_duration', 'weight_distance', 'resistance_duration',
] as const;
type OutsideMetricType = (typeof METRIC_TYPES)[number];

export interface OutsideSet {
  weightKg: number;
  reps: number;
  durationSeconds: number | null;
  distanceM: number | null;
  setType: OutsideSetType;
  rpe: number | null;
}

export interface OutsideExercise {
  name: string;
  muscleGroup: string;
  category: string;
  metricType: OutsideMetricType;
  sets: OutsideSet[];
}

export interface CoachWorkoutLog {
  summary: string;
  name: string;
  day: string; // YYYY-MM-DD, local
  startTime: string | null; // HH:MM
  durationMinutes: number;
  /** False when Drona gave no length and it was estimated from the sets. */
  durationGiven: boolean;
  routineName: string | null;
  sourceApp: string | null;
  exercises: OutsideExercise[];
  /** What Drona could not read or had to assume, shown on the card. */
  unclear: string[];
  /** Why the card cannot save, for the user. Null = it can. */
  problem: string | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);
const r1 = (n: number) => Math.round(n * 10) / 10;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

function isDay(v: string): boolean {
  const m = ISO_DAY.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCDate() === +m[3] && d.getUTCMonth() === +m[2] - 1;
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** One set, clamped to what a set can hold. Null = no work in it. */
function cleanSet(raw: unknown): OutsideSet | null {
  const s = (raw ?? {}) as Record<string, unknown>;
  const weight = num(s.weight_kg);
  const reps = num(s.reps);
  const dur = num(s.duration_seconds);
  const dist = num(s.distance_m);
  const rpe = num(s.rpe);
  const set: OutsideSet = {
    weightKg: weight != null && weight > 0 ? r1(clamp(weight, 0, OUTSIDE_MAX_WEIGHT_KG)) : 0,
    reps: reps != null && reps > 0 ? Math.round(clamp(reps, 0, OUTSIDE_MAX_REPS)) : 0,
    durationSeconds: dur != null && dur > 0 ? Math.round(clamp(dur, 0, 21600)) : null,
    distanceM: dist != null && dist > 0 ? Math.round(clamp(dist, 0, 200000)) : null,
    setType: SET_TYPES.includes(s.set_type as OutsideSetType) ? (s.set_type as OutsideSetType) : 'normal',
    rpe: rpe != null && rpe >= 1 && rpe <= 10 ? r1(rpe) : null,
  };
  return set.reps > 0 || (set.durationSeconds ?? 0) > 0 || (set.distanceM ?? 0) > 0 ? set : null;
}

/** The metric type Drona copied from the catalog, else one read off the sets. */
function metricFor(raw: unknown, sets: OutsideSet[]): OutsideMetricType {
  if (METRIC_TYPES.includes(raw as OutsideMetricType)) return raw as OutsideMetricType;
  if (sets.some((s) => s.reps > 0)) return sets.some((s) => s.weightKg > 0) ? 'weight_reps' : 'bodyweight_reps';
  return sets.some((s) => (s.distanceM ?? 0) > 0) ? 'distance_duration' : 'duration';
}

/** About 2.5 minutes a set, the length of a set and its rest. 10 to 180. */
export function estimateMinutes(exercises: OutsideExercise[]): number {
  const sets = exercises.reduce((n, e) => n + e.sets.length, 0);
  const timed = exercises.reduce((n, e) => n + e.sets.reduce((t, s) => t + (s.durationSeconds ?? 0), 0), 0);
  return clamp(Math.round(sets * 2.5 + timed / 60), 10, 180);
}

/**
 * Normalize a `log_outside_workout` tool input. Null when it holds no set with
 * any work in it: nothing to show, nothing to save. A session that cannot be
 * saved (a day in the future, or too long ago) still shows, with `problem`.
 */
export function parseCoachWorkoutLog(
  input: Record<string, unknown> | null | undefined,
  today: string,
): CoachWorkoutLog | null {
  if (!input || typeof input !== 'object') return null;
  const rawExercises = Array.isArray(input.exercises) ? input.exercises : [];
  const exercises: OutsideExercise[] = [];
  for (const rawEx of rawExercises.slice(0, MAX_EXERCISES)) {
    const e = (rawEx ?? {}) as Record<string, unknown>;
    const name = text(e.name, 80);
    if (!name) continue;
    const sets = (Array.isArray(e.sets) ? e.sets : []).slice(0, MAX_SETS).map(cleanSet).filter((s): s is OutsideSet => !!s);
    if (sets.length === 0) continue;
    exercises.push({
      name,
      muscleGroup: text(e.muscle_group, 40) || 'Other',
      category: text(e.category, 40) || 'Other',
      metricType: metricFor(e.metric_type, sets),
      sets,
    });
  }
  if (exercises.length === 0) return null;

  const rawDay = text(input.date, 10);
  const day = isDay(rawDay) ? rawDay : today;
  let problem: string | null = null;
  if (day > today) problem = tr('That day has not happened yet. Log a session once it is done.');
  else if (day < addDays(today, -OUTSIDE_DAYS_BACK)) problem = tr('Drona can add sessions from the last {OUTSIDE_DAYS_BACK} days.', { OUTSIDE_DAYS_BACK });
  else if (workingVolume(exercises) > OUTSIDE_MAX_VOLUME_KG) {
    problem = tr('Those weights and reps add up to more than one session holds. Check the numbers and ask Drona again.');
  }

  const minutesGiven = num(input.duration_minutes);
  const durationGiven = minutesGiven != null && minutesGiven >= 1;
  const startTime = typeof input.start_time === 'string' && TIME.test(input.start_time.trim()) ? input.start_time.trim() : null;
  const unclear = (Array.isArray(input.unclear) ? input.unclear : [])
    .map((u) => text(u, 120))
    .filter((u) => u.length > 0)
    .slice(0, 5);

  return {
    summary: text(input.summary, 300),
    name: text(input.name, 80) || 'Workout',
    day,
    startTime,
    durationMinutes: durationGiven ? Math.round(clamp(minutesGiven!, 1, 360)) : estimateMinutes(exercises),
    durationGiven,
    routineName: text(input.routine_name, 80) || null,
    sourceApp: text(input.source_app, 40) || null,
    exercises,
    unclear,
    problem,
  };
}

/** Working volume, the app's way: weight x reps over sets that are not warm-ups, a pair of dumbbells twice. */
export function volumeOf(log: CoachWorkoutLog): number {
  return workingVolume(log.exercises);
}

function workingVolume(exercises: ReadonlyArray<OutsideExercise>): number {
  let v = 0;
  for (const e of exercises) {
    for (const s of e.sets) if (s.setType !== 'warmup') v += s.weightKg * s.reps * weightsHeld(e);
  }
  return Math.round(v * 10) / 10;
}

const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * When the session started, on the phone's clock. With a start time, that time
 * on its day. Today without one, it just ended. An earlier day without one, it
 * ended at 6 pm (as lib/cardioLog does). Never in the future, never before its
 * own day began.
 */
export function startedAtFor(log: CoachWorkoutLog, now: Date): Date {
  const [y, m, d] = log.day.split('-').map(Number);
  const dayStart = new Date(y, m - 1, d, 0, 0, 0, 0);
  const ms = log.durationMinutes * 60_000;
  let start: Date;
  if (log.startTime) {
    const [h, min] = log.startTime.split(':').map(Number);
    start = new Date(y, m - 1, d, h, min, 0, 0);
  } else {
    const end = log.day === ymd(now) ? now : new Date(y, m - 1, d, 18, 0, 0, 0);
    start = new Date(end.getTime() - ms);
  }
  if (start.getTime() + ms > now.getTime()) start = new Date(now.getTime() - ms);
  return start < dayStart ? dayStart : start;
}

/** The note saved on the workout, so History says where it came from. */
export function outsideNote(log: CoachWorkoutLog): string {
  return log.sourceApp ? tr('Added with Drona from {sourceApp}.', { sourceApp: log.sourceApp }) : tr('Added with Drona.');
}

export interface OutsideEntryInput {
  clientId: string;
  ownerId: string;
  now: Date;
  /** The saved routine this session was, so the rotation counts it. */
  routineId: string | null;
  /** The device's catalog spelling for a name (lib/exerciseResolve
   *  findCatalogExerciseByName). The flusher finds or makes the row by name. */
  catalogDef?: (name: string) => { name: string; muscle_group: string; category: string; metric_type?: string } | null;
}

/** One finished workout, in lib/syncQueue's PendingWorkout shape. */
export function buildOutsideWorkoutEntry(log: CoachWorkoutLog, input: OutsideEntryInput) {
  let order = 0;
  // Drona can leave the category out. The catalog row says if it is a dumbbell.
  const counted = log.exercises.map((e) => {
    const known = input.catalogDef?.(e.name) ?? null;
    return known ? { ...e, name: known.name, category: known.category } : e;
  });
  return {
    schema: 1 as const,
    clientId: input.clientId,
    ownerId: input.ownerId,
    name: log.name,
    notes: outsideNote(log),
    startedAtIso: startedAtFor(log, input.now).toISOString(),
    durationSeconds: log.durationMinutes * 60,
    totalVolumeKg: workingVolume(counted),
    linkedRoutineId: input.routineId,
    exercises: log.exercises.map((e, i) => {
      const known = input.catalogDef?.(e.name) ?? null;
      return {
        def: known
          ? { name: known.name, muscle_group: known.muscle_group, category: known.category, metric_type: (known.metric_type ?? e.metricType) as OutsideMetricType }
          : { name: e.name, muscle_group: e.muscleGroup, category: e.category, metric_type: e.metricType },
        resolvedExerciseId: null,
        supersetGroup: null,
        note: null,
        sets: e.sets.map((s) => ({
          weight_kg: s.weightKg,
          reps: s.reps,
          order: order++,
          duration_seconds: s.durationSeconds,
          distance_m: s.distanceM,
          resistance: null,
          set_type: s.setType,
          rpe: s.rpe,
          is_unilateral: false,
          reps_right: null,
          rpe_right: null,
          weight_kg_right: null,
          weights_held: weightsHeld(counted[i]),
        })),
      };
    }),
    phase: 'queued' as const,
    serverWorkoutId: null,
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: input.now.getTime(),
  };
}

/**
 * What makes two logs the same session: its day, start time, name and every set. The app
 * turns it into the workout's client id (lib/hevyImport stableClientId), so a
 * second tap on the same session, from a new chat or after a restart, is
 * caught as already saved instead of saving it (and its XP) twice.
 */
export function outsideSessionKey(log: CoachWorkoutLog): string {
  const sets = log.exercises
    .map((e) => `${e.name.toLowerCase()}:${e.sets.map((s) => `${s.weightKg}x${s.reps}/${s.durationSeconds ?? 0}/${s.distanceM ?? 0}`).join(',')}`)
    .join('|');
  // The start time, when known, keeps two real sessions apart on one day.
  return `drona-outside:${log.day}:${log.startTime ?? ''}:${log.name.toLowerCase()}:${sets}`;
}

/** One set as the card writes it: "80 kg x 8", "12 reps", "1.2 km in 6:00". */
export function setLabel(s: OutsideSet, units: Pick<Units, 'lift' | 'distance'>): string {
  const parts: string[] = [];
  if (s.reps > 0) parts.push(s.weightKg > 0 ? `${weightText(s.weightKg, units.lift, ' ')} x ${s.reps}` : tr('{reps} reps', { reps: s.reps }));
  if ((s.distanceM ?? 0) > 0) parts.push(s.distanceM! >= 1000 ? `${distanceNum(s.distanceM, units.distance)} ${units.distance}` : `${s.distanceM} m`);
  if ((s.durationSeconds ?? 0) > 0) {
    const t = s.durationSeconds!;
    parts.push(`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`);
  }
  if (s.setType === 'warmup') parts.push('warm-up');
  return parts.join(', ');
}
