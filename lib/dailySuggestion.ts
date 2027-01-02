/**
 * The app's side of the daily-suggestion function: read today's saved TODAY
 * pick, or ask the server to make it when there is none (or it is stale).
 *
 * Everything here fails soft. A missing table, row or function, no signal, or
 * no token all come back as null, and the dashboard picks on the phone instead.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { getFreshSupabaseAccessToken, getSupabaseAccessToken } from '@/lib/supabase';
import { sendWithFreshTokenRetry } from '@/lib/authRetry';
import { planIsSaved } from '@/lib/planSaved';
import { tr } from './i18n.ts';

export interface SavedSuggestion {
  day: string;
  kind: 'planned' | 'rest' | 'new';
  routine_id: string | null;
  resumes_on: string | null;
  scheduled: boolean;
  basis: string;
}

const REQUEST_TIMEOUT_MS = 10_000;
/** A plan card writes and then remakes today's pick: 3 to 4.5 s on the server alone, more on a slow phone network. */
const PLAN_TIMEOUT_MS = 20_000;
/** One read of the saved days, when the plan request lost its answer. */
const PLAN_CHECK_TIMEOUT_MS = 6_000;
/** The server can still be writing when the phone stops waiting. */
const PLAN_CHECK_AGAIN_MS = 2_000;

/** The device's IANA time zone, or null when the runtime cannot say. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** Local calendar day, YYYY-MM-DD. */
export function localDayISO(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const asSaved = (row: any): SavedSuggestion | null =>
  row && typeof row.day === 'string' && ['planned', 'rest', 'new'].includes(row.kind)
    ? {
        day: row.day,
        kind: row.kind,
        routine_id: row.routine_id ?? null,
        resumes_on: row.resumes_on ?? null,
        scheduled: !!row.scheduled,
        basis: String(row.basis ?? ''),
      }
    : null;

/**
 * Today's saved pick. `undefined` = the read failed (offline, or the table is
 * not there yet): do not treat that as "no pick", or every blip re-requests.
 */
export async function readSavedSuggestion(
  supabase: SupabaseClient,
  clerkId: string,
  day: string,
): Promise<SavedSuggestion | null | undefined> {
  try {
    const { data, error } = await supabase
      .from('daily_suggestions')
      .select('day, kind, routine_id, resumes_on, scheduled, basis')
      .eq('user_id', clerkId)
      .eq('day', day)
      .maybeSingle();
    if (error) return undefined;
    return asSaved(data);
  } catch {
    return undefined;
  }
}

/** Ask the server to make (or remake) today's pick. Null on any failure. */
export async function requestSuggestion(timeZone: string): Promise<SavedSuggestion | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const token = await getSupabaseAccessToken();
    if (!token) return null;
    // An expired token from Clerk's cache gets one retry with a fresh one
    // (lib/authRetry.ts), so a stale cache does not lose today's pick.
    const res = await sendWithFreshTokenRetry(
      (t) =>
        fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/daily-suggestion`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'app', tz: timeZone }),
          signal: controller.signal,
        }),
      token,
      getFreshSupabaseAccessToken,
    );
    if (!res.ok) return null;
    const body = await res.json();
    return asSaved(body?.suggestion);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** One day Drona's schedule or day-workout card sets (lib/coachSchedule, lib/dayWorkout). */
export interface PlanChangeRequest {
  day: string;
  action: 'session' | 'rest' | 'clear' | 'workout';
  routine_id?: string | null;
  /** action 'workout': the day's own workout (lib/dayWorkout). */
  workout?: unknown;
}

/**
 * Do the card's days already hold what it asked for? Null = could not read
 * them, so nobody knows.
 */
async function readPlanSaved(
  supabase: SupabaseClient,
  clerkId: string,
  changes: PlanChangeRequest[],
): Promise<boolean | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PLAN_CHECK_TIMEOUT_MS);
  try {
    const { data, error } = await supabase
      .from('planned_days')
      .select('day, kind, routine_id, workout')
      .eq('user_id', clerkId)
      .in('day', changes.map((c) => c.day))
      .abortSignal(controller.signal);
    return error ? null : planIsSaved(changes, data ?? []);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The request got no answer. That does not mean it failed: the server may have
 * saved the days and only the reply was lost. So look before saying so.
 */
async function afterNoAnswer(
  supabase: SupabaseClient,
  clerkId: string | null | undefined,
  changes: PlanChangeRequest[],
  timedOut: boolean,
): Promise<{ suggestion: null; error: string | null }> {
  let saved = clerkId ? await readPlanSaved(supabase, clerkId, changes) : null;
  if (clerkId && saved === false) {
    await new Promise((resolve) => setTimeout(resolve, PLAN_CHECK_AGAIN_MS));
    saved = await readPlanSaved(supabase, clerkId, changes);
  }
  if (saved) return { suggestion: null, error: null };
  if (saved === false) return { suggestion: null, error: tr('That did not save. Try again.') };
  return {
    suggestion: null,
    error: timedOut
      ? tr('Your connection is slow, so this may not have saved. Tap again to be sure.')
      : tr('No connection. Try again when you are online.'),
  };
}

/**
 * Apply Drona's schedule card: the daily-suggestion function checks and saves
 * the planned days, then remakes today's pick and returns it. `error` is the
 * server's own reason (a day that passed, a routine that is gone), or a plain
 * one when the request never got an answer. A refused change saves nothing;
 * a failure after the check may have saved part of the card, and tapping again
 * is safe (each day is set to the same value). When no answer comes back, the
 * saved days are read before anything is called a failure (afterNoAnswer).
 * `suggestion` is null unless the server saved today's new pick and said so.
 */
export async function requestPlanChange(
  supabase: SupabaseClient,
  clerkId: string | null | undefined,
  timeZone: string,
  changes: PlanChangeRequest[],
): Promise<{ suggestion: SavedSuggestion | null; error: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PLAN_TIMEOUT_MS);
  try {
    const token = await getSupabaseAccessToken();
    if (!token) return { suggestion: null, error: tr('Sign in to change your plan.') };
    const res = await sendWithFreshTokenRetry(
      (t) =>
        fetch(`${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/daily-suggestion`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'plan', tz: timeZone, changes }),
          signal: controller.signal,
        }),
      token,
      getFreshSupabaseAccessToken,
    );
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const reason = typeof body?.error === 'string' && res.status === 400 ? body.error : null;
      // A 5xx can come from the gateway, or after the days were written: the same lost answer.
      if (res.status >= 500 && !(await afterNoAnswer(supabase, clerkId, changes, false)).error) {
        return { suggestion: null, error: null };
      }
      return { suggestion: null, error: reason ?? tr('Could not change it just now. Try again in a moment.') };
    }
    // The reply broke off on its way (the time ran out, or the line dropped): no answer either.
    if (!body) return await afterNoAnswer(supabase, clerkId, changes, controller.signal.aborted);
    // A server from before mode "plan" reads the request as mode "app": it
    // answers 200 with today's pick and saves no plan. Only the plan reply
    // carries `planned`, so its absence is that server, not a success.
    if (typeof body !== 'object' || !('planned' in body)) {
      return { suggestion: null, error: tr('Moving sessions is not switched on yet.') };
    }
    return { suggestion: body.saved === true ? asSaved(body.suggestion) : null, error: null };
  } catch {
    return await afterNoAnswer(supabase, clerkId, changes, controller.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
}
