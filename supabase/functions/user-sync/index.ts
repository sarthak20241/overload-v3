// user-sync: copies names and emails from Clerk into user_profiles (sync.ts).
//
// Only pg_cron calls it, every 15 minutes, with x-cron-secret, checked in the
// database (user_sync_cron_ok, 20261223120000_user_contacts.sql). Logs hold
// counts only, never a name or an email.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { retried } from "../_shared/retried.ts";
import { type ClerkUser, runSync } from "./sync.ts";

const CLERK_SECRET_KEY = Deno.env.get("CLERK_SECRET_KEY");

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const db = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: ok, error: okErr } = await retried(() =>
    db.rpc("user_sync_cron_ok", { p_secret: req.headers.get("x-cron-secret") ?? "" })
  );
  if (okErr) {
    console.error(`[user-sync] secret check: ${okErr.message}`);
    return json({ error: "check_failed" }, 503);
  }
  if (ok !== true) return json({ error: "unauthorized" }, 401);
  if (!CLERK_SECRET_KEY) {
    console.error("[user-sync] CLERK_SECRET_KEY is not set");
    return json({ error: "not_configured" }, 503);
  }

  try {
    const result = await runSync({
      page: async (offset, limit) => {
        const r = await fetch(`https://api.clerk.com/v1/users?limit=${limit}&offset=${offset}&order_by=%2Bcreated_at`, {
          headers: { Authorization: `Bearer ${CLERK_SECRET_KEY}` },
          signal: AbortSignal.timeout(20_000),
        });
        if (!r.ok) throw new Error(`Clerk users: HTTP ${r.status}`);
        return (await r.json()) as ClerkUser[];
      },
      save: async (contacts) => {
        const { data, error } = await retried(() => db.rpc("sync_user_contacts", { p_people: contacts }));
        if (error) throw new Error(`save: ${error.message}`);
        return Number(data ?? 0);
      },
    });
    console.log("[user-sync]", JSON.stringify(result));
    return json(result);
  } catch (e) {
    console.error("[user-sync] failed:", (e as Error).message);
    return json({ error: "sync_failed" }, 502);
  }
});
