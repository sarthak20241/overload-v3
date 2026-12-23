// drona-push: Drona's server push. Three automatic kinds: the workout reminder at
// the time a person picked (_shared/workoutPush.ts), the "food logging went
// quiet" nudge (_shared/lapsePush.ts) and "nothing logged today" in the evening
// (_shared/foodDayPush.ts). run.ts is the run. What each person
// wants, and the limits: push_prefs and push_blocks (20261214100000).
//
//   cron  pg_cron posts {"mode":"cron"} every 15 minutes with x-cron-secret, checked
//         against the database (drona_push_cron_ok, 20261120120100).
//   dry   same secret, {"mode":"dry"}: a dry run of all. Decides and
//         reports, and changes nothing (no claim, no send, no receipt read, no
//         token deleted).
//
//   send  same secret: our own message (manual.ts). Body:
//         {"mode":"send","campaign":"nov-checkin","title":"...","body":"...",
//          "user_ids":["user_..."] | "all":true, "screen":"home"|"nutrition"|"connect",
//          "respect_quiet_hours":true, "include_locked":false, "ignore_limits":false, "dry_run":false}
//         One copy per person per campaign: run it again later (same campaign)
//         to reach the people quiet hours skipped.
//
// Sends through Expo (_shared/expoPush.ts). EXPO_ACCESS_TOKEN is optional: set
// it only if the Expo project turns on "enhanced push security".
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { readReceipts, sendExpoPush } from "../_shared/expoPush.ts";
import { EVENING_FROM_HOUR, EVENING_UNTIL_HOUR } from "../_shared/foodDayPush.ts";
import { CARDIO_FROM_HOUR, CARDIO_UNTIL_HOUR } from "../_shared/cardioPush.ts";
import { SEND_FROM_HOUR, SEND_UNTIL_HOUR } from "../_shared/lapsePush.ts";
import { retried } from "../_shared/retried.ts";
import { type Candidate, type CardioCandidate, type FoodDayCandidate, type PushApi, type PushDb, runPush, type Ticket, type WorkoutCandidate } from "./run.ts";
import { type ManualDb, parseSendRequest, runManualSend, type Target } from "./manual.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN") ?? undefined;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function realDb(db: SupabaseClient): PushDb {
  return {
    async candidates(now) {
      const { data, error } = await retried(() => db.rpc("get_food_lapse_candidates", { p_now: now, p_from_hour: SEND_FROM_HOUR, p_until_hour: SEND_UNTIL_HOUR }));
      if (error) throw new Error(`candidates: ${error.message}`);
      return (data ?? []) as Candidate[];
    },
    async workoutCandidates(now) {
      const { data, error } = await retried(() => db.rpc("get_workout_push_candidates", { p_now: now }));
      if (error) throw new Error(error.message);
      const people = (data ?? []) as WorkoutCandidate[];
      if (people.length === 0) return people;
      // Which of these sessions was up on an earlier day (daily-suggestion marks
      // the pick). By name: a day of its own set since then has other words.
      // A failed read only means the normal words.
      const open = new Set<string>();
      const days = [...new Set(people.map((p) => p.today))];
      // The ids go in the URL, so 100 at a time.
      for (let i = 0; i < people.length; i += 100) {
        const ids = people.slice(i, i + 100).map((p) => p.user_id);
        const { data: picks, error: picksErr } = await retried(() =>
          db.from("daily_suggestions").select("user_id, day, name:recommendation_snapshot->>name")
            .in("user_id", ids).in("day", days)
            .eq("recommendation_snapshot->>still_open", "true")
        );
        if (picksErr) console.error(`drona-push still open: ${picksErr.message}`);
        for (const r of (picks ?? []) as { user_id: string; day: string; name: string | null }[]) open.add(`${r.user_id}|${r.day}|${r.name?.trim()}`);
      }
      const marked = people.map((p) => ({ ...p, still_open: open.has(`${p.user_id}|${p.today}|${p.session.trim()}`) }));
      const missed = open.size - marked.filter((p) => p.still_open).length;
      if (missed > 0) console.log(`drona-push still open: ${missed} of ${open.size} have another session name now, normal words`);
      return marked;
    },
    async foodDayCandidates(now) {
      const { data, error } = await retried(() => db.rpc("get_food_day_candidates", { p_now: now, p_from_hour: EVENING_FROM_HOUR, p_until_hour: EVENING_UNTIL_HOUR }));
      if (error) throw new Error(error.message);
      return (data ?? []) as FoodDayCandidate[];
    },
    async cardioCandidates(now) {
      const { data, error } = await retried(() => db.rpc("get_cardio_push_candidates", { p_now: now, p_from_hour: CARDIO_FROM_HOUR, p_until_hour: CARDIO_UNTIL_HOUR }));
      if (error) throw new Error(error.message);
      return (data ?? []) as CardioCandidate[];
    },
    async claim(userId, lapseKey, title, body, kind = "food_lapse") {
      // Not retried: an insert is not idempotent. A retry after a lost reply
      // would hit our own row (23505) and read as "already sent".
      const { error } = await db.from("push_sends")
        .insert({ user_id: userId, kind, lapse_key: lapseKey, title, body });
      if (!error) return true;
      if ((error as { code?: string }).code === "23505") return false;
      throw new Error(`claim: ${error.message}`);
    },
    async record(userId, lapseKey, tickets, status, kind = "food_lapse") {
      const { error } = await retried(() =>
        db.from("push_sends").update({ tickets, status })
          .eq("user_id", userId).eq("kind", kind).eq("lapse_key", lapseKey)
      );
      if (error) console.error(`drona-push record ${userId}: ${error.message}`);
    },
    async releaseStaleClaims(before) {
      const { data, error } = await retried(() =>
        // food_lapse only: a manual claim left by a dead send stays, so a re-run
        // of that campaign never risks a second copy.
        db.from("push_sends").delete().eq("kind", "food_lapse").eq("status", "claimed").lt("sent_at", before).select("id")
      );
      if (error) console.error(`drona-push releaseStaleClaims: ${error.message}`);
      return data?.length ?? 0;
    },
    async release(userId, lapseKey, kind = "food_lapse") {
      const { error } = await retried(() =>
        db.from("push_sends").delete()
          .eq("user_id", userId).eq("kind", kind).eq("lapse_key", lapseKey).eq("status", "claimed")
      );
      if (error) console.error(`drona-push release ${userId}: ${error.message}`);
    },
    async deleteTokens(tokens) {
      const { error } = await retried(() => db.from("push_tokens").delete().in("token", tokens));
      if (error) console.error(`drona-push deleteTokens: ${error.message}`);
    },
    async unreadReceipts(from, to) {
      const { data, error } = await retried(() =>
        db.from("push_sends").select("id, tickets").eq("status", "sent").is("receipt_checked_at", null)
          .gte("sent_at", from).lte("sent_at", to).order("sent_at", { ascending: true }).limit(1000)
      );
      if (error) console.error(`drona-push unreadReceipts: ${error.message}`);
      return (data ?? []) as { id: number; tickets: Ticket[] }[];
    },
    async markReceiptsRead(ids) {
      const { error } = await retried(() =>
        db.from("push_sends").update({ receipt_checked_at: new Date().toISOString() }).in("id", ids)
      );
      if (error) console.error(`drona-push markReceiptsRead: ${error.message}`);
    },
  };
}

