// daily-suggestion: each user's TODAY pick, made at their local 00:00.
//
// Two callers:
//   cron  pg_cron posts {"mode":"cron"} every 15 minutes with x-cron-secret,
//         checked against the database (daily_suggestion_cron_ok, 0117).
//         Every real time zone's midnight lands on a quarter hour, so each user
//         whose day just began gets a row within that run. A missed run heals
//         on the next: any user with no row for their current day is filled.
//   app   the app posts {"mode":"app","tz":"Asia/Kolkata"} with its Clerk JWT
//         when it finds no row for today, or a row made from stale data (a new
//         program, a split just built, a workout that synced late). It also
//         keeps user_profiles.timezone current, which is what cron runs on.
//   plan  the app posts {"mode":"plan","tz":...,"changes":[...]} with its
//         Clerk JWT when the user taps a schedule card Drona made in chat
//         ("make today Pull", "move it to tomorrow", "3 sets of bench today",
//         "a hotel gym workout for Friday"). Each change is checked
//         (../_shared/plannedDays.ts), written to planned_days, and today's
//         pick is made again at once, so the TODAY card shows it right away.
//
// Rules live in ../_shared (the same files the app runs offline).
// Deploy with verify_jwt = false (config.toml): Clerk JWTs are verified here.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
import { buildSuggestion, type SuggestionProgram, type SuggestionRow } from "../_shared/dailySuggestion.ts";
import { isTimeZone, wallClock } from "../_shared/wallClock.ts";
import { addDaysISO, cleanPlanChanges, fillMuscles, missingMuscle, type MuscleRow, PLAN_DAYS_AHEAD, type PlannedDay, REST_DAYS_BACK } from "../_shared/plannedDays.ts";
import { type ProfileReader, readCronDays } from "../_shared/cronUsers.ts";
import { retried } from "../_shared/retried.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLERK_ISSUER = Deno.env.get("CLERK_ISSUER");
if (!CLERK_ISSUER) {
  throw new Error("CLERK_ISSUER env var is required (see ai-coach/index.ts).");
}

/** How far back workouts are read. Covers the longest phase the rest rule counts. */
const WORKOUT_WINDOW_DAYS = 200;
/** Saved picks older than this are deleted by the cron run. */
const KEEP_DAYS = 30;
const CRON_CONCURRENCY = 4;
const USER_PAGE = 1000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });

