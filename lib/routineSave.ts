/**
 * Saving a built split from the coach sheet (AICoachModal handleSaveRoutines).
 *
 * Sign-up's phase 1 Continue used to close the sheet first and save after.
 * Closing the sheet left the Goal screen (app/goal-plan.tsx; the paywall then,
 * the dashboard since 2026-12-12), so the save ran behind the next screen, and
 * its only report on failure was a toast. On 2026-11-29 a new user's save sent nothing to the server (no PATCH or POST to
 * routines in the edge logs, no phase_draft_saved, no error event); she saw
 * the paywall, and the dashboard asked her to build phase 1 again.
 *
 * So, for sign-up, the sheet stays open on "Saving..." until the routines are
 * on the server, and only then closes. A failure keeps the sheet open with
 * Retry. Every save, sign-up or not, reports a failure
 * (coach_routines_save_failed) and a save still running after `stallMs`
 * (coach_routines_save_stalled). A stalled sign-up save closes the sheet
 * anyway, so nobody waits on a spinner for ever; the save keeps going and the
 * phase draft is still on the device if it never lands.
 *
 * No imports, so Deno can test it directly (lib/routineSave.test.ts).
 */

export type RoutineSaveStep = 'unlink' | 'insert';

export type RoutineSaveEvent = 'coach_routines_save_failed' | 'coach_routines_save_stalled';

/** The same shape as lib/analytics.ts AnalyticsProps. */
export type RoutineSaveProps = Record<string, string | number | boolean | null>;

/** Longer than any save seen in the field (7.5 s, 30 days to 2026-11-29),
 *  and longer than the 10 s a request may wait on Clerk for a token. */
export const ROUTINE_SAVE_STALL_MS = 15000;

export type RoutineSaveRun = {
  /** How many routines this save writes. */
  count: number;
  /** The phase the routines are linked to, if any. */
  phaseId: string | null;
  isRetry: boolean;
  /** Sign-up's phase 1 build: closing the sheet opens the paywall, so save first. */
  signup: boolean;
  /** Closes the sheet (the opener's onClose runs). Called at most once. */
  close: () => void;
  /** Clears the phase's previous split; null when there is none to clear. */
  unlink: (() => Promise<void>) | null;
  /** Writes the routines. */
  insert: () => Promise<void>;
  /** The save landed: toasts, draft cleared, screens refreshed. */
  onSaved: () => void;
  /** The save failed: the toast with Retry. `unlinkDone` says whether a retry may skip the unlink. */
  onFailed: (err: unknown, unlinkDone: boolean) => void;
  /** Still running after `stallMs`: the sheet has closed, so let go of its "Saving..." state. */
  onStalled?: () => void;
  track: (event: RoutineSaveEvent, props: RoutineSaveProps) => void;
  stallMs?: number;
  /** Injected in tests; setTimeout/clearTimeout in the app. */
  timer?: { set: (fn: () => void, ms: number) => unknown; clear: (id: unknown) => void };
};

const defaultTimer = {
  set: (fn: () => void, ms: number): unknown => setTimeout(fn, ms),
  clear: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * The error's words, short, with any values cut out. They come from
 * supabase-js, PostgREST, Postgres or our fetch wrapper; Postgres can quote a
 * row's value (`Key (name)=(Push day)`, `Failing row contains (…)`,
 * `syntax for type uuid: "x"`), and a
 * routine name must not reach PostHog.
 */
export function scrubErrorMessage(message: string): string {
  return message
    .replace(/Failing row contains \([\s\S]*\)/g, 'Failing row contains (…)')
    // Everything after `)=`: a value can hold brackets of its own, or none.
    .replace(/\)=[\s\S]*$/, ')=(…)')
    .replace(/value "[^"]*"/g, 'value "…"')
    // A quoted value opens after a space, bracket, = or colon; an
    // apostrophe inside a word (can't) is not one.
    .replace(/(^|[\s(=:])'[^']*'/g, "$1'…'")
    .replace(/: "[^"]*"/g, ': "…"')
    .slice(0, 120);
}

