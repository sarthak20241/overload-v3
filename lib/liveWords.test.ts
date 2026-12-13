// Words on screen while the user talks, from the phone's own speech engine.
//
//   deno test --allow-all --unstable-sloppy-imports lib/liveWords.test.ts
//
// What it pins: phrases join up whichever way the phone sends them; a
// correction replaces, never repeats; the box shows typed text, then the
// draft, and the newest words when it is long; India always hears Latin
// letters; a server that cannot answer leaves the draft, a plan without voice
// leaves nothing; an engine that does not work here is not retried for ever.

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import {
  boxWithDraft,
  draftIsFull,
  draftToKeep,
  finishedClean,
  phoneHeardAll,
  liveLang,
  liveRestart,
  liveRestarts,
  liveStep,
  liveText,
  liveTriesService,
  NO_WORDS,
  sameWords,
  tailOf,
} from "./liveWords.ts";
import { transcribeOutcome } from "./voiceInput.ts";

const hear = (...r: [string, boolean?][]) =>
  liveText(r.reduce((s, [text, isFinal]) => liveStep(s, { text, isFinal: !!isFinal }), NO_WORDS));

Deno.test("words grow and are corrected in place", () => {
  assertEquals(hear(["two"], ["two X"], ["two eggs"], ["2 eggs and"], ["2 eggs and toast"]), "2 eggs and toast");
});

Deno.test("Android: each finished phrase, then a new one", () => {
  assertEquals(hear(["two eggs"], ["two eggs", true], ["and"], ["and a banana"], ["and a banana", true]), "two eggs and a banana");
});

Deno.test("two finished phrases that begin alike are both kept", () => {
  const said: [string, boolean?][] = [["I had two eggs", true], ["I had"], ["I had two bananas"], ["I had two bananas", true]];
  assertEquals(hear(...said), "I had two eggs I had two bananas");
  // Android: a finished phrase is closed, so even the same words said again stay.
  const android = (...r: [string, boolean?][]) =>
    liveText(r.reduce((s, [text, isFinal]) => liveStep(s, { text, isFinal: !!isFinal, closed: true }), NO_WORDS));
  assertEquals(android(...said), "I had two eggs I had two bananas");
  assertEquals(android(["one roti", true], ["one roti and dal"], ["one roti and dal", true]), "one roti one roti and dal");
});

Deno.test("iOS 18: a leading space, and the last phrase again at the end", () => {
  assertEquals(hear(["two eggs", true], [" and toast"], [" and toast", true], [" ", true]), "two eggs and toast");
});

Deno.test("an engine that sends the whole clip each time is not doubled", () => {
  assertEquals(hear(["two eggs", true], ["Two eggs and a banana"], ["Two eggs, and a banana", true]), "Two eggs, and a banana");
});

Deno.test("an engine that drops its phrase without saying so loses nothing", () => {
  assertEquals(hear(["I had two eggs and toast"], ["with"], ["with black coffee"]), "I had two eggs and toast with black coffee");
});

Deno.test("a short correction is not a new phrase", () => {
  assertEquals(hear(["to eggs"], ["two"], ["two eggs"]), "two eggs");
});

Deno.test("started again: the last phrase stays", () => {
  let s = liveStep(NO_WORDS, { text: "two eggs", isFinal: false });
  s = liveRestart(s);
  assertEquals(liveText(liveStep(s, { text: "and a banana", isFinal: false })), "two eggs and a banana");
});

Deno.test("started again: a new phrase that begins like the last one does not replace it", () => {
  let s = liveStep(NO_WORDS, { text: "I had two eggs", isFinal: true });
  s = liveRestart(s);
  s = liveStep(s, { text: "I had two bananas", isFinal: false });
  assertEquals(liveText(s), "I had two eggs I had two bananas");
  // Inside the new run, an engine that repeats itself is still not doubled.
  s = liveStep(s, { text: "I had two bananas", isFinal: true });
  s = liveStep(s, { text: "I had two bananas and milk", isFinal: true });
  assertEquals(liveText(s), "I had two eggs I had two bananas and milk");
});

Deno.test("the box: typed text, then the draft", () => {
  assertEquals(boxWithDraft("2 eggs", null, { tail: 100 }), "2 eggs");
  assertEquals(boxWithDraft("2 eggs", "and toast", { tail: 100 }), "2 eggs and toast");
  assertEquals(boxWithDraft("", "two roti", { tail: 100 }), "two roti");
});

Deno.test("a long draft shows its newest words, cut at a word", () => {
  assertEquals(tailOf("two eggs and a banana with milk", 16), "… banana with milk");
  assertEquals(tailOf("short", 16), "short");
  // Nothing live: the user's own long text is theirs to scroll, never cut.
  const typed = "x ".repeat(200);
  assertEquals(boxWithDraft(typed, null, { tail: 30 }), typed);
});

Deno.test("the box is full: the talker is told, once their words no longer fit", () => {
  assertFalse(draftIsFull("I had", "two eggs", 14));
  assert(draftIsFull("I had", "two eggs and", 14));
  assertFalse(draftIsFull("I had", null, 14));
  assertFalse(draftIsFull("I had", "two eggs and more", undefined));
});

