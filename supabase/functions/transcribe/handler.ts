// POST /transcribe: one short voice clip in, its text out.
//
// The app records a clip (food box or Drona chat), sends it here as
// multipart (`audio` file + `purpose`), and puts the text in the input box
// for the user to read and send. Nothing is sent on the user's behalf.
//
// Order, cheapest refusal first, and nothing paid before it is allowed:
//   method -> declared size -> Clerk JWT -> engine set up -> access ->
//   body (read with a byte limit) -> the clip's own size, format and length
//   -> rate-limit slot -> vocabulary -> engine -> Latin letters (only when
//   the engine wrote Devanagari) -> (chat only) cleanup -> text.
// Access comes before the body, so a caller with no in-app AI never has a
// megabyte buffered for them.
// An engine failure that most likely billed nothing gives its slot back.
//
// Privacy: the audio is held in memory for this request only. It is never
// written to storage or a log, and neither is the transcript or the user's
// food names: `log` gets sizes, timings and statuses only.
//
// Every side effect is a dependency, so the rules are tested without a
// network (transcribe.test.ts); index.ts wires them to Clerk, Supabase and
// the engine.

import { inspectAudio, MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, MAX_M4A_BYTES, MIN_AUDIO_SECONDS } from "./audio.ts";
import { type CleanupCall, cleanTranscript, latinTranscript, type TransliterateCall } from "./cleanup.ts";
import type { SttProvider, SttResult, VoicePurpose } from "./stt.ts";
import { buildVocabulary, contextFor } from "./vocabulary.ts";

export interface TranscribeDeps {
  verify(authHeader: string | null): Promise<{ sub: string } | { error: string }>;
  /** get_coach_access_status() for this caller. */
  access(authHeader: string): Promise<{ state?: string; ai_blocked?: boolean } | { error: string }>;
  /** One slot of the voice rate limit (migration 20261128120000). */
  reserve(
    authHeader: string,
    free: boolean,
  ): Promise<{ ok: true; slotId: number } | { ok: false; retryAfterSeconds: number; reason: string } | { error: string }>;
  /** The names of foods this user logs, most recent first. */
  userFoods(authHeader: string): Promise<string[]>;
  /** Give back the slot this request was granted (the engine failed before
   *  it billed). True when it was given back, false past the day's refund
   *  cap. Runs as the service role: clients cannot call it. */
  release(userId: string, slotId: number): Promise<boolean>;
  provider: SttProvider | null;
  /** Null turns the chat cleanup off (no Anthropic key). */
  cleanup: CleanupCall | null;
  /** Writes a Devanagari transcript in Latin letters. Null: left as heard. */
  transliterate: TransliterateCall | null;
  log(event: Record<string, unknown>): void;
  /** Visitors with no account (the plan reveal's Drona box), on their own
   *  limits (migration 20261208120000_anon_voice_usage). Null or missing:
   *  switched off (ANON_VOICE=off). */
  visitor?: VisitorVoice | null;
}

export interface VisitorVoice {
  reserve(deviceId: string, ip: string): Promise<{ ok: true; slotId: number } | { ok: false; reason: string } | { error: string }>;
  /** Give the slot back (the engine failed before it billed). */
  release(slotId: number): Promise<void>;
}

/** The header a visitor's clip carries instead of a Clerk token. */
export const VISITOR_HEADER = "x-visitor-device";
const VISITOR_ID = /^[A-Za-z0-9_-]{8,128}$/;

/** The caller's address for the visitor limits. With none, every such call
 *  shares one bucket ("unknown"), so the address limits still hold. */
/** The caller's address: the first x-forwarded-for entry, the same rule as
 *  ai-coach's anonEditCallerIp. The Supabase gateway puts the real client
 *  address first; if a caller could choose it, the device and IP caps would
 *  lean on the 1000-a-day total, and ANON_VOICE=off is the stop. */
export function visitorIp(forwarded: string | null): string {
  return (forwarded ?? "").split(",")[0].trim() || "unknown";
}

export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region, x-visitor-device",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS } });
}

// The multipart wrapper around the file is a few hundred bytes. Anything
// declaring more than this is refused before its body is read, and a body
// with no declared length (chunked) is cut off as soon as it passes it.
const MAX_BODY_BYTES = MAX_AUDIO_BYTES + 64 * 1024;

