// Gemini's limits, kept before a call instead of learned from a 429.
//
// Google limits each Google Cloud project, not each key, per model, on three
// counts: requests a minute (RPM), input tokens a minute (TPM) and requests a
// day (RPD). The day ends at midnight Pacific. A call past any of them comes
// back 429 RESOURCE_EXHAUSTED. Our project is on the free tier; for
// gemini-3.1-flash-lite AI Studio showed 15 RPM, 250K TPM, 500 RPD on
// 2026-11-28 (https://aistudio.google.com/rate-limit). A paid tier raises
// them: set GEMINI_RPM / GEMINI_TPM / GEMINI_RPD to the new numbers.
//
// Every ai-coach worker asks one shared counter in the database
// (reserve_gemini_call, migration 20261129100000) before a photo read. Past
// GEMINI_LIMIT_SHARE (80%) of any limit, or while a 429 told us to wait, the
// read goes straight to Haiku. A 429 that still gets through records Google's
// own wait, so the next photos skip Gemini too.
//
// Pure apart from the rpc function it is given; no Deno globals.

export interface GeminiLimits {
  rpm: number;
  tpm: number;
  rpd: number;
}

/** The free tier for gemini-3.1-flash-lite, as AI Studio showed it. */
const FREE_TIER: GeminiLimits = { rpm: 15, tpm: 250_000, rpd: 500 };
const DEFAULT_SHARE = 0.8;

function positive(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) && n > 0 ? n : fallback;
}

/** The limits we hold ourselves to: Google's, times the share, never 0. */
export function geminiLimits(env: Record<string, string | undefined>): GeminiLimits {
  const shareRaw = Number(env.GEMINI_LIMIT_SHARE);
  const share = Number.isFinite(shareRaw) && shareRaw > 0 && shareRaw <= 1 ? shareRaw : DEFAULT_SHARE;
  const keep = (n: number) => Math.max(1, Math.floor(n * share));
  return {
    rpm: keep(positive(env.GEMINI_RPM, FREE_TIER.rpm)),
    tpm: keep(positive(env.GEMINI_TPM, FREE_TIER.tpm)),
    rpd: keep(positive(env.GEMINI_RPD, FREE_TIER.rpd)),
  };
}

/** Input tokens one photo read will use, before we know: the instructions
 *  plus about 1,300 per photo. The real count replaces it after the call. */
export function photoTokenEstimate(images: number): number {
  return 1_500 + 1_300 * Math.max(1, images);
}

/** Seconds from `now` to the next midnight in Los Angeles (Google's quota
 *  day). A daylight-saving change day can be an hour off; a 429 after an
 *  early reopen sets a new wait. */
export function secondsToPacificMidnight(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return 86_400 - (get("hour") * 3600 + get("minute") * 60 + get("second"));
}

export interface GeminiBackoff {
  seconds: number;
  /** rpm | tpm | rpd, or 429 when Google did not say which. */
  reason: string;
}

/** How long to keep away from Gemini after an answer, or null for "no
 *  wait". Only a 429 is a quota; a 503 is a busy server, not ours to count. */
export function geminiBackoff(status: number, bodyText: string, now: Date): GeminiBackoff | null {
  if (status !== 429) return null;
  let quotaIds: string[] = [];
  let delay: number | null = null;
  try {
    // deno-lint-ignore no-explicit-any
    const details = (JSON.parse(bodyText) as any)?.error?.details;
    if (Array.isArray(details)) {
      for (const d of details) {
        if (Array.isArray(d?.violations)) {
          quotaIds = quotaIds.concat(d.violations.map((v: { quotaId?: unknown }) => String(v?.quotaId ?? "")));
        }
        const m = typeof d?.retryDelay === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay.trim()) : null;
        if (m) delay = Math.ceil(Number(m[1]));
      }
    }
  } catch { /* not JSON: the plain one-minute wait below */ }
  if (quotaIds.some((q) => /PerDay/i.test(q))) {
    // The day's count only resets at midnight Pacific; a minute later is
    // a small cushion for clocks.
    return { seconds: secondsToPacificMidnight(now) + 60, reason: "rpd" };
  }
  const reason = quotaIds.some((q) => /InputTokens/i.test(q))
    ? "tpm"
    : quotaIds.some((q) => /PerMinute/i.test(q))
    ? "rpm"
    : "429";
  return { seconds: Math.min(600, Math.max(1, delay ?? 60)), reason };
}

/** What the photo read asks before each Gemini call. */
export interface GeminiGate {
  /** One Gemini call, if there is room. No: read with the fallback now. */
  reserve(model: string, tokens: number): Promise<{ ok: true; id: number | null } | { ok: false; reason: string }>;
  /** The call's real input tokens, so the minute's count is true. */
  finish?(id: number, tokens: number): unknown;
  /** Gemini said 429: no Gemini calls for this long. */
  limited(model: string, seconds: number, reason: string): unknown;
}

// deno-lint-ignore no-explicit-any
type Rpc = (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: { message: string } | null }>;

/** The shared counter in the database. `rpc` is a service-role client's rpc.
 *  An error on reserve throws, and the read goes on to Gemini (the counter
 *  is a guard, never a reason to fail a photo). */
export function dbGeminiGate(rpc: Rpc, limits: GeminiLimits): GeminiGate {
  return {
    async reserve(model, tokens) {
      const { data, error } = await rpc("reserve_gemini_call", {
        p_model: model, p_rpm: limits.rpm, p_tpm: limits.tpm, p_rpd: limits.rpd, p_tokens: tokens,
      });
      if (error) throw new Error(error.message);
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error("reserve_gemini_call: no row");
      return row.allowed ? { ok: true, id: row.call_id ?? null } : { ok: false, reason: String(row.reason ?? "limit") };
    },
    async finish(id, tokens) {
      const { error } = await rpc("finish_gemini_call", { p_id: id, p_tokens: tokens });
      if (error) console.warn(`finish_gemini_call: ${error.message}`);
    },
    async limited(model, seconds, reason) {
      const { error } = await rpc("note_gemini_limit", { p_model: model, p_seconds: seconds, p_reason: reason });
      if (error) console.warn(`note_gemini_limit: ${error.message}`);
    },
  };
}
