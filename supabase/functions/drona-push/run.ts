// One drona-push run, against a small database interface so run.test.ts can
// drive it with an in-memory fake. index.ts wires the real tables.
//
// Order of a run:
//   1. read receipts of earlier sends (15 min to 3 days old) and delete the
//      tokens Expo says are gone,
//   2. read candidates, decide with _shared/lapsePush.ts,
//   3. CLAIM the lapse (insert push_sends, unique per lapse) BEFORE sending, so
//      two overlapping runs can never both send. When Expo took nothing (a
//      blip), the claim is let go and the next run retries. When every phone
//      is dead, it stays (status failed): nothing to retry to. A failed
//      send does not start the 7-day cooldown (get_food_lapse_candidates).
//   4. send, record tickets, delete tokens reported dead on the spot.
// The workout reminder goes first (it has a time), with the same steps and the
// rules of _shared/workoutPush.ts. Its claim is one per local day. The evening
// food message (_shared/foodDayPush.ts) goes after that, also one per local day.
// Last, the weekend's open cardio goal (_shared/cardioPush.ts), one per week.

import { decideFoodLapse, lapseWords, pushTarget } from "../_shared/lapsePush.ts";
import { decideWorkout, type Session, weekLeft, type WorkoutFacts, workoutWords } from "../_shared/workoutPush.ts";
import { decideFoodDay, foodDayTarget, foodDayWords } from "../_shared/foodDayPush.ts";
import { type CardioFacts, cardioTarget, cardioWords, decideCardio } from "../_shared/cardioPush.ts";
import { deadTokens, type PushMessage, type PushResult } from "../_shared/expoPush.ts";

export type Candidate = {
  user_id: string;
  tz: string;
  today: string;
  hour: number;
  days: string[];
  last_push_at: string | null;
  tokens: string[];
};

export type Ticket = { token: string; ticket: string | null; error: string | null };

/** One row of get_workout_push_candidates. */
export type WorkoutCandidate = Omit<WorkoutFacts, "now"> & Session & { user_id: string; tokens: string[] };

/** One row of get_food_day_candidates: no food on today; `last` is their last food day. */
export type FoodDayCandidate = { user_id: string; today: string; last: string; tokens: string[] };

/** One row of get_cardio_push_candidates. */
export type CardioCandidate = CardioFacts & { user_id: string; tokens: string[] };

/** push_sends.kind: the food nudge, the evening food message, the workout reminder, the open cardio goal, or our own message (manual.ts). */
export type PushKind = "food_lapse" | "food_day" | "workout" | "cardio" | "manual";

export interface PushDb {
  candidates(now: string): Promise<Candidate[]>;
  workoutCandidates(now: string): Promise<WorkoutCandidate[]>;
  foodDayCandidates(now: string): Promise<FoodDayCandidate[]>;
  cardioCandidates(now: string): Promise<CardioCandidate[]>;
  /** Insert the push_sends row. false when this lapse already has one. */
  claim(userId: string, lapseKey: string, title: string, body: string, kind?: PushKind): Promise<boolean>;
  record(userId: string, lapseKey: string, tickets: Ticket[], status: "sent" | "failed", kind?: PushKind): Promise<void>;
  /** Delete claims still 'claimed' from before this moment (a run died mid-send). Returns how many. */
  releaseStaleClaims(before: string): Promise<number>;
  /** Delete the claim: Expo never took the push, so the next run may try again. */
  release(userId: string, lapseKey: string, kind?: PushKind): Promise<void>;
  deleteTokens(tokens: string[]): Promise<void>;
  /** Sends with tickets whose receipts are unread, sent between the two moments. */
  unreadReceipts(from: string, to: string): Promise<{ id: number; tickets: Ticket[] }[]>;
  markReceiptsRead(ids: number[]): Promise<void>;
}

export interface PushApi {
  send(messages: PushMessage[]): Promise<PushResult[]>;
  receipts(ids: string[]): Promise<Record<string, { status: string; error?: string }>>;
}

export type RunReport = {
  candidates: number;
  sent: number;
  skipped: Record<string, number>;
  workout: { candidates: number; sent: number; skipped: Record<string, number> };
  foodDay: { candidates: number; sent: number; skipped: Record<string, number> };
  cardio: { candidates: number; sent: number; skipped: Record<string, number> };
  deadTokens: number;
  receiptsRead: number;
  staleClaims: number;
};

const MIN = 60_000;

