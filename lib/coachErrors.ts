/**
 * Coach Drona error copy.
 *
 * Raw failures from the edge function (and from the model provider behind it)
 * are developer text: HTTP statuses, JSON blobs, provider billing notices.
 * None of that belongs in a chat bubble. Every user-visible failure goes
 * through `coachErrorMessage`, which buckets the raw detail into one short
 * line in Drona's voice and keeps the original for the console only.
 *
 * Buckets are intentionally coarse. The user only needs to know two things:
 * is this on them (offline, signed out) or on us, and is it worth retrying.
 * The one exception is a Pro cooldown, which says exactly how long to wait.
 */

import { tr } from './i18n.ts';
const OFFLINE = tr('Lost the connection. Check your network and come back at me.');
const SIGNED_OUT = tr("Your session timed out. Sign in again and we'll pick this up.");
const BUSY = tr("I'm handling a lot right now. Give it a few seconds and ask again.");
const GENERIC = tr('Something broke on my end. Try that again in a moment.');

/** How long, in words a coach would say. Rounded up: "a minute" never
 *  means 70 seconds. */
function waitWords(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes === 1 ? tr('a minute') : tr('{minutes} minutes', { minutes });
}

/**
 * Pro has no daily limit, only a cooldown when requests come far faster than
 * a person sends them. The server says so with a 429 carrying
 * `cooldown: true` and the exact wait; builds before this one show BUSY.
 */
export function cooldownMessage(feature: string | undefined, retryAfterSeconds: number): string {
  const wait = waitWords(retryAfterSeconds);
  return feature === 'food'
    ? tr("You're logging faster than I can keep up. Give me {wait}, then send the next one.", { wait })
    : tr("We've been going hard. Give me {wait} to catch up, then send that again.", { wait });
}

/** The cooldown line for a 429 body, or null if the body is anything else. */
export function cooldownMessageFromBody(status: number, body: unknown): string | null {
  if (status !== 429 || !body || typeof body !== 'object') return null;
  const b = body as { cooldown?: unknown; feature?: unknown; retry_after_seconds?: unknown };
  if (b.cooldown !== true) return null;
  const seconds = Number(b.retry_after_seconds);
  return cooldownMessage(
    typeof b.feature === 'string' ? b.feature : undefined,
    Number.isFinite(seconds) && seconds > 0 ? seconds : 60,
  );
}

/** Best-effort readable text out of anything throwable. Plain objects with a
 *  `message` field count too — not everything that reaches here is an Error. */
function detailOf(raw: unknown): string {
  if (raw instanceof Error) return raw.message;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && typeof (raw as any).message === 'string') {
    return (raw as any).message;
  }
  return String(raw ?? '');
}

/**
 * Pull the real failure out of a supabase-js `functions.invoke` error.
 *
 * `FunctionsHttpError.message` is always the same generic "Edge Function
 * returned a non-2xx status code" — the status and the server's error body
 * live on `error.context`, which is the raw Response. Without this the
 * classifier can never see a 401 or a 429, and the console log is useless.
 * Both invoke call sites go through here so they cannot drift apart again.
 *
 * `context` is NOT always a Response, and assuming it was is how a failure
 * that never reached the server got reported as one that did. supabase-js
 * wraps a THROWING fetch in FunctionsFetchError, whose message is the same
 * useless "Failed to send a request to the Edge Function" every time and whose
 * context is the original thrown error — the only thing that says what went
 * wrong. Reading only the Response shape dropped it, so every transport
 * failure landed in the generic "Something broke on my end", blaming our
 * server for a request that never left the device. Our own auth fetch throws
 * exactly this way when Clerk cannot hand over a token in time.
 */
export async function coachInvokeErrorMessage(error: unknown): Promise<string> {
  return (await coachInvokeError(error)).message;
}

/** The user's line AND the raw detail behind it, for a caller that decides
 *  whether to send again (lib/netRetry reads the detail, never the line). */
