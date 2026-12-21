// One run of the paywall nudge: read the newest Clerk sign-ups, decide, and
// for each one to email: claim the row, grant the trial (trial half), send,
// record. Every outside call comes in through Deps, so run.test.ts drives it
// with fakes.
//
// Order, and why:
//   claim first   an insert into paywall_nudges keyed on the account. A second
//                 run (or an overlapping one) hits the key and skips, so nobody
//                 gets two emails. A run that dies after the claim leaves the
//                 row 'claimed' and that account is never emailed: missing one
//                 email is better than sending two.
//   grant second  the trial email says Pro is on, so it is on before it is sent.
//                 The grant re-checks everything under a row lock; if the
//                 account bought in the meantime, nothing is written or sent.
//   send last     Resend with an idempotency key per account, so a retried
//                 request cannot deliver twice either.

import { armFor, decide, NUDGE_WITHIN_MIN, type Config, type Signup, type Skip, type State, type Variant } from "./plan.ts";
import { couponEmail, type Codes, trialEmail } from "./emails.ts";

export interface Claim {
  user_id: string;
  arm: Variant;
  variant: Variant;
  platform: string;
  apple_relay: boolean;
  signed_up_at: string;
  detail: string | null;
}

export interface Deps {
  /** Newest sign-ups first, back to at least `since`. */
  signups(since: Date): Promise<Signup[]>;
  state(userIds: string[]): Promise<State[]>;
  /** true = claimed now; false = a row already existed. */
  claim(row: Claim): Promise<boolean>;
  /** End of the 7-day grant, or null when the account is no longer eligible. */
  grantTrial(userId: string): Promise<Date | null>;
  send(userId: string, to: string, subject: string, text: string, variant: Variant): Promise<{ id: string }>;
  record(userId: string, patch: { status: "sent" | "skipped" | "failed"; detail?: string | null; resend_id?: string | null }): Promise<void>;
}

export interface Options {
  now: Date;
  cfg: Config;
  codes: Codes;
  canReply: boolean;
  dry: boolean;
  maxSends: number;
  /**
   * Stop starting new sends after this many ms (pg_net waits 55 s; a send can
   * take up to 15 s). Whoever is left goes out on the next run.
   */
  budgetMs?: number;
  clock?: () => number;
}

export interface Report {
  dry: boolean;
  looked_at: number;
  skipped: Partial<Record<Skip | "claimed_elsewhere" | "not_eligible_at_grant" | "run_cap" | "out_of_time", number>>;
  would_send?: { trial: number; coupon: number };
  sent: { trial: number; coupon: number };
  failed: number;
  /** Per account, ids only: never an email address. */
  rows: { user_id: string; outcome: string; arm?: Variant; variant?: Variant; platform?: string }[];
}

export async function runNudge(deps: Deps, opts: Options): Promise<Report> {
  const { now, cfg } = opts;
  // The clock starts before the Clerk and database reads, which count too.
  const clock = opts.clock ?? Date.now;
  const deadline = clock() + (opts.budgetMs ?? 35_000);
  const since = new Date(now.getTime() - NUDGE_WITHIN_MIN * 60_000);
  const signups = await deps.signups(since);
  const states = signups.length ? await deps.state(signups.map((s) => s.id)) : [];
  const byId = new Map(states.map((s) => [s.user_id, s]));

  const report: Report = {
    dry: opts.dry,
    looked_at: signups.length,
    skipped: {},
    sent: { trial: 0, coupon: 0 },
    failed: 0,
    rows: [],
  };
  if (opts.dry) report.would_send = { trial: 0, coupon: 0 };
  const skip = (userId: string, reason: keyof Report["skipped"]) => {
    report.skipped[reason] = (report.skipped[reason] ?? 0) + 1;
    report.rows.push({ user_id: userId, outcome: reason });
  };

  let sends = 0;
  // Oldest first, so a capped run reaches the people who have waited longest.
  for (const s of [...signups].sort((a, b) => a.createdAt - b.createdAt)) {
    const arm = await armFor(s.id);
    // Each account is decided at its own moment, so a run that crosses the
    // codes' last day mid-way gives the later accounts the trial. The
    // window (30 min to 3 h) still counts from the run's start.
    const at = opts.clock ? new Date(Math.max(now.getTime(), clock())) : now;
    const d = decide(s, byId.get(s.id), at, arm, cfg);
    if (!d.send) {
      // too_new and too_old are the window itself, not news: count, don't list.
      if (d.reason === "too_new" || d.reason === "too_old") {
        report.skipped[d.reason] = (report.skipped[d.reason] ?? 0) + 1;
      } else skip(s.id, d.reason);
      continue;
    }
    if (sends >= opts.maxSends) {
      skip(s.id, "run_cap");
      continue;
    }
    if (!opts.dry && clock() > deadline) {
      skip(s.id, "out_of_time");
      continue;
    }

    if (opts.dry) {
      sends++;
      report.would_send![d.variant]++;
      report.rows.push({ user_id: s.id, outcome: "would_send", arm: d.arm, variant: d.variant, platform: d.platform });
      continue;
    }

    let claimed: boolean;
    try {
      claimed = await deps.claim({
        user_id: s.id,
        arm: d.arm,
        variant: d.variant,
        platform: d.platform,
        apple_relay: d.appleRelay,
        signed_up_at: new Date(s.createdAt).toISOString(),
        detail: d.note,
      });
    } catch {
      // Nothing was written for this account; the rest of the run goes on.
      report.failed++;
      report.rows.push({ user_id: s.id, outcome: "claim_failed", arm: d.arm, variant: d.variant, platform: d.platform });
      continue;
    }
    if (!claimed) {
      skip(s.id, "claimed_elsewhere");
      continue;
    }
    // Only a claim of our own uses a slot in the run cap.
    sends++;

    try {
      let email;
      if (d.variant === "trial") {
        const until = await deps.grantTrial(s.id);
        if (!until) {
          await deps.record(s.id, { status: "skipped", detail: "not eligible at grant" });
          skip(s.id, "not_eligible_at_grant");
          continue;
        }
        email = trialEmail({
          firstName: s.firstName,
          proUntil: until,
          timeZone: byId.get(s.id)?.timezone ?? null,
          canReply: opts.canReply,
        });
      } else {
        email = couponEmail({ firstName: s.firstName, codes: opts.codes, canReply: opts.canReply });
      }
      const { id } = await deps.send(s.id, s.email!, email.subject, email.text, d.variant);
      await deps.record(s.id, { status: "sent", resend_id: id, detail: d.note });
      report.sent[d.variant]++;
      report.rows.push({ user_id: s.id, outcome: "sent", arm: d.arm, variant: d.variant, platform: d.platform });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      report.failed++;
      report.rows.push({ user_id: s.id, outcome: "failed", arm: d.arm, variant: d.variant, platform: d.platform });
      // A trial that was granted keeps its Pro; the row says the email failed.
      await deps.record(s.id, { status: "failed", detail: msg.slice(0, 300) }).catch(() => {});
    }
  }
  return report;
}
