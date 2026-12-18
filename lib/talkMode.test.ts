// Talk mode in Drona chat: the rules with no phone, no mic and no network.
//
//   deno test --allow-all lib/talkMode.test.ts
//
// What it pins:
// - a streaming reply is cut into sentences the voice can say while the rest
//   is still coming, never mid-number, never past the server's 400 chars
// - the turn ends on its own after the user stops talking, and a tap with no
//   speech goes back to listening without sending anything
// - the copy is short and in Drona's voice, with no em dashes

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import { MIC_FAILS_BEFORE_CLOSE, nextSentences, playWatchdogMs, REPLY_START_TIMEOUT_MS, TALK_COPY, TALK_MODE_FLAG, TALK_MODE_FLAG_FALLBACK, talkButtonShows, TALK_MAX_SENTENCE_CHARS, VAD, vadStart, vadStep, wavSeconds } from "./talkMode.ts";

Deno.test("sentences: only finished ones are ready while the reply streams; the rest waits", () => {
  const a = nextSentences("Nice work on bench today. You hit 80", false);
  assertEquals(a.ready, ["Nice work on bench today."]);
  assertEquals(a.rest, "You hit 80");
  const b = nextSentences(a.rest + " kilos for 8. Keep it", false);
  assertEquals(b.ready, ["You hit 80 kilos for 8."]);
  // The reply is done: what is left is said too.
  // A full stop is added to the last piece: the voice reads it as an end.
  assertEquals(nextSentences(b.rest + " up on Thursday", true).ready, ["Keep it up on Thursday."]);
});

Deno.test("sentences: a decimal, a title or a short word does not end one", () => {
  assertEquals(nextSentences("Eat 2.5 rotis tonight. Then rest", false).ready, ["Eat 2.5 rotis tonight."]);
  assertEquals(nextSentences("Ask Dr. Rao about it. Then rest", false).ready, ["Ask Dr. Rao about it."]);
  // "Yes." alone is too short to send on its own: it rides with the next one.
  assertEquals(nextSentences("Yes. That works for your knee. Go", false).ready, ["Yes. That works for your knee."]);
  assertEquals(nextSentences("Great! Is that okay? Sure", false).ready, ["Great! Is that okay?"]);
});

Deno.test("sentences: markdown is read as words, never as symbols", () => {
  const r = nextSentences("**Nice work** on [bench](https://x.y) today. ", false);
  assertEquals(r.ready, ["Nice work on bench today."]);
  assertEquals(nextSentences("- Two eggs\n- One roti\n", true).ready, ["Two eggs. One roti."]);
});

Deno.test("sentences: a long one is cut at a comma, then at a space, under the server's cap", () => {
  const long = ("This is a long run on line with lots of words, ".repeat(12) + "and it ends here.");
  const r = nextSentences(long, true);
  assert(r.ready.length >= 2);
  for (const s of r.ready) assert(s.length <= TALK_MAX_SENTENCE_CHARS, `${s.length}`);
  assertEquals(r.ready.join(" ").replace(/\s+/g, " "), long.trim().replace(/\s+/g, " "));
  assert(TALK_MAX_SENTENCE_CHARS <= 400, "the speak function refuses more");
});

Deno.test("sentences: nothing to say gives nothing", () => {
  assertEquals(nextSentences("", true), { ready: [], rest: "" });
  assertEquals(nextSentences("   ", false).ready, []);
});

Deno.test("turn end: speech, then a quiet stretch, ends the turn", () => {
  let s = vadStart();
  for (let i = 0; i < 5; i++) s = vadStep(s, -60, 100).state; // room noise before speaking
  for (let i = 0; i < 8; i++) s = vadStep(s, -25, 100).state; // 800 ms of speech
  let out = vadStep(s, -60, 100);
  for (let i = 0; i < 10 && out.verdict === "listening"; i++) out = vadStep(out.state, -60, 100);
  assertEquals(out.verdict, "listening", "a short pause keeps listening");
  for (let i = 0; i < 10 && out.verdict === "listening"; i++) out = vadStep(out.state, -60, 100);
  assertEquals(out.verdict, "done");
  assert(out.state.voicedMs >= VAD.minVoicedMs);
});

Deno.test("turn end: no speech at all for a while is no_speech, not a send", () => {
  let out = vadStep(vadStart(), -60, 100);
  while (out.verdict === "listening") out = vadStep(out.state, -60, 100);
  assertEquals(out.verdict, "no_speech");
  assertEquals(out.state.elapsedMs, VAD.noSpeechMs);
});

