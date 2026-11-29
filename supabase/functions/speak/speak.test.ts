// Talk mode's voice: the speak function, tested with no network and no vendor.
//
//   deno test --allow-all supabase/functions/speak/
//
// What it pins:
// - the Gemini text-to-speech request has the documented shape, and its
//   answer comes back as a WAV file (raw PCM gets a WAV header)
// - failures come back as reasons, never as sound
// - the handler: auth before anything, access as voice input has it, the
//   text checked before a slot is taken, a slot before the paid call, and
//   never the text in the logs

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import { geminiTtsProvider, MAX_SPEAK_CHARS, retryWaitMs, type TtsProvider, wavFromPcm } from "./tts.ts";
import { handleSpeak, type SpeakDeps } from "./handler.ts";

const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const pcm = new Uint8Array(4800).map((_, i) => i % 256); // 0.1 s at 24 kHz, 16-bit mono

// ── provider ───────────────────────────────────────────────────────────────

Deno.test("tts: Gemini gets the documented generateContent request with a voice", async () => {
  let seen: { url: string; headers: Headers; body: Record<string, any> } | null = null;
  const fetchFn = (async (url: string, init: RequestInit) => {
    seen = { url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/l16; rate=24000; channels=1", data: b64(pcm) } }] } }],
      usageMetadata: { promptTokenCount: 35, candidatesTokenCount: 219 },
    }));
  }) as unknown as typeof fetch;
  const p = geminiTtsProvider({ apiKey: "g-test", fetchFn });
  const out = await p.speak("Nice work on bench today.");
  assert(out.ok);
  assertEquals(new TextDecoder().decode(out.audio.subarray(0, 4)), "RIFF");
  assertEquals(out.audio.length, 44 + pcm.length);
  assertEquals(out.model, "gemini-3.8-flash-tts");
  assertEquals(out.usage, { input_tokens: 35, output_tokens: 219 });
  const s = seen as unknown as { url: string; headers: Headers; body: Record<string, any> };
  assertEquals(s.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent");
  assertEquals(s.headers.get("x-goog-api-key"), "g-test");
  assertEquals(s.body.contents[0].parts[0].text, "Nice work on bench today.");
  assertEquals(s.body.generationConfig.responseModalities, ["AUDIO"]);
  assertEquals(typeof s.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName, "string");
});

Deno.test("tts: a WAV answer is passed through as it came", async () => {
  const wav = wavFromPcm(pcm, 24000);
  const p = geminiTtsProvider({
    apiKey: "k",
    fetchFn: (async () =>
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: b64(wav) } }] } }] }))) as unknown as typeof fetch,
  });
  const out = await p.speak("hi");
  assert(out.ok);
  assertEquals(out.audio, wav);
});

Deno.test("tts: failures come back as reasons, never as sound", async () => {
  const reply = (status: number, body: unknown) =>
    geminiTtsProvider({ apiKey: "k", fetchFn: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch });
  const t = (p: TtsProvider) => p.speak("hi");
  assertEquals(await t(reply(429, {})), { ok: false, reason: "vendor_busy" });
  assertEquals(await t(reply(500, {})), { ok: false, reason: "vendor_error" });
  assertEquals(await t(reply(200, { candidates: [{ content: { parts: [{ text: "no audio" }] } }] })), { ok: false, reason: "vendor_bad_reply" });
  // A "WAV" that is not one.
  assertEquals(
    await t(reply(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/wav", data: b64(enc.encode("not a wav file at all")) } }] } }] })),
    { ok: false, reason: "vendor_bad_reply" },
  );
  const throws = geminiTtsProvider({ apiKey: "k", fetchFn: (() => Promise.reject(new Error("dns"))) as unknown as typeof fetch });
  assertEquals(await t(throws), { ok: false, reason: "vendor_error" });
});

Deno.test("tts: after a 429 the voice is busy for Google's wait (60 s at most), with no call", async () => {
  let now = 1_000_000;
  let calls = 0;
  const p = geminiTtsProvider({
    apiKey: "k",
    now: () => now,
    fetchFn: (async () => {
      calls++;
      return new Response(JSON.stringify({ error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "20s" }] } }), { status: 429 });
    }) as unknown as typeof fetch,
  });
  assertFalse(p.busy!());
  assertEquals(await p.speak("hi"), { ok: false, reason: "vendor_busy" });
  assert(p.busy!(), "busy right after the 429");
  assertEquals(await p.speak("hi"), { ok: false, reason: "vendor_busy" });
  assertEquals(calls, 1, "no second call while busy");
  now += 21_000;
  assertFalse(p.busy!(), "free once Google's wait is over");
});

