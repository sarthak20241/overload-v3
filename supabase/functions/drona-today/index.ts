// drona-today: Drona plans the week, and changes a day only when something is
// new (.planning/today-daily-plan.md). Only for people in drona_today_people.
//
//   cron  pg_cron posts {"mode":"cron"} every 15 minutes with x-cron-secret,
//         checked against the database (drona_today_cron_ok, 20261213180000).
//         One step per person per run (run.ts), from 03:00 to 10:00 their time.
//   run   same secret, {"mode":"run","user_id":"user_..."}: one step now, at any
//         hour, for one person on the list. For a check by hand.
//
// DRONA_TODAY=off stops it. Deploy with verify_jwt = false (config.toml).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { retried } from "../_shared/retried.ts";
import { SONNET_MODEL } from "../_shared/sonnet.ts";
import { readBrief } from "../_shared/todayBriefRead.ts";
import { isTimeZone, wallClock } from "../_shared/wallClock.ts";
import type { EngineExercise } from "../_shared/weekPlan.ts";
import { type DayRow, type Person, type Step, stepFor, type Store, type WeekRow } from "./run.ts";
import { installClaudeBackup } from "../_shared/claudeBackup.ts";

// Gemini answers when Claude is down (CLAUDE_BACKUP=off stops it). Before any call.
installClaudeBackup("drona-today");

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
/** People at the same time. */
const CONCURRENCY = 4;
/** No new people after this: a week plan takes up to two minutes, the runtime allows 150 s. */
const BUDGET_MS = 20_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Any = any;