/** The body, read up to `max` bytes; null once it passes `max`. */
async function readLimited(req: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Engine failures that give the slot back: a 429, or a refused or broken
 *  call with no answer. Most of these bill nothing; a 5xx after the vendor
 *  started work might, and the day cap bounds that. A timeout or a 200 with
 *  a bad body may well have been billed, so their slots stay spent. */
const REFUNDED: ReadonlySet<string> = new Set(["vendor_busy", "vendor_error"]);

export async function handleTranscribe(req: Request, deps: TranscribeDeps): Promise<Response> {
  const started = Date.now();
  const ev: Record<string, unknown> = {};
  const done = (status: string, res: Response) => {
    deps.log({ status, http: res.status, latency_ms: Date.now() - started, ...ev });
    return res;
  };

  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return done("method_not_allowed", json({ error: "method_not_allowed" }, 405));

  // A request with no Content-Length (chunked) reads as 0 here and passes;
  // readLimited below cuts it off at the same cap while it is read.
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    ev.bytes = declared;
    return done("too_large", json({ error: "too_large", max_bytes: MAX_AUDIO_BYTES }, 413));
  }

  // A visitor (no account yet) sends a device id instead of a token. Its
  // clip runs on the visitor limits only; the id never reaches a log.
  const visitorId = req.headers.get(VISITOR_HEADER);
  const visitor = visitorId !== null;
  const authHeader = req.headers.get("Authorization");
  let userId: string | null = null;
  let state = "visitor";
  if (visitor) {
    if (!deps.visitor) return done("visitor_off", json({ error: "visitor_voice_off" }, 403));
    if (!VISITOR_ID.test(visitorId)) return done("bad_request", json({ error: "bad_request", detail: "bad device id" }, 400));
    ev.user_id = "visitor";
  } else {
    const claims = await deps.verify(authHeader);
    if ("error" in claims) return done("unauthorized", json({ error: "Unauthorized" }, 401));
    ev.user_id = userId = claims.sub;
  }

  const provider = deps.provider;
  if (!provider) return done("not_configured", json({ error: "not_configured" }, 503));
  ev.provider = provider.name;

  if (!visitor) {
    // Voice follows the AI food log's gate: every signed-in plan with in-app
    // AI (free, trial, Pro), never Connect, whose AI is the user's own.
    const access = await deps.access(authHeader!);
    if ("error" in access) return done("access_failed", json({ error: "Access check failed" }, 500));
    state = access.state ?? "unauthenticated";
    if (state !== "paid" && state !== "trialing" && state !== "free") {
      ev.state = state;
      return done("no_access", json({ error: "drona_access_required", state }, 402));
    }
    if (access.ai_blocked === true) {
      ev.state = state;
      return done("connect_no_ai", json({ error: "pro_required", state: "free", feature: "voice", plan: "connect" }, 402));
    }
  }
  ev.state = state;

  const body = await readLimited(req, MAX_BODY_BYTES);
  if (!body) return done("too_large", json({ error: "too_large", max_bytes: MAX_AUDIO_BYTES }, 413));
  let form: FormData;
  try {
    form = await new Response(body, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return done("bad_request", json({ error: "bad_request", detail: "expected multipart form data" }, 400));
  }
  const purposeRaw = form.get("purpose");
  if (purposeRaw !== "food" && purposeRaw !== "chat") {
    return done("bad_request", json({ error: "bad_request", detail: "purpose must be food or chat" }, 400));
  }
  // A visitor only talks to Drona about the plan: chat, never the food log.
  if (visitor && purposeRaw !== "chat") {
    return done("bad_request", json({ error: "bad_request", detail: "visitors send chat clips only" }, 400));
  }
  const purpose: VoicePurpose = purposeRaw;
  ev.purpose = purpose;
  // The app's voiced time (ms the meter heard a voice-loud level). Only the
  // backup engine reads it; anything that is not a number is none.
  const voicedRaw = Number(form.get("voiced_ms") ?? NaN);
  const voicedMs = Number.isFinite(voicedRaw) && voicedRaw >= 0 ? Math.min(Math.floor(voicedRaw), 60_000) : undefined;
  if (voicedMs !== undefined) ev.voiced_ms = voicedMs;
  const file = form.get("audio");
  if (!(file instanceof File)) return done("bad_request", json({ error: "bad_request", detail: "audio file missing" }, 400));

  ev.bytes = file.size;
  if (file.size > MAX_AUDIO_BYTES) return done("too_large", json({ error: "too_large", max_bytes: MAX_AUDIO_BYTES }, 413));
  const bytes = new Uint8Array(await file.arrayBuffer());
  const audio = inspectAudio(bytes);
  if (!audio.ok) {
    return audio.reason === "too_large"
      ? done("too_large", json({ error: "too_large", max_bytes: MAX_M4A_BYTES }, 413))
      : done("bad_audio", json({ error: "bad_audio" }, 422));
  }
  ev.format = audio.format;
  ev.audio_s = audio.seconds;
  if (audio.seconds > MAX_AUDIO_SECONDS) {
    return done("too_long", json({ error: "too_long", max_seconds: MAX_AUDIO_SECONDS }, 413));
  }
  if (audio.seconds < MIN_AUDIO_SECONDS) return done("too_short", json({ error: "too_short" }, 422));

  if (!provider.formats.includes(audio.format)) {
    return done("unsupported_format", json({ error: "unsupported_format", formats: provider.formats }, 415));
  }

  let slotId: number;
  if (visitor) {
    const gate = await deps.visitor!.reserve(visitorId!, visitorIp(req.headers.get("x-forwarded-for")));
    // A fault in the check is not "over the limit": the app may try again.
    if ("error" in gate) return done("rate_limit_failed", json({ error: "Rate limit check failed" }, 503));
    if (!gate.ok) {
      ev.reason = gate.reason;
      return done("rate_limited", json({ error: "voice_rate_limited", reason: gate.reason, visitor: true }, 429));
    }
    slotId = gate.slotId;
  } else {
    const slot = await deps.reserve(authHeader!, state === "free");
    if ("error" in slot) return done("rate_limit_failed", json({ error: "Rate limit check failed" }, 500));
    if (!slot.ok) {
      ev.reason = slot.reason;
      return done(
        "rate_limited",
        json({ error: "voice_rate_limited", reason: slot.reason, retry_after_seconds: slot.retryAfterSeconds }, 429),
      );
    }
    slotId = slot.slotId;
  }

  let userFoods: string[] = [];
  if (purpose === "food") {
    try {
      userFoods = await deps.userFoods(authHeader!);
    } catch {
      ev.vocab_read_failed = true;
    }
  }
  const vocabulary = buildVocabulary(userFoods, purpose);
  ev.keywords = vocabulary.length;

  // A provider is meant to return its failures, not throw them. One that
  // throws is treated as a broken call, so the slot comes back and the
  // request is logged like any other failure.
  let heard: SttResult;
  try {
    heard = await provider.transcribe(
      { bytes, format: audio.format, seconds: audio.seconds },
      { purpose, vocabulary, context: contextFor(purpose), voicedMs },
    );
  } catch {
    heard = { ok: false, reason: "vendor_error" };
  }
  if (!heard.ok) {
    ev.reason = heard.reason;
    if (REFUNDED.has(heard.reason)) {
      try {
        // False past the 5-a-day refund cap: nothing was given back.
        if (visitor) {
          await deps.visitor!.release(slotId);
          ev.slot_released = true;
        } else {
          ev.slot_released = await deps.release(userId!, slotId);
        }
      } catch {
        ev.slot_released = false;
      }
    }
    return done("stt_failed", json({ error: "stt_failed", reason: heard.reason }, 502));
  }
  ev.model = heard.model;
  if (heard.backup) ev.backup_used = true;
  ev.chars = heard.text.length;

  let text = heard.text.trim();
  if (deps.transliterate && text) {
    const latin = await latinTranscript(text, deps.transliterate);
    text = latin.text;
    ev.transliterated = latin.transliterated;
    if (!latin.transliterated && latin.rejected) ev.translit_rejected = latin.rejected;
  }
  let cleaned = false;
  if (purpose === "chat" && deps.cleanup && text) {
    const tidy = await cleanTranscript(text, vocabulary, deps.cleanup);
    text = tidy.text;
    cleaned = tidy.cleaned;
    if (!tidy.cleaned && tidy.rejected) ev.cleanup_rejected = tidy.rejected;
  }
  ev.cleaned = cleaned;

  return done(text ? "ok" : "empty", json({ text, provider: provider.name, audio_seconds: audio.seconds, cleaned }));
}