Deno.test("tts: Google's wait is read from the 429, capped, with a floor", () => {
  const body = (d: string) => JSON.stringify({ error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: d }] } });
  assertEquals(retryWaitMs(body("20s"), null), 20_000);
  assertEquals(retryWaitMs(body("12.5s"), null), 12_500);
  assertEquals(retryWaitMs(body("3600s"), null), 60_000, "capped at a minute");
  assertEquals(retryWaitMs("not json", "7"), 7_000, "Retry-After header");
  assertEquals(retryWaitMs("not json", null), 10_000, "no hint: 10 s");
});

Deno.test("wav header: 24 kHz 16-bit mono, sizes right", () => {
  const w = wavFromPcm(pcm, 24000);
  const v = new DataView(w.buffer);
  assertEquals(new TextDecoder().decode(w.subarray(8, 12)), "WAVE");
  assertEquals(v.getUint32(24, true), 24000);
  assertEquals(v.getUint16(22, true), 1);
  assertEquals(v.getUint16(34, true), 16);
  assertEquals(v.getUint32(40, true), pcm.length);
  assertEquals(v.getUint32(4, true), 36 + pcm.length);
});

// ── handler ────────────────────────────────────────────────────────────────

type Logged = Record<string, unknown>;
type TestDeps = SpeakDeps & { logs: Logged[]; reserved: number; spoken: string[] };

function deps(over: Partial<SpeakDeps> = {}): TestDeps {
  const logs: Logged[] = [];
  const spoken: string[] = [];
  const d: TestDeps = {
    logs,
    spoken,
    reserved: 0,
    verify: async (h) => (h === "Bearer good" ? { sub: "user_1" } : { error: "bad" }),
    access: async () => ({ state: "paid" }),
    reserve: async () => {
      d.reserved++;
      return { ok: true };
    },
    provider: {
      name: "fake",
      speak: async (text: string) => {
        spoken.push(text);
        return { ok: true, audio: wavFromPcm(pcm, 24000), model: "fake" };
      },
    },
    log: (e) => logs.push(e),
    ...over,
  };
  return d;
}

