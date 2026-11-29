// POST /speak: one sentence of a Drona reply in, its sound (WAV) out.
//
// Talk mode in the app splits Drona's spoken reply into sentences and asks
// for each one while the next is still streaming in, so the voice starts
// about a sentence after Drona starts writing. When this answers anything
// but 200, the app reads that sentence with the phone's own voice: a talk
// never stops because the voice failed.
//
// Order, cheapest refusal first, nothing paid before it is allowed:
//   method -> declared size -> Clerk JWT -> engine set up -> access ->
//   body (read with a byte limit) -> the text -> Google's 429 wait ->
//   rate-limit slot -> voice.
//
// Privacy: the text is held in memory for this request only. It is never
// written to storage or a log: `log` gets sizes, timings and statuses only.
//
// Every side effect is a dependency, so the rules are tested without a
// network (speak.test.ts); index.ts wires them to Clerk, Supabase and Google.

import { MAX_SPEAK_CHARS, type TtsProvider, type TtsResult } from "./tts.ts";

export interface SpeakDeps {
  verify(authHeader: string | null): Promise<{ sub: string } | { error: string }>;
  /** get_coach_access_status() for this caller. */
  access(authHeader: string): Promise<{ state?: string; ai_blocked?: boolean } | { error: string }>;
  /** One slot of the speak rate limit (migration 20261129120000). */
  reserve(
    authHeader: string,
    free: boolean,
  ): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number; reason: string } | { error: string }>;
  provider: TtsProvider | null;
  log(event: Record<string, unknown>): void;
}

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** A JSON body with one sentence is well under this. */
const MAX_BODY_BYTES = 8 * 1024;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });
}

async function readLimited(req: Request, limit: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > limit) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.length;
  }
  return new TextDecoder().decode(all);
}

/** Control characters out (a voice reads nothing useful from them), runs of
 *  space folded. Words and punctuation stay as they are. */
export function speakableLine(raw: string): string {
  // deno-lint-ignore no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().replace(/\s+([.,!?;:])/g, "$1");
}

export async function handleSpeak(req: Request, deps: SpeakDeps): Promise<Response> {
  const started = Date.now();
  const ev: Record<string, unknown> = {};
  const done = (status: string, res: Response) => {
    deps.log({ status, http: res.status, latency_ms: Date.now() - started, ...ev });
    return res;
  };

  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return done("method_not_allowed", json({ error: "method_not_allowed" }, 405));

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return done("too_large", json({ error: "too_large" }, 413));

  const authHeader = req.headers.get("Authorization");
  const claims = await deps.verify(authHeader);
  if ("error" in claims) return done("unauthorized", json({ error: "Unauthorized" }, 401));
  ev.user_id = claims.sub;

  const provider = deps.provider;
  if (!provider) return done("not_configured", json({ error: "not_configured" }, 503));
  ev.provider = provider.name;

  // The same gate as voice input: every plan with in-app AI (free, trial,
  // Pro), never Connect, whose AI is the user's own.
  const access = await deps.access(authHeader!);
  if ("error" in access) return done("access_failed", json({ error: "Access check failed" }, 500));
  const state = access.state ?? "unauthenticated";
  ev.state = state;
  if (state !== "paid" && state !== "trialing" && state !== "free") {
    return done("no_access", json({ error: "drona_access_required", state }, 402));
  }
  if (access.ai_blocked === true) {
    return done("connect_no_ai", json({ error: "pro_required", state: "free", feature: "voice", plan: "connect" }, 402));
  }

  const raw = await readLimited(req, MAX_BODY_BYTES);
  if (raw === null) return done("too_large", json({ error: "too_large" }, 413));
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return done("bad_request", json({ error: "bad_request", detail: "expected JSON" }, 400));
  }
  const textRaw = (parsed as { text?: unknown } | null)?.text;
  if (typeof textRaw !== "string") return done("bad_request", json({ error: "bad_request", detail: "text missing" }, 400));
  const text = speakableLine(textRaw);
  ev.chars = text.length;
  if (!text) return done("bad_request", json({ error: "bad_request", detail: "text empty" }, 400));
  if (text.length > MAX_SPEAK_CHARS) {
    return done("bad_request", json({ error: "bad_request", detail: "text too long", max_chars: MAX_SPEAK_CHARS }, 400));
  }

  // Google said wait: say busy now, with no slot spent and no call made.
  if (provider.busy?.()) return done("tts_busy", json({ error: "busy" }, 503));

  const slot = await deps.reserve(authHeader!, state === "free");
  if ("error" in slot) return done("rate_limit_failed", json({ error: "Rate limit check failed" }, 500));
  if (!slot.ok) {
    ev.reason = slot.reason;
    return done("rate_limited", json({ error: "speak_rate_limited", reason: slot.reason, retry_after_seconds: slot.retryAfterSeconds }, 429));
  }

  let out: TtsResult;
  try {
    out = await provider.speak(text);
  } catch {
    out = { ok: false, reason: "vendor_error" };
  }
  if (!out.ok) {
    ev.reason = out.reason;
    return out.reason === "vendor_busy"
      ? done("tts_busy", json({ error: "busy" }, 503))
      : done("tts_failed", json({ error: "tts_failed", reason: out.reason }, 502));
  }
  ev.model = out.model;
  ev.audio_bytes = out.audio.length;
  if (out.usage) ev.usage = out.usage;
  return done("ok", new Response(out.audio as Uint8Array<ArrayBuffer>, {
    status: 200,
    headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store", ...CORS },
  }));
}