/** Send errors that can clear up by the next run. */
export function passes(error: string | undefined): boolean {
  return error === "request_failed" || error === "MessageRateExceeded" || !!error?.startsWith("send_threw");
}
/**
 * No new send starts after this long. The cron call times out at 55 s; one
 * send is a claim, an Expo call and a record. Who is left waits an hour (the
 * claim is unique per lapse, so nobody gets two).
 */
export const RUN_BUDGET_MS = 40_000;

type RunOpts = { dryRun?: boolean; clock?: () => number; budgetMs?: number };

export async function runPush(db: PushDb, api: PushApi, now: Date, opts: RunOpts = {}): Promise<RunReport> {
  const report: RunReport = { candidates: 0, sent: 0, skipped: {}, workout: { candidates: 0, sent: 0, skipped: {} }, foodDay: { candidates: 0, sent: 0, skipped: {} }, cardio: { candidates: 0, sent: 0, skipped: {} }, deadTokens: 0, receiptsRead: 0, staleClaims: 0 };
  const clock = opts.clock ?? Date.now;
  const started = clock(); // the budget covers the whole run, receipts too
  // A run that died between claim and record left 'claimed' rows. Every
  // finished send records within seconds, so a claim older than 15 min is
  // dead: let it go, so its lapse is sent now and holds no cooldown. Food only: a
  // workout reminder is never worth a second copy.
  if (!opts.dryRun) report.staleClaims = await db.releaseStaleClaims(new Date(now.getTime() - 15 * MIN).toISOString());
  const dead = new Set<string>();

  // 1. Receipts. A dry run changes nothing, so it reads none.
  const pending = opts.dryRun ? [] : await db.unreadReceipts(
    new Date(now.getTime() - 3 * 24 * 60 * MIN).toISOString(), // Expo keeps receipts a day; 3 days covers a skipped run
    new Date(now.getTime() - 15 * MIN).toISOString(),
  );
  const byTicket = new Map<string, string>();
  for (const p of pending) for (const t of p.tickets) if (t.ticket) byTicket.set(t.ticket, t.token);
  if (byTicket.size > 0) {
    const receipts = await api.receipts([...byTicket.keys()]);
    for (const [id, r] of Object.entries(receipts)) {
      if (r.error === "DeviceNotRegistered" && byTicket.has(id)) dead.add(byTicket.get(id)!);
      else if (r.status === "error") console.error(`drona-push receipt ${id}: ${r.error ?? "error"}`);
    }
    // Only rows whose every ticket came back are done; the rest wait a run.
    const done = pending.filter((p) => p.tickets.every((t) => !t.ticket || t.ticket in receipts)).map((p) => p.id);
    if (done.length) await db.markReceiptsRead(done);
    report.receiptsRead = done.length;
  } else if (pending.length) {
    await db.markReceiptsRead(pending.map((p) => p.id));
  }

  // 2-4. Decide, claim, send. Dead tokens are deleted even if the run breaks.
  try {
    await sendAll(db, api, now, opts, report, dead, started);
  } finally {
    // Never let the cleanup hide the error that broke the run.
    if (dead.size && !opts.dryRun) await db.deleteTokens([...dead]).catch((e) => console.error(`drona-push deleteTokens: ${e}`));
    report.deadTokens = dead.size;
  }
  return report;
}

type Tally = { sent: number; skipped: Record<string, number> };
type Outgoing = { userId: string; tokens: string[]; kind: PushKind; key: string; title: string; body: string; data: Record<string, unknown> };