export async function coachInvokeError(error: unknown): Promise<{ message: string; detail: string }> {
  let detail = detailOf(error);
  const ctx = (error as any)?.context;
  if (ctx) {
    // A Response carries the status and the server's body; anything else is a
    // thrown error whose own message is the reason. The two are mutually
    // exclusive, and only the second one can reach the offline bucket.
    const isResponse = typeof ctx.status === 'number' || typeof ctx.json === 'function';
    if (typeof ctx.status === 'number') detail = `HTTP ${ctx.status}: ${detail}`;
    try {
      if (typeof ctx.json === 'function') {
        const body = await ctx.json();
        const cooldown = cooldownMessageFromBody(ctx.status, body);
        if (cooldown) {
          console.warn('[coach] cooldown:', JSON.stringify(body));
          return { message: cooldown, detail: tr('HTTP 429: cooldown') };
        }
        const inner = body?.error
          ? `${body.error}${body.debug ? ` (${body.debug})` : ''}`
          : JSON.stringify(body);
        if (inner) detail = `${detail} ${inner}`;
      }
    } catch { /* body already consumed or not JSON — status alone still helps */ }
    if (!isResponse) {
      // Only text we can actually read. A bare object would stringify to
      // "[object Object]", which tells the classifier and the console nothing.
      const cause = ctx instanceof Error || typeof ctx === 'string' || typeof ctx?.message === 'string'
        ? detailOf(ctx)
        : '';
      if (cause) detail = `${detail} (${cause})`;
    }
  }
  return { message: coachErrorMessage(detail), detail };
}

/** A 402 the client should answer with the paywall rather than an error. */
export interface CoachCapSignal {
  kind: 'cap' | 'pro';
  /** Which allowance ran out, when the server names one ('parse', 'chat'). */
  feature?: string;
  used?: number;
  limit?: number;
}

/**
 * Read a 402 off a `functions.invoke` error, if that is what it is.
 *
 * A 402 is NOT a failure: it is the free tier's allowance running out, and it
 * must open the upgrade screen rather than a "something broke" line that
 * blames the app for the user's own plan. Returns null for anything else, so
 * callers fall through to `coachInvokeErrorMessage` unchanged.
 *
 * The body is read off a CLONE. `error.context` is the raw Response and its
 * body can only be consumed once, so reading it here directly would leave
 * coachInvokeErrorMessage with nothing to classify for every other status.
 */
export async function coachInvokeCapSignal(error: unknown): Promise<CoachCapSignal | null> {
  const ctx = (error as any)?.context;
  if (!ctx || ctx.status !== 402) return null;
  try {
    const res = typeof ctx.clone === 'function' ? ctx.clone() : ctx;
    const body = await res.json();
    if (body?.error === 'free_cap_hit') {
      return {
        kind: 'cap',
        feature: typeof body.feature === 'string' ? body.feature : undefined,
        used: Number.isFinite(body.parses_today) ? Number(body.parses_today) : undefined,
        limit: Number.isFinite(body.parse_daily_limit) ? Number(body.parse_daily_limit) : undefined,
      };
    }
    if (body?.error === 'pro_required') {
      return { kind: 'pro', feature: typeof body.feature === 'string' ? body.feature : undefined };
    }
    // drona_access_required is deliberately NOT treated as a paywall: it also
    // covers a broken or unauthenticated session, and showing someone a
    // purchase screen because their token expired is worse than a retry line.
  } catch { /* body already consumed or not JSON — fall through to the message */ }
  return null;
}

/**
 * The request never got its answer to the phone: no network, DNS, TLS, a
 * socket killed by a phone lock or a trip to the background, a timeout. iOS
 * says "The network connection was lost." for the background case, which the
 * older list missed, so those drops read as our server breaking.
 */
const TRANSPORT_RE =
  /network error|network request failed|failed to fetch|offline|timed? ?out|timeout|econnrefused|enotfound|socket|abort|connection (was )?lost|network connection|connection reset|not connected to the internet/;

export function isTransportFailure(detail: string): boolean {
  return TRANSPORT_RE.test(detail.toLowerCase());
}

/**
 * Map any raw failure (string, Error, or unknown) to user-safe coach copy.
 * The raw detail is logged, never returned.
 */
export function coachErrorMessage(raw: unknown): string {
  const detail = detailOf(raw);

  if (detail) console.warn('[coach] request failed:', detail);

  const t = detail.toLowerCase();

  // Transport: no network, DNS, TLS, aborted socket, timeouts.
  if (isTransportFailure(t)) return OFFLINE;

  // Auth: expired Clerk token, missing JWT, RLS rejection.
  if (/http 401|http 403|\b401\b|\b403\b|unauthorized|not signed in|jwt|authentication/.test(t)) {
    return SIGNED_OUT;
  }

  // Capacity: provider rate limits and overload, or our own throttle.
  if (/http 429|\b429\b|\b529\b|rate.?limit|overloaded|too many requests|quota/.test(t)) {
    return BUSY;
  }

  // Everything else — 4xx/5xx, provider billing, malformed responses, missing
  // config. All of it is our problem, and none of it is the user's business.
  return GENERIC;
}
