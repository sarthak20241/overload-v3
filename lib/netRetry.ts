/**
 * One quiet retry for a coach reply or a food parse the phone lost.
 *
 * The server logs show no failed calls when users see "Lost the connection":
 * the phone lost the request, nearly always because the app went to the
 * background or the screen locked. iOS grants about 30 s of background time
 * (lib/backgroundTime), then freezes the app and closes its sockets. The
 * request fails when the app comes back, and a retry sent at that very moment
 * fails too, because the network is not up yet.
 *
 * So a drop gets ONE more try, and only once the app is on screen again plus
 * a short settle time. Never after a card was shown (a resend could show it
 * twice), and mid-reply only when the caller can wipe the half reply first.
 *
 * Its one import (lib/coachErrors) has none, so Deno tests this file directly
 * (lib/netRetry.test.ts).
 */
import { isTransportFailure } from './coachErrors';

/** The part of React Native's AppState used here, so tests can fake it. */
export interface AppStateLike {
  currentState: string | null;
  addEventListener(type: 'change', fn: (state: string) => void): { remove(): void };
}

/** Our own detail for a stream that closed with no `done` and no `error`. */
export const STREAM_ENDED_EARLY = 'Stream ended early (connection lost)';

/** After the app is back on screen, the time the network needs to wake up. */
export const RESUME_SETTLE_MS = 1200;

/** Away longer than this, a drop is not sent again: the user gets the error
 *  line. A food log resent the next morning would land on the wrong day. */
export const RESEND_MAX_WAIT_MS = 5 * 60_000;

/** Did the wait for the app to come back (from `sinceMs`) run past the limit? */
export function awayTooLong(sinceMs: number, nowMs: number, maxWaitMs = RESEND_MAX_WAIT_MS): boolean {
  return nowMs - sinceMs > maxWaitMs;
}

/** A failure worth one more try: the answer never reached the phone. A
 *  missing Clerk session ("No auth token available") is not: a resend has no
 *  token either. */
export function isDropped(detail: string): boolean {
  const t = detail.toLowerCase();
  if (t.includes('no auth token')) return false;
  if (/\bhttp [1-5]\d\d\b/.test(t)) return false;
  return t.includes(STREAM_ENDED_EARLY.toLowerCase()) || isTransportFailure(t);
}

export type FailureReason =
  | 'token_timeout' | 'no_token' | 'stream_cut' | 'connection_lost'
  | 'auth' | 'busy' | 'server' | 'http_4xx' | 'other';

/** One word for analytics: which kind of failure the user saw. */
export function failureReason(detail: string): FailureReason {
  const t = detail.toLowerCase();
  if (t.includes('auth token timed out')) return 'token_timeout';
  if (t.includes('no auth token')) return 'no_token';
  if (t.includes(STREAM_ENDED_EARLY.toLowerCase())) return 'stream_cut';
  const http = /\bhttp (\d{3})\b/.exec(t);
  if (http) {
    const code = Number(http[1]);
    if (code === 401 || code === 403) return 'auth';
    if (code === 429 || code === 529) return 'busy';
    if (code >= 500) return 'server';
    return 'http_4xx';
  }
  if (isTransportFailure(t)) return 'connection_lost';
  return 'other';
}

/** May a dropped request be sent again? */
export function mayRetryDrop(s: {
  retried: boolean;
  /** A card (workout, app action, plan) reached the screen. */
  structuredSeen: boolean;
  /** Words or plan progress reached the screen. */
  progressed: boolean;
  /** The caller can wipe what was shown before the resend. */
  canRestart: boolean;
}): boolean {
  if (s.retried || s.structuredSeen) return false;
  return !s.progressed || s.canRestart;
}

/**
 * Resolves true once the app is on screen and `settleMs` has passed; false if
 * `signal` aborts first (the user tapped Stop or left the screen). Waits as
 * long as the user is away: the resend goes out when they come back.
 */
export function whenActive(app: AppStateLike, signal?: AbortSignal, settleMs = RESUME_SETTLE_MS): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(false); return; }
    let sub: { remove(): void } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const end = (ok: boolean) => {
      sub?.remove();
      sub = null;
      if (timer) clearTimeout(timer);
      timer = null;
      signal?.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onAbort = () => end(false);
    signal?.addEventListener('abort', onAbort, { once: true });
    const settle = () => {
      sub?.remove();
      sub = null;
      timer = setTimeout(() => end(true), settleMs);
    };
    if (app.currentState === 'active') settle();
    else sub = app.addEventListener('change', (s) => { if (s === 'active') settle(); });
  });
}

/** Did the app leave the screen at any point since this was made? */
export function backgroundWatch(app: AppStateLike): { left(): boolean; since(): number | null; stop(): void } {
  // 'inactive' (Control Center, a notification pulled down) is not away: the
  // app keeps running and its sockets stay open.
  let left = app.currentState === 'background';
  // When it last left. iOS reports a dead socket only when the app wakes, so
  // time away is counted from here, never from when the drop was seen.
  let since: number | null = left ? Date.now() : null;
  const sub = app.addEventListener('change', (s) => {
    if (s === 'background') { left = true; since = Date.now(); }
  });
  return { left: () => left, since: () => since, stop: () => sub.remove() };
}

/**
 * Run `run`; if its answer is a drop (`dropDetail` returns one that isDropped
 * accepts), send it once more when the app is back on screen. A cancel while
 * waiting ends with the first answer and `aborted`, and nothing is resent.
 */
export async function resendDropOnce<T>(o: {
  app: AppStateLike;
  run: () => Promise<T>;
  dropDetail: (result: T) => string | null;
  signal?: AbortSignal;
  settleMs?: number;
  /** This call is itself the second send (a fallback after a drop). */
  alreadyResent?: boolean;
  maxWaitMs?: number;
}): Promise<{ result: T; retried: boolean; aborted: boolean }> {
  const watch = backgroundWatch(o.app);
  try {
    return await resendWatched(o, watch);
  } finally {
    watch.stop();
  }
}

async function resendWatched<T>(
  o: Parameters<typeof resendDropOnce<T>>[0],
  watch: ReturnType<typeof backgroundWatch>,
): Promise<{ result: T; retried: boolean; aborted: boolean }> {
  const first = await o.run();
  if (o.alreadyResent) return { result: first, retried: true, aborted: false };
  const detail = o.dropDetail(first);
  if (!detail || !isDropped(detail)) return { result: first, retried: false, aborted: false };
  console.warn('[net] dropped, sending again when on screen:', detail);
  const since = Date.now();
  if (!(await whenActive(o.app, o.signal, o.settleMs ?? RESUME_SETTLE_MS))) {
    return { result: first, retried: false, aborted: true };
  }
  if (awayTooLong(watch.since() ?? since, Date.now(), (o.maxWaitMs ?? RESEND_MAX_WAIT_MS) + (o.settleMs ?? RESUME_SETTLE_MS))) {
    return { result: first, retried: false, aborted: false };
  }
  return { result: await o.run(), retried: true, aborted: false };
}