function errorProps(err: unknown): RoutineSaveProps {
  const e = err as { message?: unknown; code?: unknown; name?: unknown } | null;
  const message = typeof e?.message === 'string' ? e.message : String(err);
  return {
    error: scrubErrorMessage(message),
    error_code: typeof e?.code === 'string' && e.code ? e.code : null,
    error_name: typeof e?.name === 'string' ? e.name : null,
  };
}

export async function runRoutineSave(run: RoutineSaveRun): Promise<'saved' | 'failed' | 'superseded'> {
  const timer = run.timer ?? defaultTimer;
  const stallMs = run.stallMs ?? ROUTINE_SAVE_STALL_MS;
  const startedAt = Date.now();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    run.close();
  };
  const base = () => ({
    count: run.count,
    linked_to_phase: !!run.phaseId,
    signup: run.signup,
    is_retry: run.isRetry,
  });

  // Outside sign-up nothing follows the close, so the sheet goes at once, as
  // it always did, and the toasts tell the rest.
  if (!run.signup) close();

  let step: RoutineSaveStep = 'unlink';
  let stalled = false;
  const stallTimer = timer.set(() => {
    stalled = true;
    run.track('coach_routines_save_stalled', { ...base(), step, after_ms: stallMs });
    close();
    run.onStalled?.();
  }, stallMs);

  let unlinkDone = false;
  try {
    if (run.unlink) await run.unlink();
    unlinkDone = true;
    step = 'insert';
    await run.insert();
  } catch (err) {
    timer.clear(stallTimer);
    // A newer save of the same phase took over: it reports for both.
    if (err instanceof SupersededSave) return 'superseded';
    run.track('coach_routines_save_failed', {
      ...base(),
      step,
      stalled,
      ms: Date.now() - startedAt,
      ...errorProps(err),
    });
    // The failure is already reported. Its toast throwing must not turn this
    // into an unhandled rejection for a caller that only adds .finally().
    try {
      run.onFailed(err, unlinkDone);
    } catch (e) {
      console.warn('[routine-save] failure handler threw:', (e as Error)?.message ?? e);
    }
    return 'failed';
  }
  timer.clear(stallTimer);
  // The routines are on the server. What follows (toasts, the draft clear, a
  // screen refresh) throwing must not read as a failed save, nor keep a
  // sign-up user on the sheet.
  try {
    run.onSaved();
  } catch (err) {
    console.warn('[routine-save] after-save step threw:', (err as Error)?.message ?? err);
  }
  close();
  return 'saved';
}

/** A failed save, kept so Continue on the same plan picks up where it stopped. */
export type FailedSave<W> = {
  workouts: readonly W[];
  remaining: W[];
  unlinkDone: boolean;
  /** Routines this plan's earlier tries did save whole. */
  savedIds?: string[];
};

/**
 * What a save tap should write. After a failed sign-up save the sheet stays
 * open and Continue works again. On the same plan, it must resume like the
 * toast's Retry: only the routines that did not save, and no second unlink
 * once the unlink went through. Otherwise the routines that did save would be
 * written twice. A different plan (the user changed it with Drona since) is a
 * fresh save.
 */
export function resumeFailedSave<W>(
  failed: FailedSave<W> | null,
  workouts: W[],
  isRetry: boolean,
): { workouts: W[]; isRetry: boolean } {
  if (isRetry || !failed || failed.workouts !== workouts) return { workouts, isRetry };
  return { workouts: failed.remaining, isRetry: failed.unlinkDone };
}

/**
 * After a sign-up save lands, hold Continue's lock until the sheet has gone?
 * Only while the sheet still shows: the sheet's hide is what lets go of it.
 * A sheet already hidden (a stall closed it first) would never hide again,
 * so the lock would stay for good and a reopened sheet's Continue do nothing.
 */
export function holdLockUntilHidden(signupSave: boolean, sheetVisible: boolean): boolean {
  return signupSave && sheetVisible;
}

/**
 * A newer save of the same phase started while this one was still running
 * (it stalled, the sheet closed, the user built and saved again). This save
 * must not link its routines to the phase after the newer one cleared it, or
 * the phase would hold two splits.
 */
export class SupersededSave extends Error {
  constructor() {
    super('A newer save of this phase took over');
    this.name = 'SupersededSave';
  }
}

