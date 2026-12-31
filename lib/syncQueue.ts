/**
 * Offline write queue for finished workouts.
 *
 * Signed-in users used to save a workout with three sequential Supabase writes
 * at the moment they tapped Finish — which hangs or loses the session on bad
 * gym wifi. Instead, the finish now enqueues the workout here (local,
 * AsyncStorage, same pattern as lib/guestStore.ts) and the SyncProvider flushes
 * it to Supabase in the background, immediately when online or when
 * connectivity returns.
 *
 * Guests never use this queue — they already persist completed workouts
 * directly to the guest store and have no server to sync to.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getXpForWorkout } from '@/lib/xp';
import { resolveExerciseRow } from '@/lib/exerciseResolve';
import { countedOnce, insertSetRows } from '@/lib/setRows';
import { missingColumn } from '@/lib/missingColumn';
import type { WarmupKind } from '@/lib/warmup';

const KEY = (userId: string) => `pending_workouts_v1::${userId}`;
const SCHEMA = 1 as const;

export interface PendingSet {
  weight_kg: number;
  reps: number;
  order: number;
  // Phase A — only set for the relevant metric_type axes; omitted otherwise.
  duration_seconds?: number | null;
  distance_m?: number | null;
  resistance?: number | null;
  // Phase B — per-set type + intensity (rpe = raw 1-10).
  set_type?: import('@/lib/types').SetType;
  rpe?: number | null;
  // Unilateral "L+R" (migration 0056/0059). reps/rpe = LEFT, *_right = RIGHT;
  // weight_kg = LEFT weight, weight_kg_right = RIGHT (null => same).
  is_unilateral?: boolean;
  reps_right?: number | null;
  rpe_right?: number | null;
  weight_kg_right?: number | null;
  /** 2 = a dumbbell in each hand; weight_kg is ONE of them. Absent = 1 (lib/sets). */
  weights_held?: number | null;
}

export interface PendingExercise {
  /** Library def, kept so a temp (unresolved) exercise can resolve at flush.
   * metric_type lets an offline-resolved insert land with the right type. */
  def: { name: string; muscle_group: string; category: string; metric_type?: import('@/lib/exercises').MetricType };
  /** Real exercises.id if known at finish; null when it was still a `temp-` id. */
  resolvedExerciseId: string | null;
  /** Completed sets only. */
  sets: PendingSet[];
  /** Superset grouping ordinal (migration 0060), stamped onto each set's
   * workout_sets.superset_group at flush. NULL = solo. */
  supersetGroup?: number | null;
  /** How this exercise went in this session (migration 0080), written to
   * workout_exercise_notes at flush. Already trimmed; null/absent = no note. */
  note?: string | null;
}

// Flush progress. Each phase is a checkpoint: a retry resumes at the last one
// reached instead of redoing work that already landed. 'workout_finalized'
// (added with migration 0080) separates the non-idempotent finalize + XP step
// from the per-exercise note write that follows it.
export type PendingPhase =
  | 'queued'
  | 'workout_inserted'
  | 'sets_inserted'
  | 'workout_finalized'
  | 'done';

export interface PendingWorkout {
  schema: typeof SCHEMA;
  /** uuid — the idempotency key, also written to workouts.client_id. */
  clientId: string;
  importSource?: 'hevy';
  ownerId: string;
  name: string;
  notes: string | null;
  startedAtIso: string;
  durationSeconds: number;
  totalVolumeKg: number;
  linkedRoutineId: string | null;
  /** The warm-up that was done (workouts.warmup). Absent or null = none. */
  warmup?: WarmupKind | null;
  /** The moves done, when only some were (workouts.warmup_moves). */
  warmupMoves?: string[] | null;
  /** The whole workout's effort, 1 to 10 (workouts.effort). Absent or null = not known. */
  effort?: number | null;
  exercises: PendingExercise[];
  // --- flush progress / idempotency ---
  phase: PendingPhase;
  serverWorkoutId: string | null;
  attempts: number;
  /** epoch ms; entries are skipped until now() passes this (backoff). */
  nextAttemptAt: number;
  lastError?: string;
  createdAt: number;
}