const JWKS = createRemoteJWKSet(new URL(`${CLERK_ISSUER}/.well-known/jwks.json`));
async function clerkUserId(authHeader: string | null): Promise<string | null> {
  if (!authHeader?.startsWith("Bearer ")) return null;
  try {
    const { payload } = await jwtVerify(authHeader.slice(7), JWKS, { issuer: CLERK_ISSUER });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

const admin = () =>
  createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

/** Read one user's inputs, build the pick for their current day, and save it. */
async function generate(
  db: SupabaseClient,
  userId: string,
  timeZone: string,
  now: Date,
  source: "cron" | "app",
): Promise<{ row: SuggestionRow | null; saved: boolean; error?: string }> {
  const since = new Date(now.getTime() - WORKOUT_WINDOW_DAYS * 86_400_000).toISOString();
  // Days planned by hand. Read fail-soft: before the planned_days migration
  // (or on any error) the pick is the rotation's, exactly as before. A day
  // either side of UTC's covers every zone's "today". The days before it: a
  // rest set by hand keeps that day's workout for the next session.
  const plannedRead = retried(() => db.from("planned_days").select("day, kind, routine_id, workout, source").eq("user_id", userId)
    .gte("day", new Date(now.getTime() - (REST_DAYS_BACK + 1) * 86_400_000).toISOString().slice(0, 10))
    .lte("day", new Date(now.getTime() + (PLAN_DAYS_AHEAD + 2) * 86_400_000).toISOString().slice(0, 10)))
    .then((r) => (r.error ? [] : (r.data ?? []) as PlannedDay[]), () => [] as PlannedDay[]);
  const [routinesRes, workoutsRes, programRes] = await Promise.all([
    retried(() => db.from("routines")
      .select("id, name, created_at, program_phase_id, routine_exercises(order, sets, reps_min, reps_max, target_duration_seconds, target_distance_m, exercises(name, muscle_group, target_muscle, metric_type))").eq("user_id", userId)
      // Newest first, as the dashboard reads them: with no split, ties go to
      // the list's order, so an unordered read picked another routine.
      .order("created_at", { ascending: false })),
    retried(() => db.from("workouts")
      .select("name, routine_id, started_at, finished_at, created_at, workout_sets(completed, set_type, order, weight_kg, reps, duration_seconds, distance_m, exercises(name, muscle_group, target_muscle, metric_type))")
      .eq("user_id", userId).gte("started_at", since)),
    retried(() => db.from("coach_programs").select("id, start_date").eq("user_id", userId).eq("status", "active").maybeSingle()),
  ]);
  // supabase-js resolves with { error } rather than throwing: never build a
  // pick from a half-read, it would be saved and held all day.
  const readErr = routinesRes.error ?? workoutsRes.error ?? programRes.error;
  if (readErr) return { row: null, saved: false, error: readErr.message };

  let program: SuggestionProgram | null = null;
  if (programRes.data) {
    const programId = programRes.data.id;
    const phasesRes = await retried(() => db.from("coach_program_phases")
      .select("id, duration_weeks, start_offset_weeks, training_block")
      .eq("program_id", programId).order("seq", { ascending: true }));
    if (phasesRes.error) return { row: null, saved: false, error: phasesRes.error.message };
    program = { id: programRes.data.id, start_date: String(programRes.data.start_date), phases: phasesRes.data ?? [] };
  }

  const built = buildSuggestion({
    routines: routinesRes.data ?? [],
    workouts: workoutsRes.data ?? [],
    program,
    timeZone,
    now,
    planned: await plannedRead,
  });
  if (!built) return { row: null, saved: false, error: "unknown time zone" };
  const { snapshot, ...row } = built;

  const { error: upErr } = await retried(() => db.from("daily_suggestions").upsert(
    { user_id: userId, ...row, source, recommendation_snapshot: snapshot, updated_at: new Date().toISOString() },
    { onConflict: "user_id,day" },
  ));
  return { row, saved: !upErr, error: upErr?.message };
}

async function runCron(): Promise<Response> {
  const db = admin();
  const now = new Date();
  // The prune touches only days long past, so it runs beside the reads instead
  // of adding one more round trip (and its retries) to the end of every run.
  const cutoff = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const prune = retried(() => db.from("daily_suggestions").delete().lt("day", cutoff));
  const historyPrune = retried(() => db.from("today_recommendation_history").delete().lt("day", cutoff));

  try {
    // Prepare picks in each eligible account’s zone (UTC if missing).
    const read = await readCronDays(db as unknown as ProfileReader, now, USER_PAGE);
    if ("error" in read) return json({ error: read.error, stage: "users" }, 500);
    const todays = read.users;

    // Who already has a pick for their current day (made by the app, or an earlier run).
    const days = [...new Set(todays.map((t) => t.day))];
    const have = new Set<string>();
    if (days.length > 0) {
      for (let from = 0; ; from += USER_PAGE) {
        const { data: rows, error: rowsErr } = await retried(() => db.from("daily_suggestions").select("user_id, day")
          .in("day", days).order("user_id", { ascending: true }).range(from, from + USER_PAGE - 1));
        if (rowsErr) return json({ error: rowsErr.message, stage: "existing" }, 500);
        for (const r of rows ?? []) have.add(`${r.user_id}|${r.day}`);
        if (!rows || rows.length < USER_PAGE) break;
      }
    }
    const due = todays.filter((t) => !have.has(`${t.userId}|${t.day}`));

    let saved = 0;
    const failures: string[] = [];
    for (let i = 0; i < due.length; i += CRON_CONCURRENCY) {
      const batch = due.slice(i, i + CRON_CONCURRENCY);
      const results = await Promise.all(batch.map((t) => generate(db, t.userId, t.tz, now, "cron")));
      results.forEach((r, j) => {
        if (r.saved) saved += 1;
        else failures.push(`${batch[j].userId.slice(0, 12)}: ${r.error ?? "not saved"}`);
      });
    }

    return json({ users: todays.length, due: due.length, saved, failures: failures.slice(0, 20) });
  } finally {
    // Settled on every path, the early failures too: the runtime may stop the
    // worker once the response is out, and an abandoned delete may never land.
    const [pruned, historyPruned] = await Promise.all([prune, historyPrune]);
    if (historyPruned.error) console.error("[daily-suggestion] history prune failed:", historyPruned.error.code);
    if (pruned.error) console.error("[daily-suggestion] prune failed:", pruned.error.message);
  }
}

async function runApp(req: Request, body: Record<string, unknown>): Promise<Response> {
  const userId = await clerkUserId(req.headers.get("Authorization"));
  if (!userId) return json({ error: "Unauthorized" }, 401);
  const tz = body.tz;
  if (!isTimeZone(tz)) return json({ error: "tz must be an IANA time zone" }, 400);

  const db = admin();
  // Keep the zone current: it is what the midnight run uses. No-op when unchanged.
  await db.from("user_profiles").update({ timezone: tz }).eq("clerk_user_id", userId).neq("timezone", tz);
  await db.from("user_profiles").update({ timezone: tz }).eq("clerk_user_id", userId).is("timezone", null);

  // Older app builds also prove a foreground visit when Home asks for a pick.
  // Keep this independent of suggestion generation and its cache.
  const now = new Date();
  const seenAt = now.toISOString();
  const [result, opened] = await Promise.all([
    generate(db, userId, tz, now, "app"),
    retried(() => db.from("user_profiles").update({ grant_pro_opened_at: seenAt })
      .eq("clerk_user_id", userId).eq("grant_pro_pending_app_open", true).lt("tier_started_at", seenAt)),
  ]);
  if (opened.error) console.warn("[daily-suggestion] could not record app open:", opened.error.code);
  if (!result.row) return json({ error: result.error ?? "could not build" }, 500);
  // A pick that failed to SAVE (e.g. no profile row yet) is still returned: the
  // card shows it now and the next open tries again.
  return json({ suggestion: result.row, saved: result.saved });
}

/** The user's planned days from `today` on, with routine names, for the app and Drona. */
async function upcomingPlan(db: SupabaseClient, userId: string, today: string) {
  const { data, error } = await db.from("planned_days").select("day, kind, routine_id, workout, routines(name)")
    .eq("user_id", userId).gte("day", today).order("day", { ascending: true }).limit(60);
  if (error) return null;
  // deno-lint-ignore no-explicit-any
  return (data ?? []).map((r: any) => ({
    day: r.day, kind: r.kind, routine_id: r.routine_id, workout: r.workout ?? null,
    routine_name: (Array.isArray(r.routines) ? r.routines[0]?.name : r.routines?.name) ?? null,
  }));
}

/** The catalog and the person's own exercises, for fillMuscles. A failed read
 *  gives what was read so far: a day saved with no muscle beats no day. */
async function muscleRows(db: SupabaseClient, userId: string): Promise<MuscleRow[]> {
  const out: MuscleRow[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await retried(() => db.from("exercises").select("name, muscle_group, category, created_by")
      .or(`created_by.is.null,created_by.eq.${userId}`).order("id").range(at, at + 999));
    if (error) console.error("[daily-suggestion] exercises read failed:", error.message);
    out.push(...((data ?? []) as MuscleRow[]));
    if (error || !data || data.length < 1000) return out;
  }
}

/**
 * Mode "plan": the user tapped Drona's schedule card. Check every change,
 * write them, then make today's pick again so the card can show it now. Every
 * change is checked before any is written: one bad day refuses the whole card.
 */
async function runPlan(req: Request, body: Record<string, unknown>): Promise<Response> {
  const userId = await clerkUserId(req.headers.get("Authorization"));
  if (!userId) return json({ error: "Unauthorized" }, 401);
  const tz = body.tz;
  if (!isTimeZone(tz)) return json({ error: "tz must be an IANA time zone" }, 400);
  const now = new Date();
  const today = wallClock(now, tz)?.slice(0, 10);
  if (!today) return json({ error: "unknown time zone" }, 400);

  const db = admin();
  const { data: own, error: ownErr } = await retried(() => db.from("routines").select("id").eq("user_id", userId));
  if (ownErr) return json({ error: ownErr.message }, 500);
  const cleaned = cleanPlanChanges(body.changes, today, new Set((own ?? []).map((r: { id: string }) => r.id)));
  if ("error" in cleaned) return json({ error: cleaned.error }, 400);

  // Drona may leave an exercise's muscle out. Read the list only then.
  if (cleaned.changes.some((c) => c.action === "workout" && missingMuscle(c.workout))) {
    const rows = await muscleRows(db, userId);
    for (const c of cleaned.changes) if (c.action === "workout") c.workout = fillMuscles(c.workout, rows);
  }

  const stamp = new Date().toISOString();
  const upserts = cleaned.changes.flatMap((c) =>
    c.action === "clear" ? [] : [{
      user_id: userId,
      day: c.day,
      kind: c.action === "rest" ? "rest" : "session",
      routine_id: c.action === "session" || c.action === "workout" ? c.routine_id : null,
      // A plain session or a rest clears any workout set for that day before.
      workout: c.action === "workout" ? c.workout : null,
      source: "coach",
      updated_at: stamp,
    }]
  );
  const clears = cleaned.changes.filter((c) => c.action === "clear").map((c) => c.day);
  // Two writes, not one transaction. A failure between them leaves part of
  // the card saved; the app says so and a second tap sets the same days again.
  if (upserts.length > 0) {
    const { error } = await retried(() => db.from("planned_days").upsert(upserts, { onConflict: "user_id,day" }));
    // The table is not there yet (function deployed before the migration):
    // 42P01 from Postgres, PGRST205 from PostgREST's schema cache.
    const missing = error?.code === "42P01" || error?.code === "PGRST205";
    if (error) return json({ error: missing ? "Planning days is not available yet." : error.message }, missing ? 503 : 500);
  }
  if (clears.length > 0) {
    const { error } = await retried(() => db.from("planned_days").delete().eq("user_id", userId).in("day", clears));
    if (error) return json({ error: error.message }, 500);
  }

  // Today's row only: a future day's row is made at that day's midnight, from
  // the plan as it stands then. Keep the zone current, as mode "app" does.
  await db.from("user_profiles").update({ timezone: tz }).eq("clerk_user_id", userId).neq("timezone", tz);
  const result = await generate(db, userId, tz, now, "app");
  return json({
    suggestion: result.row,
    saved: result.saved,
    today,
    planned: await upcomingPlan(db, userId, today),
    last_day: addDaysISO(today, PLAN_DAYS_AHEAD),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    // empty body
  }
  if (body.mode === "cron") {
    const secret = req.headers.get("x-cron-secret") ?? "";
    const { data: ok, error } = await retried(() => admin().rpc("daily_suggestion_cron_ok", { p_secret: secret }));
    // A check that could not RUN is the API layer failing, not a bad secret.
    // Reporting it as 401 made three gateway 504s (2026-09-14 13:15) read as
    // a rotated secret. The detail stays in the log: this runs before the
    // secret is known to be good, so any caller can reach it.
    if (error) {
      console.error("[daily-suggestion] cron check failed:", error.message);
      return json({ error: "Service unavailable", stage: "auth" }, 503);
    }
    if (ok !== true) return json({ error: "Unauthorized" }, 401);
    return await runCron();
  }
  if (body.mode === "plan") return await runPlan(req, body);
  return await runApp(req, body);
});