/** supabase-js answers { error } and does not throw: a half read must never make a plan. */
async function must(what: string, q: () => PromiseLike<{ data: Any; error: { message: string } | null }>): Promise<Any> {
  const { data, error } = await retried(q);
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

function storeFor(db: SupabaseClient, userId: string, now: Date): Store {
  let brief: ReturnType<typeof readBrief> | null = null;
  return {
    brief: () => (brief ??= readBrief(db, userId, now)),
    async catalog() {
      const out: EngineExercise[] = [];
      // The equipment labels (migration 20261221100000); a database without them hides nothing.
      const plain = "id, name, muscle_group, target_muscle, swap_pattern, category, metric_type";
      let cols = `${plain}, equipment`;
      for (let at = 0; ; at += 1000) {
        const data = await must("exercises", async () => {
          const read = () => db.from("exercises").select(cols)
            .or(`created_by.is.null,created_by.eq.${userId}`).order("id").range(at, at + 999);
          const res = await read();
          if (res.error?.code !== "42703" || cols === plain) return res;
          cols = plain;
          return await read();
        });
        out.push(...data);
        if (data.length < 1000) return out;
      }
    },
    week: () => must("week", () => db.from("drona_week_plans").select("id, program, plan").eq("user_id", userId).order("id", { ascending: false }).limit(1).maybeSingle()) as Promise<WeekRow | null>,
    days: (weekId) => must("days", () => db.from("drona_day_plans").select("day, week_id, shown_at, plan").eq("user_id", userId).eq("week_id", weekId)) as Promise<DayRow[]>,
    today: (day) => must("today", () => db.from("drona_day_plans").select("day, week_id, shown_at, plan").eq("user_id", userId).eq("day", day).maybeSingle()) as Promise<DayRow | null>,
    tried: async (day, tries) => { await must("tries", () => db.from("drona_today_people").update({ tried_on: day, tries }).eq("user_id", userId)); },
    async saveWeek(week, program, trace) {
      // Not retried: a second insert after a lost reply would be a second week.
      const { error } = await db.from("drona_week_plans").insert({ user_id: userId, made_on: week.made_on, ends_on: week.ends_on, program, plan: week, trace });
      if (error) throw new Error(`save week: ${error.message}`);
    },
    async saveDay(weekId, plan, trace) {
      const data = await must("save day", () =>
        db.from("drona_day_plans").upsert({ user_id: userId, day: plan.day, week_id: weekId, plan, trace }, { onConflict: "user_id,day", ignoreDuplicates: true }).select("day"));
      return (data ?? []).length > 0;
    },
    async show(row, next) {
      const wrote = await must("card", () =>
        db.from("planned_days").upsert({ user_id: userId, ...row, source: "drona" }, { onConflict: "user_id,day", ignoreDuplicates: true }).select("day"));
      // A rest day is read from the saved pick. No pick yet: the app makes one, and it reads planned_days.
      if ((wrote ?? []).length > 0 && row.kind === "rest" && next) {
        await must("rest pick", () =>
          db.from("daily_suggestions").update({ kind: "rest", routine_id: next.routine_id, resumes_on: next.day, scheduled: true, updated_at: new Date().toISOString() })
            .eq("user_id", userId).eq("day", row.day));
      }
    },
    shown: async (day) => { await must("shown", () => db.from("drona_day_plans").update({ shown_at: new Date().toISOString() }).eq("user_id", userId).eq("day", day)); },
  };
}

async function onePerson(db: SupabaseClient, person: Person, tz: string | null, now: Date, anyHour: boolean): Promise<Step | "failed"> {
  const logs: PromiseLike<unknown>[] = [];
  try {
    const wall = wallClock(now, isTimeZone(tz) ? tz : "UTC")!;
    return await stepFor(person, storeFor(db, person.user_id, now), {
      anthropicKey: ANTHROPIC_API_KEY,
      timeoutMs: 70_000,
      logFaults: (step, faults) => console.log(`[drona-today] ${step} sent back, ${faults.length} faults`),
      logUsage: (u) => {
        logs.push(db.rpc("log_token_usage", {
          p_pipeline: "drona_today", p_provider: "anthropic", p_model: SONNET_MODEL, p_input_tokens: u.input_tokens, p_output_tokens: u.output_tokens,
          p_cache_read_tokens: u.cache_read, p_cache_creation_tokens: u.cache_write, p_metadata: { step: u.step, user_id: person.user_id },
          p_latency_ms: u.latency_ms, p_status: u.status, p_error_message: u.error ?? null,
        }));
      },
    }, { day: wall.slice(0, 10), hour: Number(wall.slice(11, 13)) }, anyHour);
  } catch (e) {
    console.error(`[drona-today] ${person.user_id.slice(0, 12)}: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    return "failed";
  } finally {
    // Settled before the response: the isolate may stop once it is sent.
    await Promise.allSettled(logs);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: ok, error } = await retried(() => db.rpc("drona_today_cron_ok", { p_secret: req.headers.get("x-cron-secret") ?? "" }));
  if (error) {
    console.error("[drona-today] secret check failed:", error.message);
    return json({ error: "Service unavailable" }, 503);
  }
  if (ok !== true) return json({ error: "Unauthorized" }, 401);
  if (Deno.env.get("DRONA_TODAY") === "off") return json({ skipped: "DRONA_TODAY=off" });
  if (!ANTHROPIC_API_KEY) return json({ error: "ANTHROPIC_API_KEY missing" }, 503);

  const body = await req.json().catch(() => ({}));
  const one = body.mode === "run";
  if (!one && body.mode !== "cron") return json({ error: "mode must be cron or run" }, 400);
  if (one && typeof body.user_id !== "string") return json({ error: "user_id missing" }, 400);

  const started = Date.now();
  const now = new Date(started);
  let people: (Person & { user_profiles: { timezone: string | null } | null })[];
  try {
    people = await must("people", () => {
      const q = db.from("drona_today_people").select("user_id, mode, tried_on, tries, user_profiles!inner(timezone)")
        .eq("user_profiles.grant_pro_pending_app_open", false).order("user_id").limit(1000);
      return one ? q.eq("user_id", body.user_id) : q;
    });
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
  const tally: Record<string, number> = {};
  for (let i = 0; i < people.length; i += CONCURRENCY) {
    if (Date.now() - started > BUDGET_MS) { tally.left = people.length - i; break; }
    const steps = await Promise.all(people.slice(i, i + CONCURRENCY).map((p) => onePerson(db, p, p.user_profiles?.timezone ?? null, now, one)));
    for (const s of steps) tally[s] = (tally[s] ?? 0) + 1;
  }
  return json({ people: people.length, ...tally });
});