async function sendAll(
  db: PushDb,
  api: PushApi,
  now: Date,
  opts: RunOpts,
  report: RunReport,
  dead: Set<string>,
  started: number,
): Promise<void> {
  const clock = opts.clock ?? Date.now;
  const budget = opts.budgetMs ?? RUN_BUDGET_MS;
  const iso = now.toISOString();
  const skip = (tally: Tally, why: string) => { tally.skipped[why] = (tally.skipped[why] ?? 0) + 1; };

  async function deliver(tally: Tally, p: Outgoing): Promise<void> {
    const tokens = p.tokens.filter((t) => !dead.has(t));
    if (tokens.length === 0) return skip(tally, "no_token");
    if (opts.dryRun) return skip(tally, "dry_run");
    if (clock() - started > budget) return skip(tally, "out_of_time");
    if (!(await db.claim(p.userId, p.key, p.title, p.body, p.kind))) return skip(tally, "already_sent");
    // One person's Expo error must not stop everyone after them. The claim
    // stays (status failed): a row left 'claimed' means the run died mid-send.
    let results: PushResult[];
    try {
      results = await api.send(tokens.map((to) => ({
        to, title: p.title, body: p.body, data: p.data, sound: "default", channelId: "default",
      })));
    } catch (e) {
      results = tokens.map((token) => ({ token, error: `send_threw: ${(e as Error).message}`.slice(0, 200) }));
    }
    for (const t of deadTokens(results)) dead.add(t);
    // No phone got it, and at least one failed for a reason that passes (the
    // request failed, threw, or hit Expo's rate limit): let the claim go and
    // retry on the next run. Lasting errors (bad credentials, too big) stay
    // failed, or they would retry forever. Dead phones are already in `dead`.
    if (results.every((r) => !r.ticketId) && results.some((r) => passes(r.error))) {
      await db.release(p.userId, p.key, p.kind);
      return skip(tally, "send_failed");
    }
    const tickets: Ticket[] = results.map((r) => ({ token: r.token, ticket: r.ticketId ?? null, error: r.error ?? null }));
    const ok = tickets.some((t) => t.ticket);
    await db.record(p.userId, p.key, tickets, ok ? "sent" : "failed", p.kind);
    if (ok) tally.sent++;
  }

  // The workout reminder. Its read failing must not stop the food nudge.
  let reminders: WorkoutCandidate[] = [];
  try {
    reminders = await db.workoutCandidates(iso);
  } catch (e) {
    console.error(`drona-push workout candidates: ${(e as Error).message}`);
    skip(report.workout, "read_failed");
  }
  report.workout.candidates = reminders.length;
  const reminded = new Set<string>();
  for (const c of reminders) {
    const d = decideWorkout({ ...c, now: iso });
    if (d !== "send" && d !== "first") { skip(report.workout, d); continue; }
    const words = workoutWords(c, d === "first", c.today, weekLeft(c) ? { goal: c.week_goal!, done: c.week_done! } : null);
    const before = report.workout.sent;
    await deliver(report.workout, {
      userId: c.user_id, tokens: c.tokens, kind: "workout", key: c.today, ...words,
      data: { type: "workout", screen: "today", key: c.today, first: d === "first" },
    });
    if (report.workout.sent > before) reminded.add(c.user_id);
  }

  const nudged = new Set<string>();
  const people = await db.candidates(iso);
  report.candidates = people.length;
  for (const c of people) {
    const d = decideFoodLapse({ today: c.today, hour: c.hour, days: c.days, lastPushAt: c.last_push_at, now: iso });
    if (!d.send || !d.lapseKey) { skip(report, d.reason); continue; }
    // Never two at once.
    if (reminded.has(c.user_id)) { skip(report, "daily_limit"); continue; }
    const before = report.sent;
    await deliver(report, {
      userId: c.user_id, tokens: c.tokens, kind: "food_lapse", key: d.lapseKey, ...lapseWords(c.user_id, d.lapseKey),
      data: { ...pushTarget(), key: d.lapseKey },
    });
    if (report.sent > before) nudged.add(c.user_id);
  }

  let evening: FoodDayCandidate[] = [];
  try {
    evening = await db.foodDayCandidates(iso);
  } catch (e) {
    console.error(`drona-push food day candidates: ${(e as Error).message}`);
    skip(report.foodDay, "read_failed");
  }
  report.foodDay.candidates = evening.length;
  for (const c of evening) {
    const d = decideFoodDay(c);
    if (d !== "send") { skip(report.foodDay, d); continue; }
    // Their workout reminder went out a moment ago: the next run, in 15 minutes.
    if (reminded.has(c.user_id)) { skip(report.foodDay, "just_reminded"); continue; }
    await deliver(report.foodDay, {
      userId: c.user_id, tokens: c.tokens, kind: "food_day", key: c.today, ...foodDayWords(c.today),
      data: { ...foodDayTarget(), key: c.today },
    });
  }

  let open: CardioCandidate[] = [];
  try {
    open = await db.cardioCandidates(iso);
  } catch (e) {
    console.error(`drona-push cardio candidates: ${(e as Error).message}`);
    skip(report.cardio, "read_failed");
  }
  report.cardio.candidates = open.length;
  for (const c of open) {
    const d = decideCardio(c);
    if (d !== "send") { skip(report.cardio, d); continue; }
    // SQL read the day's limit before this run sent anything.
    if (reminded.has(c.user_id) || nudged.has(c.user_id)) { skip(report.cardio, "daily_limit"); continue; }
    await deliver(report.cardio, {
      userId: c.user_id, tokens: c.tokens, kind: "cardio", key: c.week, ...cardioWords(c),
      data: { ...cardioTarget(), key: c.week },
    });
  }
}
