import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5";
import { SPEAK_LIMITS } from "../_shared/aiLimits.ts";
import { handleSpeak } from "./handler.ts";
import { GEMINI_TTS_MODEL, GEMINI_TTS_VOICE, geminiTtsProvider } from "./tts.ts";

// Talk mode's voice for Drona's spoken replies. The rules are in handler.ts;
// this file wires them to Clerk, Supabase and Google.
//
// Secrets:
//   GEMINI_API_KEY  Google's key (AI Studio), already set for voice input and
//                   meal photos. Without it every call is 503 and the app
//                   reads replies with the phone's own voice.
//   TTS_MODEL       optional: default gemini-3.8-flash-tts
//   TTS_VOICE       optional: a Gemini prebuilt voice name, default Kore
//
// Auth model: same as ai-coach and transcribe. The gateway rejects Clerk
// JWTs, so config.toml sets verify_jwt = false and the JWT is verified here.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY")?.trim();
const CLERK_ISSUER = Deno.env.get("CLERK_ISSUER");
if (!CLERK_ISSUER) throw new Error("CLERK_ISSUER env var is required (the Clerk Frontend API URL).");

const JWKS = createRemoteJWKSet(new URL(`${CLERK_ISSUER}/.well-known/jwks.json`));
const provider = GEMINI_API_KEY
  ? geminiTtsProvider({
    apiKey: GEMINI_API_KEY,
    model: Deno.env.get("TTS_MODEL")?.trim() || GEMINI_TTS_MODEL,
    voice: Deno.env.get("TTS_VOICE")?.trim() || GEMINI_TTS_VOICE,
  })
  : null;
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const userClient = (authHeader: string) =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

/** One token_usage_log row per spoken sentence, best effort, never the text. */
function logUsage(e: Record<string, unknown>) {
  if (e.status !== "ok") return;
  const usage = (e.usage ?? {}) as { input_tokens?: number; output_tokens?: number };
  const p = Promise.resolve(admin.rpc("log_token_usage", {
    p_pipeline: "speak",
    p_provider: "google",
    p_model: String(e.model ?? GEMINI_TTS_MODEL),
    p_input_tokens: usage.input_tokens ?? 0,
    p_output_tokens: usage.output_tokens ?? 0,
    p_cache_read_tokens: 0,
    p_cache_creation_tokens: 0,
    p_metadata: { user_id: e.user_id ?? null, chars: e.chars ?? null, audio_bytes: e.audio_bytes ?? null },
    p_latency_ms: typeof e.latency_ms === "number" ? e.latency_ms : null,
    p_status: "success",
    p_error_message: null,
  })).then(({ error }) => {
    if (error) console.log("[speak] log_token_usage error (swallowed):", (error.message ?? "").slice(0, 200));
  }, () => {});
  (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(p);
}

Deno.serve(async (req) => {
  return await handleSpeak(req, {
    verify: async (authHeader) => {
      if (!authHeader?.startsWith("Bearer ")) return { error: "no Bearer token" };
      try {
        const { payload } = await jwtVerify(authHeader.slice(7), JWKS, { issuer: CLERK_ISSUER });
        if (typeof payload.sub !== "string") return { error: "sub claim missing" };
        return { sub: payload.sub };
      } catch (e) {
        // jose's own words, so the app's expired-token retry sees them.
        return { error: `verify failed: ${(e as Error).message}` };
      }
    },
    access: async (authHeader) => {
      const { data, error } = await userClient(authHeader).rpc("get_coach_access_status");
      if (error) return { error: error.message ?? "access rpc failed" };
      return (data ?? {}) as { state?: string; ai_blocked?: boolean };
    },
    reserve: async (authHeader, free) => {
      const { data, error } = await userClient(authHeader).rpc("try_reserve_speak_slot", {
        p_burst: SPEAK_LIMITS.burst,
        p_burst_seconds: SPEAK_LIMITS.burstWindowSeconds,
        p_day_cap: free ? SPEAK_LIMITS.freeDay : SPEAK_LIMITS.paidDay,
      });
      if (error) return { error: error.message ?? "reserve failed" };
      const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
      if (row?.inserted === true) return { ok: true };
      return {
        ok: false,
        retryAfterSeconds: Math.max(1, Number(row?.retry_after_seconds ?? 0) || 1),
        reason: row?.reason === "day_cap" ? "day_cap" : "burst",
      };
    },
    provider,
    log: (e) => {
      console.log("[speak]", JSON.stringify(e));
      logUsage(e);
    },
  });
});
