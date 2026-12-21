// Who gets the paywall nudge, and which one. Pure: no network, no env, so
// plan.test.ts can pin every rule. index.ts reads Clerk and the database and
// calls decide() once per account.

/** Minutes after sign-up before an account can be emailed. */
export const NUDGE_AFTER_MIN = 30;
/**
 * Oldest sign-up a run still looks at. The cron runs every 10 minutes, so an
 * account is seen many times inside this window; the claim row stops a second
 * email. The window is wide so a few missed runs never drop anyone, and
 * NUDGE_FROM (the switch-on time) keeps a first run from reaching old accounts.
 */
export const NUDGE_WITHIN_MIN = 180;

export type Variant = "trial" | "coupon";
export type Platform = "ios" | "android" | "unknown";

/** The slice of a Clerk user this file reads. */
export interface Signup {
  id: string;
  createdAt: number; // ms since epoch, Clerk's created_at
  firstName: string | null;
  /** Primary address, only when Clerk marks it verified. */
  email: string | null;
  /** Signed in with Apple (an oauth_apple external account). */
  apple: boolean;
}

/** One row of paywall_nudge_state(). */
export interface State {
  user_id: string;
  has_profile: boolean;
  tier: string | null;
  purchase_provider: string | null;
  purchase_id: string | null;
  timezone: string | null;
  trialing: boolean;
  connect: boolean;
  granted_before: boolean;
  nudged: boolean;
  push_platform: string | null;
}

export interface Config {
  /** Nobody who signed up before this is ever emailed. */
  from: Date;
  /** Accounts never emailed (the owner's own and the review account). */
  exclude: ReadonlySet<string>;
  /** Last day (UTC, inclusive) the 20% codes can be sent. After it, coupon -> trial. */
  couponLastDay: string; // YYYY-MM-DD
}

export type Skip =
  | "excluded"
  | "before_launch"
  | "too_new"
  | "too_old"
  | "no_verified_email"
  | "already_nudged"
  | "paying_or_pro"
  | "store_purchase"
  | "trialing"
  | "connect"
  | "granted_before";

export type Decision =
  | { send: false; reason: Skip }
  | {
    send: true;
    arm: Variant;
    variant: Variant;
    platform: Platform;
    appleRelay: boolean;
    /** Why the variant differs from the arm, when it does. */
    note: "not_iphone" | "codes_ended" | null;
  };

/** The owner's own accounts and the App Review account. */
export const DEFAULT_EXCLUDE = [
  "user_3Gt86sdnx6Ke3Fuw4TFsOWV7i3H",
  "user_3MbjzNUONetVhC1KHN2rRBzbN5S",
  "user_3MpLo3Fu2eL69740sDjmqWPmBM1",
  "user_3LyMcy3DqRuP3nx8e5qwjaKPFtP",
];

/**
 * The half an account is dealt, fixed for ever: first byte of sha256(id),
 * even = trial, odd = coupon. The same rule in SQL, for reading the split
 * back: get_byte(sha256(convert_to(user_id, 'UTF8')), 0) % 2.
 */
export async function armFor(userId: string): Promise<Variant> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId));
  return new Uint8Array(digest)[0] % 2 === 0 ? "trial" : "coupon";
}

export function isAppleRelay(email: string | null): boolean {
  return !!email && /@privaterelay\.appleid\.com$/i.test(email.trim());
}

/**
 * A push token says it outright. Without one, Sign in with Apple or an Apple
 * relay address means an iPhone (Android can do Sign in with Apple, but the
 * app only offers it on iOS). Anything else is unknown, which gets the trial.
 */
export function platformOf(pushPlatform: string | null, email: string | null, apple: boolean): Platform {
  const p = (pushPlatform ?? "").toLowerCase();
  if (p === "ios" || p === "android") return p;
  if (apple || isAppleRelay(email)) return "ios";
  return "unknown";
}

function utcDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function decide(signup: Signup, state: State | undefined, now: Date, arm: Variant, cfg: Config): Decision {
  if (cfg.exclude.has(signup.id)) return { send: false, reason: "excluded" };
  if (signup.createdAt < cfg.from.getTime()) return { send: false, reason: "before_launch" };
  const ageMin = (now.getTime() - signup.createdAt) / 60_000;
  if (ageMin < NUDGE_AFTER_MIN) return { send: false, reason: "too_new" };
  if (ageMin > NUDGE_WITHIN_MIN) return { send: false, reason: "too_old" };
  if (!signup.email) return { send: false, reason: "no_verified_email" };

  if (state?.nudged) return { send: false, reason: "already_nudged" };
  if (state?.purchase_provider || state?.purchase_id) return { send: false, reason: "store_purchase" };
  if (state && state.tier && state.tier !== "free") return { send: false, reason: "paying_or_pro" };
  if (state?.trialing) return { send: false, reason: "trialing" };
  if (state?.connect) return { send: false, reason: "connect" };
  if (state?.granted_before) return { send: false, reason: "granted_before" };

  const platform = platformOf(state?.push_platform ?? null, signup.email, signup.apple);
  let variant: Variant = arm;
  let note: "not_iphone" | "codes_ended" | null = null;
  if (arm === "coupon" && utcDay(now) > cfg.couponLastDay) {
    variant = "trial";
    note = "codes_ended";
  } else if (arm === "coupon" && platform !== "ios") {
    variant = "trial";
    note = "not_iphone";
  }
  return { send: true, arm, variant, platform, appleRelay: isAppleRelay(signup.email), note };
}