Deno.test("language: English (India) in India, else the phone's own", () => {
  assertEquals(liveLang("hi-IN", "Asia/Kolkata"), "en-IN");
  assertEquals(liveLang("en-US", "Asia/Calcutta"), "en-IN");
  assertEquals(liveLang("en-IN", "Europe/London"), "en-IN");
  assertEquals(liveLang("en-GB", "Europe/London"), "en-GB");
  assertEquals(liveLang("zh-Hant-TW", "Asia/Taipei"), "zh-TW");
  assertEquals(liveLang("en", "America/New_York"), "en-US");
  assertEquals(liveLang(undefined, undefined), "en-US");
});

Deno.test("the phone's words are used as they are when it heard it all", () => {
  assert(phoneHeardAll({ words: "two eggs", running: true, finished: true, voicedSinceWordsMs: 800 }));
  // Nothing written, the engine failed, or it fell silent under the talker.
  assertFalse(phoneHeardAll({ words: null, running: true, finished: true, voicedSinceWordsMs: 0 }));
  assertFalse(phoneHeardAll({ words: "", running: true, finished: true, voicedSinceWordsMs: 0 }));
  assertFalse(phoneHeardAll({ words: "two eggs", running: false, finished: true, voicedSinceWordsMs: 0 }));
  assertFalse(phoneHeardAll({ words: "two eggs", running: true, finished: true, voicedSinceWordsMs: 6000 }));
  // It never got to write its last words.
  assertFalse(phoneHeardAll({ words: "two eggs", running: true, finished: false, voicedSinceWordsMs: 0 }));
});

Deno.test("how the engine ended: only a clean end means its words are all in", () => {
  assert(finishedClean({ error: null, pending: false }));
  // Ended without a fault, but its last phrase was never settled ("nomatch").
  assertFalse(finishedClean({ error: null, pending: true }));
  // "No speech" after the last finished phrase is just the quiet at the end;
  // with a phrase still open, that phrase was never settled.
  assert(finishedClean({ error: "no-speech", pending: false }));
  assertFalse(finishedClean({ error: "no-speech", pending: true }));
  assertFalse(finishedClean({ error: "network", pending: false }));
  assertFalse(finishedClean({ error: null, pending: false, cut: true }));
});

Deno.test("an engine that stopped inside a phrase may have missed words, whatever came after", () => {
  let s = liveRestart(liveStep(NO_WORDS, { text: "I had two eggs", isFinal: false }));
  assert(s.cut);
  s = liveStep(s, { text: "with coffee", isFinal: true });
  assert(liveRestart(s).cut, "still so after a clean restart");
  // Stopped after a finished phrase: nothing was cut.
  assertFalse(liveRestart(liveStep(NO_WORDS, { text: "I had two eggs", isFinal: true })).cut);
});

Deno.test("a capital or a full stop is not a new word", () => {
  assert(sameWords("two eggs", "Two eggs."));
  assertFalse(sameWords("two eggs", "Two eggs and toast."));
  assertFalse(sameWords(null, "two"));
});

Deno.test("the server could not answer: the draft is kept", () => {
  const draft = "two eggs";
  assertEquals(draftToKeep(transcribeOutcome(0, null), draft), draft);
  assertEquals(draftToKeep(transcribeOutcome(429, { retry_after_seconds: 60 }), draft), draft);
  assertEquals(draftToKeep(transcribeOutcome(502, { error: "stt_failed", reason: "vendor_busy" }), draft), draft);
  assertEquals(draftToKeep(transcribeOutcome(200, { text: "" }), draft), draft);
  assertEquals(draftToKeep(transcribeOutcome(0, null), null), null);
});

Deno.test("the server's text wins, and a plan without voice keeps nothing", () => {
  assertEquals(draftToKeep(transcribeOutcome(200, { text: "2 eggs" }), "to eggs"), null);
  assertEquals(draftToKeep(transcribeOutcome(402, { error: "pro_required" }), "two eggs"), null);
  assertEquals(draftToKeep(transcribeOutcome(401, null), "two eggs"), null);
});

Deno.test("an engine that ended is started again only when that can help", () => {
  assert(liveRestarts({ error: null, ranMs: 8000, restarts: 0 }));
  assert(liveRestarts({ error: "no-speech", ranMs: 5000, restarts: 1 }));
  assertFalse(liveRestarts({ error: "not-allowed", ranMs: 5000, restarts: 0 }));
  assertFalse(liveRestarts({ error: "network", ranMs: 5000, restarts: 0 }));
  assertFalse(liveRestarts({ error: null, ranMs: 200, restarts: 0 }));
  assertFalse(liveRestarts({ error: null, ranMs: 8000, restarts: 5 }));
});

Deno.test("an iPhone without its speech files gets one try with Apple's service", () => {
  assert(liveTriesService({ onDevice: true, error: "audio-capture", heard: false }));
  assert(liveTriesService({ onDevice: true, error: "service-not-allowed", heard: false }));
  // Already on the service, it worked until now, or the person said no.
  assertFalse(liveTriesService({ onDevice: false, error: "audio-capture", heard: false }));
  assertFalse(liveTriesService({ onDevice: true, error: "audio-capture", heard: true }));
  assertFalse(liveTriesService({ onDevice: true, error: "not-allowed", heard: false }));
  assertFalse(liveTriesService({ onDevice: true, error: null, heard: false }));
});