/** RFC4122-ish v4 uuid (Math.random is fine here — we only need uniqueness). */
export function newClientId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

// --- per-user store (AsyncStorage-backed, in-memory cache) ---
const _byUser: Record<string, PendingWorkout[]> = {};
const _hydrated: Record<string, boolean> = {};

async function persist(userId: string) {
  try {
    await AsyncStorage.setItem(KEY(userId), JSON.stringify(_byUser[userId] ?? []));
  } catch {
    // Persistence failures shouldn't break the in-memory flow.
  }
}

/** Load a user's queue from disk. Idempotent; call when the user is known. */
export async function hydrateSyncQueue(userId: string): Promise<void> {
  if (!userId || _hydrated[userId]) return;
  try {
    const raw = await AsyncStorage.getItem(KEY(userId));
    const parsed = raw ? (JSON.parse(raw) as PendingWorkout[]) : [];
    // Anything written in memory before hydration finished is newest; keep it
    // and append disk entries not already present (by clientId).
    const existing = _byUser[userId] ?? [];
    const ids = new Set(existing.map((e) => e.clientId));
    _byUser[userId] = [
      ...existing,
      ...parsed.filter((p) => p?.schema === SCHEMA && !ids.has(p.clientId)),
    ];
    if (existing.length > 0) void persist(userId);
  } catch {
    _byUser[userId] = _byUser[userId] ?? [];
  } finally {
    _hydrated[userId] = true;
  }
}

export function getPendingWorkouts(userId: string): PendingWorkout[] {
  return _byUser[userId] ?? [];
}

export function getPendingCount(userId: string): number {
  return (_byUser[userId] ?? []).length;
}

export async function enqueueWorkout(userId: string, entry: PendingWorkout): Promise<void> {
  (_byUser[userId] ??= []).push(entry);
  await persist(userId);
}

function patchEntry(userId: string, clientId: string, patch: Partial<PendingWorkout>) {
  const e = _byUser[userId]?.find((x) => x.clientId === clientId);
  if (!e) return;
  Object.assign(e, patch);
  void persist(userId);
}

/**
 * Edit a not-yet-uploaded workout in place (name / notes / exercises / volume),
 * before its background flush begins. Only entries still in the 'queued' phase
 * are editable: once the flush has started (workout row inserted / sets
 * uploaded), mutating the entry would desync the server — the flush's
 * exactly-once set guard skips re-uploading the edited sets while phase 3 still
 * writes the new volume + XP, leaving old sets with a new total. Returns false
 * in that case (and when the entry is gone) so the editor defers to the
 * synced-edit path. Sets are recomputed by the caller, so XP/volume flow through
 * the normal flush untouched.
 */
export function updatePendingWorkout(
  userId: string,
  clientId: string,
  patch: { name: string; notes: string | null; exercises: PendingExercise[]; totalVolumeKg: number },
): boolean {
  const e = _byUser[userId]?.find((x) => x.clientId === clientId);
  // Gone (already synced) or mid-flush (phase past 'queued') — not safe to edit
  // in place; the caller routes those through the synced-edit queue instead.
  if (!e || e.phase !== 'queued') return false;
  e.name = patch.name;
  e.notes = patch.notes;
  e.exercises = patch.exercises;
  e.totalVolumeKg = patch.totalVolumeKg;
  void persist(userId);
  return true;
}

export function removePendingWorkout(userId: string, clientId: string): void {
  const list = _byUser[userId];
  if (!list) return;
  _byUser[userId] = list.filter((x) => x.clientId !== clientId);
  void persist(userId);
}

/** Drop a user's queue from memory + disk (e.g. on sign-out). */
export async function clearUserQueue(userId: string): Promise<void> {
  delete _byUser[userId];
  _hydrated[userId] = false;
  try {
    await AsyncStorage.removeItem(KEY(userId));
  } catch {
    // ignore
  }
}

// --- flush engine ---

