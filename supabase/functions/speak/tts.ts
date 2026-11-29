// Talk mode's voice: one sentence of a Drona reply in, a WAV file out.
//
// Google gemini-3.8-flash-tts through generateContent (AI Studio pricing,
// 2026-11-29: $0.50 per 1M text tokens in, $9.00 per 1M audio tokens out, 25
// audio tokens a second, so about $0.0135 a minute; both double on
// 2027-01-01). Checked against the live API on 2026-11-29: the plain call
// answers with a whole WAV (audio/wav), about 4 s for 9 s of speech; the
// streaming call answers with raw 24 kHz PCM (audio/l16). Both shapes are
// taken, so a change on Google's side still plays.
//
// One engine behind one interface, as speech-to-text has (transcribe/stt.ts).

export interface TtsProvider {
  name: string;
  speak(text: string): Promise<TtsResult>;
  /** True while Google's last 429 wait runs: the handler answers 503 before
   *  it takes a slot, and no call goes out. */
  busy?(): boolean;
}

export type TtsFailure = "timeout" | "vendor_busy" | "vendor_error" | "vendor_bad_reply";

export type TtsResult =
  | { ok: true; audio: Uint8Array; model: string; usage?: { input_tokens?: number; output_tokens?: number } }
  | { ok: false; reason: TtsFailure };

/** One request is one sentence (the app splits a reply). 400 characters is
 *  about 25 seconds of speech. */
export const MAX_SPEAK_CHARS = 400;

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
/** Drona's voice: a calm, clear male prebuilt voice, the owner's pick from
 *  four samples (2026-11-29). TTS_VOICE picks another without a code change.
 *  Google's 3.8 TTS takes no style hint: it reads one out loud, and refuses
 *  a system instruction, so the voice name is the only control. */
export const GEMINI_TTS_VOICE = "Iapetus";
/** Under the app's 9 s (lib/voiceTts.ts SPEAK_TIMEOUT_MS): the server gives
 *  up on Google first, so a slow sentence is not paid for after the app has
 *  already said it with the phone's voice. A sentence takes about 3 s. */
const TTS_TIMEOUT_MS = 8_000;

/** A WAV header on raw 16-bit mono PCM. */
export function wavFromPcm(pcm: Uint8Array, rate: number): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const tag = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

function unbase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** How long Google asked us to stay away after a 429: its RetryInfo delay,
 *  else a Retry-After header, else 10 s; never more than a minute (a day-cap
 *  429 is tried again once a minute, not shut for the day). Per function
 *  instance, so no shared state.
 *
 *  This is deliberately apart from the shared Gemini counter (geminiBudget,
 *  meal photos): Google's limits are per model, and the voice model's do not
 *  touch gemini-3.1-flash-lite's. */
export function retryWaitMs(body: string, retryAfter: string | null): number {
  let ms: number | null = null;
  try {
    const details = (JSON.parse(body) as { error?: { details?: { retryDelay?: unknown }[] } })?.error?.details ?? [];
    for (const d of details) {
      const m = typeof d?.retryDelay === "string" ? /^(\d+(?:\.\d+)?)s$/.exec(d.retryDelay) : null;
      if (m) ms = Math.round(Number(m[1]) * 1000);
    }
  } catch {
    /* not JSON */
  }
  if (ms === null && retryAfter && /^\d+$/.test(retryAfter.trim())) ms = Number(retryAfter.trim()) * 1000;
  return Math.min(ms ?? 10_000, 60_000);
}

const isWav = (b: Uint8Array) =>
  b.length > 44 && String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WAVE";

export function geminiTtsProvider(cfg: {
  apiKey: string;
  fetchFn?: typeof fetch;
  model?: string;
  voice?: string;
  timeoutMs?: number;
  now?: () => number;
}): TtsProvider {
  const fetchFn = cfg.fetchFn ?? fetch;
  const model = cfg.model ?? GEMINI_TTS_MODEL;
  const voice = cfg.voice ?? GEMINI_TTS_VOICE;
  const now = cfg.now ?? Date.now;
  let busyUntil = 0;
  return {
    name: "gemini",
    busy: () => now() < busyUntil,
    async speak(text) {
      if (now() < busyUntil) return { ok: false, reason: "vendor_busy" };
      try {
        const res = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "x-goog-api-key": cfg.apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text }] }],
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
            },
          }),
          signal: AbortSignal.timeout(cfg.timeoutMs ?? TTS_TIMEOUT_MS),
        });
        if (!res.ok) {
          // Never log the body: it can echo the request.
          if (res.status === 429) {
            const body = await res.text().catch(() => "");
            busyUntil = now() + retryWaitMs(body, res.headers.get("retry-after"));
            return { ok: false, reason: "vendor_busy" };
          }
          await res.body?.cancel().catch(() => {});
          return { ok: false, reason: "vendor_error" };
        }
        const data = await res.json() as {
          candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[];
          usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
        };
        const part = (data?.candidates?.[0]?.content?.parts ?? []).find((p) => typeof p?.inlineData?.data === "string");
        if (!part?.inlineData?.data) return { ok: false, reason: "vendor_bad_reply" };
        const mime = (part.inlineData.mimeType ?? "").toLowerCase();
        const bytes = unbase64(part.inlineData.data);
        let audio: Uint8Array;
        if (mime.startsWith("audio/l16") || mime.startsWith("audio/pcm")) {
          const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000) || 24000;
          audio = wavFromPcm(bytes, rate);
        } else {
          audio = bytes;
        }
        if (!isWav(audio)) return { ok: false, reason: "vendor_bad_reply" };
        const u = data.usageMetadata;
        return {
          ok: true,
          audio,
          model,
          ...(u ? { usage: { input_tokens: u.promptTokenCount, output_tokens: u.candidatesTokenCount } } : {}),
        };
      } catch (e) {
        const name = (e as Error)?.name;
        return { ok: false, reason: name === "TimeoutError" || name === "AbortError" ? "timeout" : "vendor_error" };
      }
    },
  };
}
