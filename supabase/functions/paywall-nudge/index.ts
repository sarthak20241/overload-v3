// paywall-nudge: one email to each new account still free about 30 minutes
// after sign-up. Half get 7 days of Pro, half get the 20% App Store codes
// (iPhone only; anyone else in that half gets the trial). Rules: plan.ts.
// Order of claim, grant and send: run.ts. Tables and the cron: migration
// 20261222130000_paywall_nudge.sql.
//
//   cron  pg_cron posts {"mode":"cron"} every 10 minutes with x-cron-secret,
//         checked against the database (paywall_nudge_cron_ok).
//   dry   same secret, {"mode":"dry"}: decides and reports who would get which
//         email, and writes and sends nothing.
//   test  same secret, {"mode":"test"}: sends one trial email and one coupon
//         email, subjects marked [Test], to the Reply-To address only (the
//         owner's own inbox). No Clerk, no grant, no rows written.
//
// Secrets and settings (Supabase -> Edge Functions -> Secrets):
//   RESEND_API_KEY            required to send
//   CLERK_SECRET_KEY          already set (session-refresh, delete-account use it)
//   The switch: private.runtime_config 'paywall_nudge_from' (an ISO time, read
//   through paywall_nudge_from()). No row = a cron run sends nothing. Nobody
//   who signed up before it is emailed. PAYWALL_NUDGE_FROM (env) is used only
//   when that row is missing.
//   PAYWALL_NUDGE_SENDER      default "Sarthak from Overload <sarthak@tryoverload.app>"
//   Reply-To: private.runtime_config 'paywall_nudge_reply_to' (through
//   paywall_nudge_reply_to()), else PAYWALL_NUDGE_REPLY_TO (env). Neither = no
//   Reply-To, and the "reply here" line is left out of both emails
//   (tryoverload.app does not receive mail).
//   PAYWALL_NUDGE_EXCLUDE     extra Clerk ids never emailed, comma separated
//   PAYWALL_NUDGE_MAX_PER_RUN default 20
//   PAYWALL_NUDGE_CODES_LAST_DAY  default 2027-01-31 (the codes' end at Apple).
//                             The coupon email shows this date, and after it
//                             the coupon half gets the trial.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { retried } from "../_shared/retried.ts";
import { type Config, DEFAULT_EXCLUDE, type Signup, type State } from "./plan.ts";
import { couponEmail, DEFAULT_CODES, trialEmail } from "./emails.ts";
import { type Deps, runNudge } from "./run.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const CLERK_SECRET_KEY = Deno.env.get("CLERK_SECRET_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM = Deno.env.get("PAYWALL_NUDGE_FROM") ?? "";
const SENDER = Deno.env.get("PAYWALL_NUDGE_SENDER") ?? "Sarthak from Overload <sarthak@tryoverload.app>";
const REPLY_TO_ENV = (Deno.env.get("PAYWALL_NUDGE_REPLY_TO") ?? "").trim();
const EXTRA_EXCLUDE = (Deno.env.get("PAYWALL_NUDGE_EXCLUDE") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const MAX_RAW = Number(Deno.env.get("PAYWALL_NUDGE_MAX_PER_RUN") ?? "20");
// 0 is a real setting (send nothing); only a missing or bad value means 20.
const MAX_PER_RUN = Number.isInteger(MAX_RAW) ? Math.max(0, Math.min(100, MAX_RAW)) : 20;
const CODES_LAST_DAY = Deno.env.get("PAYWALL_NUDGE_CODES_LAST_DAY") ?? DEFAULT_CODES.lastDay;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

interface ClerkUser {
  id: string;
  created_at: number;
  first_name: string | null;
  primary_email_address_id: string | null;
  email_addresses: { id: string; email_address: string; verification: { status: string } | null }[];
  external_accounts?: { provider?: string }[];
}

function toSignup(u: ClerkUser): Signup {
  const primary = u.email_addresses.find((e) => e.id === u.primary_email_address_id);
  const verified = primary?.verification?.status === "verified";
  return {
    id: u.id,
    createdAt: u.created_at,
    firstName: u.first_name,
    email: verified ? primary!.email_address : null,
    apple: (u.external_accounts ?? []).some((a) => (a.provider ?? "").includes("apple")),
  };
}

/** Newest first from Clerk, paging until a page reaches past `since`. */
async function clerkSignups(since: Date): Promise<Signup[]> {
  const out: Signup[] = [];
  const limit = 100;
  for (let offset = 0; offset < 1000; offset += limit) {
    const url = `https://api.clerk.com/v1/users?order_by=-created_at&limit=${limit}&offset=${offset}`;
    const r = await fetch(url, {
      headers: { Authorization: `Bearer ${CLERK_SECRET_KEY}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) throw new Error(`clerk list users: ${r.status}`);
    const page = (await r.json()) as ClerkUser[];
    out.push(...page.map(toSignup));
    if (page.length < limit || page[page.length - 1].created_at < since.getTime()) break;
  }
  return out.filter((s) => s.createdAt >= since.getTime());
}

async function resendSend(
  to: string,
  subject: string,
  text: string,
  variant: string,
  replyTo: string,
  idempotencyKey: string,
  campaign: string,
): Promise<{ id: string }> {
  const body: Record<string, unknown> = {
    from: SENDER,
    to: [to],
    subject,
    text,
    tags: [{ name: "campaign", value: campaign }, { name: "variant", value: variant }],
  };
  if (replyTo) body.reply_to = replyTo;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
      // One email per account, even if this request is retried.
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`resend ${r.status}: ${(out as { message?: string }).message ?? "send failed"}`);
  return { id: (out as { id: string }).id };
}

function realDeps(db: SupabaseClient, replyTo: string): Deps {
  return {
    signups: clerkSignups,
    async state(userIds) {
      const { data, error } = await retried(() => db.rpc("paywall_nudge_state", { p_user_ids: userIds }));
      if (error) throw new Error(`state: ${error.message}`);
      return (data ?? []) as State[];
    },
    async claim(row) {
      // Not retried: an insert is not idempotent. A retry after a lost reply
      // would hit our own row and read as "claimed elsewhere", which only
      // skips the email: the safe side.
      const { error } = await db.from("paywall_nudges").insert({ ...row, status: "claimed" });
      if (!error) return true;
      if ((error as { code?: string }).code === "23505") return false;
      throw new Error(`claim: ${error.message}`);
    },
    async grantTrial(userId) {
      const { data, error } = await db.rpc("grant_paywall_nudge_trial", { p_clerk_user_id: userId, p_days: 7 });
      if (error) throw new Error(`grant: ${error.message}`);
      return data ? new Date(data as string) : null;
    },
    send: (userId, to, subject, text, variant) =>
      resendSend(to, subject, text, variant, replyTo, `paywall-nudge/${userId}`, "paywall_nudge"),
    async record(userId, patch) {
      const { error } = await retried(() =>
        db.from("paywall_nudges")
          .update({ ...patch, ...(patch.status === "sent" ? { sent_at: new Date().toISOString() } : {}) })
          .eq("user_id", userId)
      );
      if (error) console.error(`paywall-nudge record ${userId}: ${error.message}`);
    },
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const body = await req.json().catch(() => ({})) as { mode?: string };
  const mode = body.mode === "dry" || body.mode === "cron" || body.mode === "test" ? body.mode : null;
  if (!mode) return json({ error: "mode must be cron, dry or test" }, 400);

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const secret = req.headers.get("x-cron-secret") ?? "";
  const { data: ok, error } = await retried(() => db.rpc("paywall_nudge_cron_ok", { p_secret: secret }));
  if (error) return json({ error: "secret check failed" }, 500);
  if (ok !== true) return json({ error: "unauthorized" }, 401);

  if (!CLERK_SECRET_KEY) return json({ error: "CLERK_SECRET_KEY is not set" }, 503);
  const { data: fromDb, error: fromErr } = await retried(() => db.rpc("paywall_nudge_from"));
  if (fromErr) return json({ error: "switch read failed" }, 500);
  const fromRaw = (fromDb as string | null) ?? FROM;
  const from = fromRaw ? new Date(fromRaw) : null;
  if (from && Number.isNaN(from.getTime())) return json({ error: "switch time is not a date" }, 500);
  const { data: replyDb, error: replyErr } = await retried(() => db.rpc("paywall_nudge_reply_to"));
  if (replyErr) return json({ error: "reply-to read failed" }, 500);
  // A row (even a blank one) wins over the env value; blank = no Reply-To.
  const replyTo = (replyDb === null || replyDb === undefined ? REPLY_TO_ENV : String(replyDb)).trim();
  if (mode === "cron") {
    // The switch: no start time, no sends.
    if (!from) return json({ off: true, reason: "paywall_nudge_from is not set" });
    if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY is not set" }, 503);
  }

  const lastDay = new Date(`${CODES_LAST_DAY}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(CODES_LAST_DAY) || Number.isNaN(lastDay.getTime()) ||
    lastDay.toISOString().slice(0, 10) !== CODES_LAST_DAY
  ) {
    return json({ error: "PAYWALL_NUDGE_CODES_LAST_DAY must be YYYY-MM-DD" }, 500);
  }
  if (mode === "test") {
    // Only ever the owner's own inbox: the configured Reply-To address.
    if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY is not set" }, 503);
    if (!replyTo) return json({ error: "no Reply-To address to send the test to" }, 400);
    const codes = { ...DEFAULT_CODES, lastDay: CODES_LAST_DAY };
    const emails = {
      trial: trialEmail({
        firstName: "Sarthak",
        proUntil: new Date(Date.now() + 7 * 86_400_000),
        timeZone: null,
        canReply: true,
      }),
      coupon: couponEmail({ firstName: "Sarthak", codes, canReply: true }),
    };
    const stamp = new Date().toISOString().slice(0, 16);
    const sent: Record<string, string> = {};
    try {
      for (const [variant, e] of Object.entries(emails)) {
        const { id } = await resendSend(
          replyTo,
          `[Test] ${e.subject}`,
          e.text,
          variant,
          replyTo,
          `paywall-nudge-test/${variant}/${stamp}`,
          "paywall_nudge_test",
        );
        sent[variant] = id;
      }
    } catch (err) {
      console.error(`paywall-nudge test failed: ${err instanceof Error ? err.message : String(err)}`);
      return json({ error: "test send failed", detail: err instanceof Error ? err.message : String(err), sent }, 502);
    }
    return json({ mode: "test", sent });
  }
  const cfg: Config = {
    // A dry run before the switch is on shows everyone in the window.
    from: from ?? new Date(0),
    exclude: new Set([...DEFAULT_EXCLUDE, ...EXTRA_EXCLUDE]),
    couponLastDay: CODES_LAST_DAY,
  };
  try {
    const report = await runNudge(realDeps(db, replyTo), {
      now: new Date(),
      clock: Date.now,
      cfg,
      codes: { ...DEFAULT_CODES, lastDay: CODES_LAST_DAY },
      canReply: !!replyTo,
      dry: mode === "dry",
      maxSends: MAX_PER_RUN,
    });
    console.log(`paywall-nudge ${mode}: ${JSON.stringify({ ...report, rows: undefined })}`);
    // Whether the settings a real run needs are readable (never their values).
    return json({
      ...report,
      setup: { resend_key_set: !!RESEND_API_KEY, reply_to_set: !!replyTo, switched_on_from: from?.toISOString() ?? null },
    });
  } catch (err) {
    console.error(`paywall-nudge ${mode} failed: ${err instanceof Error ? err.message : String(err)}`);
    return json({ error: "run failed" }, 500);
  }
});