function manualDb(db: SupabaseClient, base: PushDb): ManualDb {
  return {
    claim: base.claim, record: base.record, release: base.release, deleteTokens: base.deleteTokens,
    async alreadySent(campaign) {
      // Paged: PostgREST caps one read at 1000 rows.
      const out: string[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await retried(() =>
          db.from("push_sends").select("user_id").eq("kind", "manual").eq("lapse_key", campaign)
            .order("id", { ascending: true }).range(from, from + 999)
        );
        if (error) throw new Error(`alreadySent: ${error.message}`);
        out.push(...(data ?? []).map((r: { user_id: string }) => r.user_id));
        if (!data || data.length < 1000) break;
      }
      return out;
    },
    async targets(userIds) {
      const { data, error } = await retried(() =>
        db.rpc("get_push_targets", { p_user_ids: userIds, p_now: new Date().toISOString() })
      );
      if (error) throw new Error(`targets: ${error.message}`);
      return (data ?? []) as Target[];
    },
  };
}

const api: PushApi = {
  send: (messages) => sendExpoPush(messages, { accessToken: EXPO_ACCESS_TOKEN }),
  receipts: (ids) => readReceipts(ids, { accessToken: EXPO_ACCESS_TOKEN }),
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const body = await req.json().catch(() => ({})) as { mode?: string } & Record<string, unknown>;
  if (body.mode !== "cron" && body.mode !== "dry" && body.mode !== "send") {
    return json({ error: "mode must be cron, dry or send" }, 400);
  }

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const secret = req.headers.get("x-cron-secret") ?? "";
  const { data: ok, error } = await retried(() => db.rpc("drona_push_cron_ok", { p_secret: secret }));
  if (error) return json({ error: "secret check failed" }, 500);
  if (ok !== true) return json({ error: "unauthorized" }, 401);

  if (body.mode === "send") {
    const parsed = parseSendRequest(body);
    if ("error" in parsed) return json({ error: parsed.error }, 400);
    try {
      const report = await runManualSend(manualDb(db, realDb(db)), api, parsed.req);
      return json({ ok: true, mode: "send", dry_run: parsed.req.dryRun, ...report });
    } catch (e) {
      return json({ error: (e as Error).message }, 500);
    }
  }

  try {
    const report = await runPush(realDb(db), api, new Date(), { dryRun: body.mode === "dry" });
    return json({ ok: true, mode: body.mode, ...report });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