// Postgres errors carry a 5-char SQLSTATE code; connectivity failures don't.
// We treat coded errors as data problems (park, move on) and everything else as
// a transport failure (back off, retry the whole queue later).
function isDataError(err: any): boolean {
  const code = err?.code;
  return typeof code === 'string' && /^[0-9A-Za-z]{5}$/.test(code);
}

function backoffMs(attempts: number): number {
  return Math.min(60000, 2 ** Math.max(0, attempts) * 2000) + Math.floor(Math.random() * 1000);
}

async function insertWorkoutOrRecover(
  supabase: SupabaseClient,
  entry: PendingWorkout,
): Promise<{ id: string; finished: boolean }> {
  // Off for the rest of this save when the database has no effort column yet (before 20261231090000).
  let effort: { effort?: number } = entry.effort != null ? { effort: entry.effort } : {};
  const insert = (extra: { warmup?: string; warmup_moves?: string[] }) => supabase
    .from('workouts')
    .insert({
      // user_id omitted — default auth.jwt()->>'sub' fills it server-side.
      client_id: entry.clientId,
      routine_id: entry.linkedRoutineId,
      name: entry.name,
      notes: entry.notes,
      started_at: entry.startedAtIso,
      ...extra,
      ...effort,
      // finished_at stays null until phase 3.
    })
    .select('id')
    .single();
  const warmup = entry.warmup ? { warmup: entry.warmup } : {};
  const full = entry.warmupMoves ? { ...warmup, warmup_moves: entry.warmupMoves } : warmup;
  let { data, error } = await insert(full);
  if (error && missingColumn(error, ['effort'])) {
    effort = {};
    ({ data, error } = await insert(full));
  }
  // A database before 20261220100000, then before 20261219150000: the workout matters, the warm-up note does not.
  if (error && missingColumn(error, ['warmup_moves'])) ({ data, error } = await insert(warmup));
  if (error && missingColumn(error, ['warmup'])) ({ data, error } = await insert({}));
  if (!error && data) return { id: data.id, finished: false };
  // 23505: this workout already landed on a prior attempt — recover its id by
  // client_id rather than inserting a duplicate.
  if (error?.code === '23505') {
    const { data: existing, error: lookupError } = await supabase
      .from('workouts')
      .select('id, finished_at')
      .eq('user_id', entry.ownerId)
      .eq('client_id', entry.clientId)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) return { id: existing.id, finished: existing.finished_at != null };
  }
  throw error ?? new Error('workout insert returned no row');
}

async function upsertXp(supabase: SupabaseClient, earned: number): Promise<void> {
  // Atomic increment via the award_xp RPC (migration 0039) — scoped to the
  // caller's profile by the JWT sub — so concurrent/retried flushes can't
  // clobber each other the way the old select-then-upsert did.
  await supabase.rpc('award_xp', { p_earned: earned });
}

/**
 * Push one pending workout to Supabase. Idempotent across retries:
 *   - phase 1 recovers the workout row by client_id on conflict,
 *   - phase 2 only inserts sets when none exist yet (guards the per-user stats
 *     trigger from double-counting),
 *   - the phase markers are persisted as each step lands, so a crash mid-flush
 *     resumes from where it stopped.
 * Throws on failure; the caller classifies network vs data error.
 */
