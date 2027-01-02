// Sign-in screen helpers with no imports, so Deno can test them
// (lib/authResume.test.ts).
//
// Why: on Android the app can restart while the user is away reading the
// sign-up code email. The screen's own state (mode, email, name) lives only in
// memory, so it came back empty in 'login' mode and the code step was lost.
// Clerk keeps the unfinished sign-up on its client across the restart, so the
// screen can ask Clerk and reopen the code step.

/** The parts of Clerk's SignUpResource this file reads. */
import { tr } from './i18n.ts';
export type SignUpLike = {
  status?: string | null;
  unverifiedFields?: readonly string[] | null;
  emailAddress?: string | null;
  firstName?: string | null;
  abandonAt?: number | null;
  verifications?: {
    emailAddress?: { status?: string | null; strategy?: string | null } | null;
  } | null;
} | null | undefined;

export type PendingEmailSignUp = { email: string; firstName: string | null };

/**
 * An email sign-up that is waiting for its 6-digit code, or null.
 * Only a sign-up whose email code was already sent counts: before that there
 * is no code to type, and an OAuth sign-up has no code at all. An expired code
 * still counts, because "Resend code" on that step sends a new one.
 */
export function pendingEmailSignUp(su: SignUpLike, now: number = Date.now()): PendingEmailSignUp | null {
  if (!su || su.status !== 'missing_requirements') return null;
  if (!su.emailAddress) return null;
  if (!(su.unverifiedFields ?? []).includes('email_address')) return null;
  if (su.abandonAt != null && su.abandonAt <= now) return null;
  const v = su.verifications?.emailAddress;
  if (v?.strategy !== 'email_code') return null;
  if (v.status !== 'unverified' && v.status !== 'expired') return null;
  return { email: su.emailAddress, firstName: su.firstName ?? null };
}

const DETAIL_MAX = 120;

/**
 * An error from the screen's own form checks (empty name, short password,
 * empty email). auth_failed reports these as reason 'form_check', so they no
 * longer hide among real unknown failures.
 */
export function localCheck(message: string): Error {
  const e = new Error(message) as Error & { localCheck?: true };
  e.localCheck = true;
  return e;
}

export type AuthFailProps = { method: string; reason: string; detail?: string; status?: number; error_name?: string };

/**
 * Properties for the auth_failed event.
 * - A Clerk error keeps its code as the reason, plus Clerk's short message and
 *   the HTTP status, so a new code is readable without the Clerk docs.
 * - The screen's own checks are reason 'form_check' with the message.
 * - Anything else is 'unknown', with the message and the error's name (a
 *   network TypeError, say). It is never blank: with nothing to read, the
 *   detail names the kind of value thrown.
 * None of these messages hold personal data: Clerk's short `message` never
 * repeats the email, and the screen's own messages are fixed text.
 */
export function authFailProps(method: string, err: unknown): AuthFailProps {
  const e = err as {
    errors?: { code?: string; message?: unknown }[];
    message?: unknown;
    status?: unknown;
    name?: unknown;
    localCheck?: boolean;
  } | null | undefined;
  const cut = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, DETAIL_MAX) : undefined);
  const first = e && typeof e === 'object' ? e.errors?.[0] : undefined;
  if (first?.code) {
    const out: AuthFailProps = { method, reason: first.code };
    const detail = cut(first.message);
    if (detail) out.detail = detail;
    if (typeof e?.status === 'number') out.status = e.status;
    return out;
  }
  if (typeof err === 'string') return { method, reason: 'unknown', detail: cut(err) ?? 'no message (string)' };
  const message = e && typeof e === 'object' ? cut(e.message) : undefined;
  if (e && typeof e === 'object' && e.localCheck) return { method, reason: 'form_check', detail: message ?? 'no message' };
  if (!message) return { method, reason: 'unknown', detail: `no message (${err === null ? 'null' : typeof err})` };
  const out: AuthFailProps = { method, reason: 'unknown', detail: message };
  if (typeof e?.name === 'string' && e.name !== 'Error') out.error_name = e.name;
  return out;
}

export type AuthMode = 'login' | 'register';

/**
 * Which tab the screen opens on. Onboarding hands a new person over with
 * mode=register; before that the screen always opened on Log in, and new
 * people tapped Log in with an empty form or an email that had no account
 * (PostHog, 2026-11: most real auth_failed rows).
 */
export function initialAuthMode(param: string | string[] | undefined): AuthMode {
  const v = Array.isArray(param) ? param[0] : param;
  return v === 'register' ? 'register' : 'login';
}

/**
 * A Clerk error that means "you are on the wrong tab": move the person to the
 * right one (the email stays typed) with a hint, instead of a dead-end error.
 */
export function authModeSwitch(mode: string, code: string | undefined): { mode: AuthMode; hint: string } | null {
  // Log in only: on Forgot, a not-found email is more often a typo of a real
  // account, so the error stays put there.
  if (code === 'form_identifier_not_found' && mode === 'login') {
    return { mode: 'register', hint: tr('No account with this email yet. Add your name and a password to create one.') };
  }
  if (code === 'form_identifier_exists' && mode === 'register') {
    return { mode: 'login', hint: tr('You already have an account with this email. Sign in below.') };
  }
  return null;
}
