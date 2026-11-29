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
}

export type TtsFailure = "timeout" | "vendor_busy" | "vendor_error" | "vendor_bad_reply";

export type TtsResult =
  | { ok: true; audio: Uint8Array; model: string; usage?: { input_tokens?: number; output_tokens?: number } }
  | { ok: false; reason: TtsFailure };

/** One request is one sentence (the app splits a reply). 400 characters is
 *  about 25 seconds of speech. */
export const MAX_SPEAK_CHARS = 400;

export const GEMINI_TTS_MODEL = "gemini-3.8-flash-tts";
/** A clear, even prebuilt voice. TTS_VOICE picks another. */
export const GEMINI_TTS_VOICE = "Kore";
const TTS_TIMEOUT_MS = 15_000;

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

const isWav = (b: Uint8Array) =>
  b.length > 44 && String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" && String.fromCharCode(b[8], b[9], b[10], b[11]) === "WAVE";

export function geminiTtsProvider(cfg: {
  apiKey: string;
  fetchFn?: typeof fetch;
  model?: string;
  voice?: string;
  timeoutMs?: number;
}): TtsProvider {
  const fetchFn = cfg.fetchFn ?? fetch;
  const model = cfg.model ?? GEMINI_TTS_MODEL;
  const voice = cfg.voice ?? GEMINI_TTS_VOICE;
  return {
    name: "gemini",
    async speak(text) {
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
          await res.body?.cancel().catch(() => {});
          return { ok: false, reason: res.status === 429 ? "vendor_busy" : "vendor_error" };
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