export async function flushPendingWorkout(
  supabase: SupabaseClient,
  userId: string,
  entry: PendingWorkout,
): Promise<void> {
  let phase = entry.phase;
  let serverWorkoutId = entry.serverWorkoutId;

  if (phase === 'queued') {
    const stored = await insertWorkoutOrRecover(supabase, entry);
    // The user can pick the same file on the import screen or in chat.
    // A finished import may already contain later edits. Leave it alone.
    if (entry.importSource && stored.finished) {
      removePendingWorkout(userId, entry.clientId);
      return;
    }
    serverWorkoutId = stored.id;
    phase = 'workout_inserted';
    patchEntry(userId, entry.clientId, { serverWorkoutId, phase });
  }
  if (!serverWorkoutId) throw new Error('missing server workout id');

  // Resolve any exercise that was still on a temp id when finished (offline).
  let resolvedChanged = false;
  for (const ex of entry.exercises) {
    if (!ex.resolvedExerciseId) {
      const resolved = await resolveExerciseRow(supabase, ex.def);
      if (resolved) {
        ex.resolvedExerciseId = resolved.id;
        resolvedChanged = true;
      }
    }
  }
  if (resolvedChanged) patchEntry(userId, entry.clientId, { exercises: entry.exercises });

  // If an exercise still couldn't resolve but carries user content, do NOT
  // silently drop it and mark the workout synced. Throw a parkable
  // (data-coded) error so flushQueue keeps the entry queued with a surfaced
  // lastError and retries it — online a custom resolves on the next attempt;
  // only a genuine, persistent server error leaves it visibly parked.
  //
  // A note counts as content even with zero sets: an exercise can be in the
  // entry for its note alone (see keepInSavedWorkout), and both the set insert
  // and the note upsert below skip anything unresolved.
  if (
    entry.exercises.some(
      (ex) => !ex.resolvedExerciseId && (ex.sets.length > 0 || !!ex.note?.trim()),
    )
  ) {
    throw Object.assign(new Error('Some exercises could not be linked yet'), { code: 'EXRES' });
  }

  if (phase === 'workout_inserted') {
    // Exactly-once: skip if sets already landed on a prior attempt.
    const { count, error: countError } = await supabase
      .from('workout_sets')
      .select('id', { count: 'exact', head: true })
      .eq('workout_id', serverWorkoutId);
    // Don't treat a FAILED count as "0 sets" — that would re-insert the sets (and
    // the per-user stats trigger would double-count). Throw so flushQueue parks
    // and retries instead of blindly inserting.
    if (countError) throw countError;
    if (!count) {
      const rows = entry.exercises.flatMap((ex) =>
        ex.resolvedExerciseId
          ? ex.sets.map((s, idx) => ({
              workout_id: serverWorkoutId,
              exercise_id: ex.resolvedExerciseId,
              weight_kg: s.weight_kg,
              reps: s.reps,
              completed: true,
              order: s.order ?? idx,
              duration_seconds: s.duration_seconds ?? null,
              distance_m: s.distance_m ?? null,
              resistance: s.resistance ?? null,
              set_type: s.set_type ?? 'normal',
              rpe: s.rpe ?? null,
              is_unilateral: s.is_unilateral ?? false,
              reps_right: s.reps_right ?? null,
              rpe_right: s.rpe_right ?? null,
              weight_kg_right: s.weight_kg_right ?? null, weights_held: s.weights_held ?? 1,
              superset_group: ex.supersetGroup ?? null,
            }))
          : [],
      );
      if (rows.length > 0) {
        await insertSetRows(supabase, rows, async (kg) => {
          patchEntry(userId, entry.clientId, countedOnce(entry, kg));
          await persist(userId);
        });
      }
    }
    phase = 'sets_inserted';
    patchEntry(userId, entry.clientId, { phase });
  }

  if (phase === 'sets_inserted') {
    // Record the REAL workout end time (start + duration), not the flush-time
    // clock — an offline workout can sync hours later, and this keeps the server
    // row consistent with the optimistic local row (lib/pendingAdapters).
    const finishedAtIso = new Date(
      Date.parse(entry.startedAtIso) + entry.durationSeconds * 1000,
    ).toISOString();
    const update = supabase.from('workouts').update({
      finished_at: finishedAtIso,
      duration_seconds: entry.durationSeconds,
      total_volume_kg: entry.totalVolumeKg,
    }).eq('id', serverWorkoutId);
    const { data: finalized, error } = entry.importSource
      ? await update.is('finished_at', null).select('id').maybeSingle()
      : await update;
    if (error) throw error;
    // Only the queue that finalized the row awards XP.
    if (!entry.importSource || finalized) {
      try {
        const setCount = entry.exercises.reduce((n, e) => n + e.sets.length, 0);
        await upsertXp(supabase, getXpForWorkout(setCount, entry.totalVolumeKg));
      } catch {
        // non-fatal
      }
    }
    phase = 'workout_finalized';
    patchEntry(userId, entry.clientId, { phase });
  }

  if (phase === 'workout_finalized') {
    // Per-exercise session notes (migration 0080). Deliberately its own phase,
    // AFTER the workout is finalized: a note is the least important thing in
    // the entry, and running it earlier meant a note failure could strand a
    // workout with a null finished_at and no volume. Its own phase (rather than
    // a best-effort try/catch) so a transient failure still retries — retrying
    // inside the finalize block would re-run the non-idempotent XP award.
    //
    // Notes ride with their exercise: an exercise whose sets were all left
    // uncompleted never reaches `entry.exercises`, so its note goes with it —
    // history has no row to hang it off.
    //
    // Collapsed per exercise before sending. The same exercise can legitimately
    // appear twice in one session (a routine can list it twice, and mid-session
    // adds don't dedupe), and two rows sharing the PK make Postgres reject the
    // whole ON CONFLICT statement with 21000 — a data-coded error, which parks
    // the entry permanently since every retry reproduces it. Two notes on the
    // same movement are both the user's, so keep both rather than pick one.
    const noteByExercise = new Map<string, string>();
    for (const ex of entry.exercises) {
      const trimmed = ex.note?.trim();
      if (!ex.resolvedExerciseId || !trimmed) continue;
      const prev = noteByExercise.get(ex.resolvedExerciseId);
      noteByExercise.set(
        ex.resolvedExerciseId,
        prev && prev !== trimmed ? `${prev}\n${trimmed}` : trimmed,
      );
    }
    if (noteByExercise.size > 0) {
      const rows = [...noteByExercise].map(([exercise_id, note]) => ({
        workout_id: serverWorkoutId,
        exercise_id,
        // The 1000-char check is per row, and joining two notes can cross it.
        // Sliced by CODEPOINT, not by .slice(): the DB constraint is
        // char_length (codepoints) while a JS string index is a UTF-16 code
        // unit, so cutting at 1000 units could both overshoot the limit and
        // land mid-surrogate-pair, sending a lone half of an emoji.
        note: [...note].slice(0, 1000).join(''),
      }));
      // Upsert, so a retry after a partial failure is a no-op not a PK conflict.
      const { error } = await supabase
        .from('workout_exercise_notes')
        .upsert(rows, { onConflict: 'workout_id,exercise_id' });
      if (error) throw error;
    }
    phase = 'done';
    patchEntry(userId, entry.clientId, { phase });
  }

  removePendingWorkout(userId, entry.clientId);
}