Deno.test("turn end: a minute is the cap, as for the mic", () => {
  let out = vadStep(vadStart(), -20, 100);
  while (out.verdict === "listening") out = vadStep(out.state, -20, 100);
  assertEquals(out.verdict, "done");
  assertEquals(out.state.elapsedMs, VAD.maxMs);
  assert(VAD.maxMs <= 60_000);
});

Deno.test("copy: short, Drona's voice, says what the voice is", () => {
  for (const v of Object.values(TALK_COPY)) {
    assertFalse(v.includes("—"), v);
    assert(v.length <= 140, v);
  }
  assert(/Google/.test(TALK_COPY.privacy), "the privacy line names who makes the voice");
});

Deno.test("watchdog: a sentence that never says it finished moves on after its length and a margin", () => {
  // Read from the WAV's own header: rate x channels x bytes per sample.
  const wav = (rate: number, channels: number, seconds: number) => {
    const bps = rate * channels * 2;
    const b = new Uint8Array(44 + bps * seconds);
    const v = new DataView(b.buffer);
    v.setUint16(22, channels, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, bps, true);
    v.setUint16(34, 16, true);
    return b;
  };
  assertEquals(wavSeconds(wav(24000, 1, 4)), 4);
  assertEquals(wavSeconds(wav(16000, 1, 3)), 3, "another rate");
  assertEquals(wavSeconds(wav(48000, 2, 2)), 2, "stereo");
  assertEquals(wavSeconds(new Uint8Array(10)), 0);
  assertEquals(playWatchdogMs({ audioSeconds: 4, chars: 60 }), 7000, "the sound's own length + 3 s");
  // The phone's voice: no file, so from the words (about 14 characters a second).
  const phone = playWatchdogMs({ chars: 140 });
  assert(phone >= 10_000 && phone <= 14_000, `${phone}`);
  assert(playWatchdogMs({ chars: 0 }) >= 3000);
});

// Shipped dark: the Talk button shows only where the PostHog flag talk-mode
// says "on" (the owner first), so the code can ride a normal build or OTA.
Deno.test("flag: the Talk button shows only when the flag is on and the mic is there", () => {
  assertEquals(TALK_MODE_FLAG, "talk-mode");
  assert(talkButtonShows({ flag: "on", micAvailable: true, inWorkout: false }));
  assertFalse(talkButtonShows({ flag: "off", micAvailable: true, inWorkout: false }));
  assertFalse(talkButtonShows({ flag: null, micAvailable: true, inWorkout: false }), "not loaded yet: hidden");
  assertFalse(talkButtonShows({ flag: "on", micAvailable: false, inWorkout: false }));
  assertFalse(talkButtonShows({ flag: "on", micAvailable: true, inWorkout: true }), "not in the live-workout chat");
});

Deno.test("sentences: an ordinal or etc. at the end still ends the sentence", () => {
  assertEquals(nextSentences("Rest on the 1st of the month. Then go", false).ready, ["Rest on the 1st of the month."]);
  assertEquals(nextSentences("Eggs, paneer, dal, etc. Then rest", false).ready, ["Eggs, paneer, dal, etc."]);
});

Deno.test("never stuck: a reply that never starts, and a mic that keeps failing", () => {
  // A send the chat refused (a gate, a paywall) or a dead network.
  assert(REPLY_START_TIMEOUT_MS >= 15_000 && REPLY_START_TIMEOUT_MS <= 30_000);
  // Two mic failures in a row close talk mode with a message.
  assertEquals(MIC_FAILS_BEFORE_CLOSE, 2);
  assert(TALK_COPY.micFailed.length > 0 && !TALK_COPY.micFailed.includes("\u2014"));
});

// Live for everyone since 2026-11-29. A flag PostHog has not sent yet (the
// app read its flags before talk-mode existed, once a session) shows the
// button; only an explicit "off" hides it: the kill switch.
Deno.test("flag: not loaded means on; only an explicit off hides it", () => {
  assertEquals(TALK_MODE_FLAG_FALLBACK, "on");
  // The kill switch is the "off" variant at 100%: it reads as "off" and hides.
  assertFalse(talkButtonShows({ flag: "off", micAvailable: true, inWorkout: false }));
  // A flag PostHog has not sent reads as the fallback and shows.
  assert(talkButtonShows({ flag: TALK_MODE_FLAG_FALLBACK, micAvailable: true, inWorkout: false }));
});