export type PhaseClaim = {
  /** Is this still the newest save of the phase? */
  isLatest: () => boolean;
  /**
   * Aborted the moment a newer save claims the phase. Requests carry it, so a
   * write still waiting to leave the phone (on a slow token, say) never
   * reaches the database once a newer save owns the phase.
   */
  signal?: AbortSignal;
};

const phaseSaves = new Map<string, { gen: number; abort: AbortController }>();

/**
 * Claim the phase for a save. The previous claim's signal is aborted, and its
 * isLatest() turns false: it checks before each write and once its insert has
 * landed, and backs out (SupersededSave) when a newer save has started.
 */
export function claimPhaseSave(phaseId: string): PhaseClaim {
  const prev = phaseSaves.get(phaseId);
  prev?.abort.abort();
  const gen = (prev?.gen ?? 0) + 1;
  const abort = new AbortController();
  phaseSaves.set(phaseId, { gen, abort });
  return { isLatest: () => phaseSaves.get(phaseId)?.gen === gen, signal: abort.signal };
}

/**
 * The plan a failure record is keyed to. A Retry or a resumed Continue saves
 * a subset of the plan on screen, so it keeps the key it was handed (or the
 * one of the failure it resumes); only a fresh save is keyed to its own list.
 */
export function failedPlanKey<W>(
  given: readonly W[] | undefined,
  previous: FailedSave<W> | null,
  workouts: W[],
  planWorkouts: W[],
  retry: boolean,
): readonly W[] {
  if (given) return given;
  const resumed = retry || workouts !== planWorkouts;
  return resumed ? previous?.workouts ?? planWorkouts : planWorkouts;
}

/** An earlier attempt left routines it could neither remove nor unlink. */
export class CleanupPendingError extends Error {
  constructor(count: number) {
    super(`Could not clear ${count} unfinished routine(s) from the last try`);
    this.name = 'CleanupPendingError';
  }
}

/**
 * Before a Retry or Continue writes routines again: clear the rows an earlier
 * attempt left half-linked and could not take back out. If they still cannot
 * be cleared, stop here (CleanupPendingError) rather than write a second copy
 * beside them. `drop` says whether it removed or unlinked them.
 */
export async function clearLeftoversFirst(
  leftovers: Set<string>,
  drop: (ids: string[]) => Promise<boolean>,
): Promise<void> {
  if (leftovers.size === 0) return;
  const ids = [...leftovers];
  if (!(await drop(ids))) throw new CleanupPendingError(ids.length);
  for (const id of ids) leftovers.delete(id);
}

/**
 * Take back routines a failed save wrote: delete them (their exercise links
 * cascade), else unlink them from the phase so they never count as its split.
 * If both fail, the ids go to `leftovers` and `onBothFailed` reports it; the
 * next try clears them first (clearLeftoversFirst). True when they are gone
 * or unlinked. Never throws: the caller is already failing.
 */
export async function dropUnfinished(
  ids: string[],
  io: {
    remove: (ids: string[]) => Promise<{ message?: string; code?: string } | null>;
    unlink: (ids: string[]) => Promise<{ message?: string; code?: string } | null>;
    leftovers: Set<string>;
    onBothFailed: (count: number, err: { message?: string; code?: string }) => void;
  },
): Promise<boolean> {
  if (ids.length === 0) return true;
  const delErr = await io.remove(ids).catch((e) => e ?? { message: 'delete threw' });
  if (!delErr) return true;
  const unlinkErr = await io.unlink(ids).catch((e) => e ?? { message: 'unlink threw' });
  if (!unlinkErr) return true;
  for (const id of ids) io.leftovers.add(id);
  io.onBothFailed(ids.length, unlinkErr);
  return false;
}

/**
 * Routines an earlier, failed try saved whole that a fresh save must take back
 * out. A fresh save after a failure (the plan changed with Drona or a swap
 * since) unlinks the phase's routines and writes the new plan whole; the ones
 * the failed try saved would then sit in Routines as unlinked copies. A
 * resumed save keeps them: they are part of the plan it finishes.
 */
export function staleSavedIds<W>(failed: FailedSave<W> | null, workouts: W[], isRetry: boolean): string[] {
  if (!failed || isRetry || failed.workouts === workouts) return [];
  return failed.savedIds ?? [];
}