function request(body: unknown, opts: { auth?: string | null; method?: string } = {}): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.auth !== null) headers.Authorization = opts.auth ?? "Bearer good";
  return new Request("http://local/speak", {
    method: opts.method ?? "POST",
    headers,
    body: opts.method === "GET" ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

Deno.test("handler: a sentence comes back as a WAV file", async () => {
  const d = deps();
  const res = await handleSpeak(request({ text: "Nice work on bench today." }), d);
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("content-type"), "audio/wav");
  const bytes = new Uint8Array(await res.arrayBuffer());
  assertEquals(new TextDecoder().decode(bytes.subarray(0, 4)), "RIFF");
  assertEquals(d.spoken, ["Nice work on bench today."]);
  assertEquals(d.reserved, 1);
});

Deno.test("handler: no valid token, nothing runs", async () => {
  for (const auth of [null, "Bearer nope"]) {
    const d = deps();
    const res = await handleSpeak(request({ text: "hi" }, { auth }), d);
    assertEquals(res.status, 401);
    assertEquals([d.reserved, d.spoken.length], [0, 0]);
  }
});

Deno.test("handler: access follows voice input: free, trial and Pro yes; Connect and no access no", async () => {
  for (const state of ["paid", "trialing", "free"]) {
    assertEquals((await handleSpeak(request({ text: "hi" }), deps({ access: async () => ({ state }) }))).status, 200, state);
  }
  for (const state of ["expired", "unauthenticated"]) {
    const d = deps({ access: async () => ({ state }) });
    assertEquals((await handleSpeak(request({ text: "hi" }), d)).status, 402, state);
    assertEquals(d.reserved, 0);
  }
  const connect = deps({ access: async () => ({ state: "free", ai_blocked: true }) });
  assertEquals((await handleSpeak(request({ text: "hi" }), connect)).status, 402);
  assertEquals(connect.reserved, 0);
});

Deno.test("handler: the text is checked before a slot is taken", async () => {
  for (const body of [{}, { text: "" }, { text: "   " }, { text: 42 }, "not json", { text: "x".repeat(MAX_SPEAK_CHARS + 1) }]) {
    const d = deps();
    const res = await handleSpeak(request(body), d);
    assertEquals(res.status, 400, JSON.stringify(body).slice(0, 40));
    assertEquals([d.reserved, d.spoken.length], [0, 0]);
  }
  // A body far over the cap is refused before it is read.
  const d = deps();
  const big = new Request("http://local/speak", {
    method: "POST",
    headers: { Authorization: "Bearer good", "Content-Type": "application/json", "Content-Length": "999999" },
    body: "{}",
  });
  assertEquals((await handleSpeak(big, d)).status, 413);
});

Deno.test("handler: control characters are dropped, the words kept", async () => {
  const d = deps();
  await handleSpeak(request({ text: "Nice\u0000 work\n on bench." }), d);
  assertEquals(d.spoken, ["Nice work on bench."]);
});

Deno.test("handler: the rate limit says how long to wait, and the voice is not called", async () => {
  const d = deps({ reserve: async () => ({ ok: false, retryAfterSeconds: 42, reason: "burst" }) });
  const res = await handleSpeak(request({ text: "hi" }), d);
  assertEquals(res.status, 429);
  assertEquals((await res.json()).retry_after_seconds, 42);
  assertEquals(d.spoken.length, 0);
});

Deno.test("handler: while the voice is busy, a 503 comes back before a slot is taken", async () => {
  const d = deps({ provider: { name: "fake", busy: () => true, speak: async () => ({ ok: true, audio: wavFromPcm(pcm, 24000), model: "fake" }) } });
  const res = await handleSpeak(request({ text: "hi" }), d);
  assertEquals(res.status, 503);
  assertEquals(d.reserved, 0, "no slot spent on a call that never happens");
});

Deno.test("handler: a busy voice is a 503 the app answers with the phone's voice; other failures 502", async () => {
  const busy = deps({ provider: { name: "fake", speak: async () => ({ ok: false, reason: "vendor_busy" }) } });
  assertEquals((await handleSpeak(request({ text: "hi" }), busy)).status, 503);
  const broken = deps({ provider: { name: "fake", speak: async () => ({ ok: false, reason: "vendor_error" }) } });
  assertEquals((await handleSpeak(request({ text: "hi" }), broken)).status, 502);
  const throws = deps({ provider: { name: "fake", speak: () => Promise.reject(new Error("x")) } });
  assertEquals((await handleSpeak(request({ text: "hi" }), throws)).status, 502);
  assertEquals((await handleSpeak(request({ text: "hi" }), deps({ provider: null }))).status, 503);
});

Deno.test("handler: logs never carry the text", async () => {
  const d = deps();
  await handleSpeak(request({ text: "My knee hurts when I squat" }), d);
  const line = JSON.stringify(d.logs);
  assertFalse(line.includes("knee"), line);
  assertEquals(d.logs.at(-1)?.chars, "My knee hurts when I squat".length);
});

Deno.test("handler: only POST", async () => {
  assertEquals((await handleSpeak(request(null, { method: "GET" }), deps())).status, 405);
});