export interface FlushResult {
  pendingCount: number;
  lastError: string | null;
  /** Entries this flush put on the server. */
  flushed: number;
}

/**
 * Flush all queued workouts for a user, oldest first. Stops on the first
 * transport failure (no point hammering an unreachable server) but skips past a
 * data error so one poisoned entry doesn't block the rest.
 */
export async function flushQueue(
  supabase: SupabaseClient,
  userId: string,
): Promise<FlushResult> {
  const queue = [...getPendingWorkouts(userId)].sort((a, b) => a.createdAt - b.createdAt);
  let lastError: string | null = null;
  let flushed = 0;
  for (const entry of queue) {
    if (entry.nextAttemptAt > Date.now()) continue;
    try {
      await flushPendingWorkout(supabase, userId, entry);
      flushed += 1;
    } catch (err: any) {
      const msg = String(err?.message ?? err);
      patchEntry(userId, entry.clientId, {
        attempts: entry.attempts + 1,
        lastError: msg,
        nextAttemptAt: Date.now() + backoffMs(entry.attempts + 1),
      });
      lastError = msg;
      if (!isDataError(err)) break; // transport failure: stop, retry the lot later
      // data error: park this one, keep going
    }
  }
  return { pendingCount: getPendingCount(userId), lastError, flushed };
}
