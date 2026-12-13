// The mic closes by itself when the user stops talking.
//
//   deno test --allow-all lib/micEnd.test.ts
//
// What it pins: a pause closes it in a quiet room AND in a loud gym; a short
// pause, a soft voice or a dropped weight does not; new words on screen hold
// it open; saying nothing sends nothing; a phone with no level meter keeps the
// old tap-to-stop mic.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { MIC_END, micEndStart, micEndStep, type MicEndVerdict } from "./micEnd.ts";

const POLL = 100;

/** Speech as the meter sees it: syllables near `loud`, dips between them. */
const talk = (ms: number, loud: number, room: number) =>
  Array.from({ length: ms / POLL }, (_, i) => Math.max(room, loud + [0, -4, -9, -2, -20, -6, -3, -24][i % 8]));
/** A room: wobbles `by` dB under `level`. */
const room = (ms: number, level: number, by = 4) =>
  Array.from({ length: ms / POLL }, (_, i) => level - ((i * 7) % 5) * (by / 4));

function play(levels: (number | undefined)[], o: { wordsAt?: number[]; live?: boolean } = {}): { verdict: MicEndVerdict; atMs: number } {
  let s = micEndStart();
  for (let i = 0; i < levels.length; i++) {
    const r = micEndStep(s, {
      db: levels[i],
      stepMs: POLL,
      newWords: o.wordsAt?.includes(i * POLL) ?? false,
      live: o.live ?? !!o.wordsAt,
    });
    s = r.state;
    if (r.verdict !== "listening") return { verdict: r.verdict, atMs: (i + 1) * POLL };
  }
  return { verdict: "listening", atMs: levels.length * POLL };
}

/** Closed within this of the pause it should close on. */
function closes(r: { verdict: MicEndVerdict; atMs: number }, talkEndsMs: number) {
  assertEquals(r.verdict, "done");
  assert(r.atMs > talkEndsMs + MIC_END.quietMs - 600, `closed too early, at ${r.atMs}`);
  // A beat landing at the very end may be them starting again: resumeMs more.
  assert(r.atMs <= talkEndsMs + MIC_END.quietMs + 200 + MIC_END.resumeMs, `closed too late, at ${r.atMs}`);
}

Deno.test("quiet room: closes after the pause", () => {
  closes(play([...room(500, -55), ...talk(4000, -18, -55), ...room(6000, -55)]), 4500);
});

Deno.test("talking from the first moment, before the room was ever heard", () => {
  closes(play([...talk(4000, -18, -55), ...room(6000, -55)]), 4000);
});

Deno.test("loud gym: music at -28 is not the talker at -10", () => {
  closes(play([...room(500, -28, 8), ...talk(5000, -10, -30), ...room(8000, -28, 8)]), 5500);
});

Deno.test("music that swings far over its own quiet parts is still not the talker", () => {
  closes(play([...room(500, -30, 14), ...talk(5000, -8, -35), ...room(8000, -30, 14)]), 5500);
});

Deno.test("a beat as loud as the talker is short, and a voice is not", () => {
  // 120 a minute: one or two loud readings, then the gap to the next.
  const beat = (ms: number) => Array.from({ length: ms / POLL }, (_, i) => [-16, -22, -34, -38, -38][i % 5]);
  const over = (a: number[], b: number[]) => a.map((x, i) => Math.max(x, b[i]));
  closes(play([...beat(500), ...over(talk(5000, -14, -50), beat(5000)), ...beat(8000)]), 5500);
});

Deno.test("long notes far over the music's own quiet moments are still under the talker", () => {
  const song = (ms: number) => Array.from({ length: ms / POLL }, (_, i) => (i % 12 < 9 ? -35 : -52));
  closes(play([...song(1200), ...talk(6000, -12, -35), ...song(8400)]), 7200);
});

Deno.test("the old fixed level would never have closed in that gym", () => {
  assert(room(8000, -28, 8).every((db) => db >= -40));
});

Deno.test("a pause to think keeps it open", () => {
  const r = play([...room(300, -55), ...talk(2000, -18, -55), ...room(1800, -55), ...talk(2000, -18, -55), ...room(5000, -55)]);
  closes(r, 6100);
});

Deno.test("they start again right at the end of the pause: not cut off", () => {
  const before = [...Array(3).fill(-55), ...Array(10).fill(-18), ...Array(24).fill(-55)];
  assertEquals(play([...before, -18, -18]).verdict, "listening");
  closes(play([...before, ...talk(2000, -18, -55), ...room(6000, -55)]), 3700 + 2000);
  // One knock there is not them, and does not hold it open.
  const knock = play([...before, -18, ...room(6000, -55)]);
  assertEquals(knock.verdict, "done");
  assert(knock.atMs <= 3700 + 600, `${knock.atMs}`);
});

Deno.test("a soft voice in a quiet room is a voice", () => {
  closes(play([...room(500, -62), ...talk(4000, -36, -62), ...room(6000, -62)]), 4500);
});

Deno.test("a voice that trails off is still followed", () => {
  closes(play([...room(300, -55), ...talk(2000, -12, -55), ...talk(3000, -24, -55), ...room(6000, -55)]), 5300);
});

Deno.test("a dropped weight does not turn the talker into the room", () => {
  const before = talk(2000, -27, -55);
  const after = talk(5000, -27, -55);
  const r = play([...room(300, -55), ...before, -1, ...after, ...room(6000, -55)]);
  closes(r, 7400);
});

Deno.test("a whole minute of talk is never cut", () => {
  assertEquals(play([...room(300, -50), ...talk(59000, -18, -50)]).verdict, "listening");
});

Deno.test("new words hold it open while the meter says quiet", () => {
  // A voice too soft for the meter: it stops at 4 s, the words run on to 6.2 s.
  const r = play([...room(300, -55), ...talk(3700, -18, -55), ...room(8000, -55)], { wordsAt: [1000, 2000, 3000, 4000, 5000, 6200] });
  assertEquals(r, { verdict: "done", atMs: 6200 + MIC_END.wordsHoldMs + POLL });
});

Deno.test("a room as loud as the talker: closed by the words stopping", () => {
  // Voices all around: as loud as the talker, and as steady.
  const loud = Array.from({ length: 200 }, (_, i) => [-11, -12, -11, -22][i % 4]);
  const r = play(loud, { wordsAt: [1000, 2000, 3000] });
  assertEquals(r.verdict, "done");
  assertEquals(r.atMs, 3000 + MIC_END.wordsOnlyMs + POLL);
  // The engine died instead: its silence proves nothing.
  assertEquals(play(loud, { wordsAt: [1000, 2000, 3000], live: false }).verdict, "listening");
});

Deno.test("the phone's engine falls silent under someone still talking: not cut off", () => {
  const r = play([...room(500, -50), ...talk(20000, -15, -50), ...room(6000, -50)], { wordsAt: [1000, 2000, 3000] });
  closes(r, 20500);
});

Deno.test("nothing said: closes, and says so", () => {
  assertEquals(play(room(10000, -55)), { verdict: "no_speech", atMs: MIC_END.noSpeechMs });
});

Deno.test("a soft voice under a loud room: never called silence, so the clip is not thrown away", () => {
  const under = talk(12000, -24, -30).map((db, i) => Math.max(db, room(12000, -27, 6)[i]));
  assertEquals(play(under).verdict, "listening");
  assertEquals(play(under, { live: true }).verdict, "listening");
});

Deno.test("a tap of noise is not speech", () => {
  assertEquals(play([...room(1000, -55), -20, ...room(9000, -55)]).verdict, "no_speech");
});

Deno.test("no level meter: the tap and the minute cap end it, as before", () => {
  assertEquals(play(Array(300).fill(undefined)).verdict, "listening");
  assertEquals(play(Array(300).fill(-160)).verdict, "listening");
});

Deno.test("Android's empty -160 readings between real ones change nothing", () => {
  const holes = (x: number[]) => x.flatMap((db, i) => (i % 3 === 2 ? [-160] : [db]));
  closes(play([...holes(room(600, -55)), ...holes(talk(4000, -18, -55)), ...holes(room(6000, -55))]), 4600);
});

Deno.test("the meter stops while someone talks: the clip is never thrown away as silence", () => {
  for (const gone of [undefined, -160]) {
    const r = play([...room(1500, -55), ...Array(300).fill(gone)]);
    assertEquals(r.verdict, "listening", `meter gave ${gone}`);
  }
});

Deno.test("no reading at all is not a pause: it cannot close the mic on a talker", () => {
  assertEquals(play([...room(300, -55), ...talk(3000, -18, -55), ...Array(300).fill(undefined)]).verdict, "listening");
});

Deno.test("the meter never works but the words come: closed by the words stopping", () => {
  // Seen on an Android phone: the recorder read -160 all the way while the
  // phone's engine wrote every word. The mic stayed open for the full minute.
  for (const gone of [undefined, -160]) {
    const dead = Array(300).fill(gone);
    const words = [1500, 2000, 2400, 5000];
    assertEquals(play(dead, { wordsAt: words }), { verdict: "done", atMs: 5000 + MIC_END.wordsNoMeterMs + POLL });
    assertEquals(play(dead, { wordsAt: words, live: false }).verdict, "listening", "the engine died: its silence proves nothing");
  }
});

Deno.test("the meter dies early and the words run on: a pause to think does not close it", () => {
  const r = play([...room(300, -50), ...Array(300).fill(-160)], { wordsAt: [2000, 3000, 5000, 8000] });
  assertEquals(r, { verdict: "done", atMs: 8000 + MIC_END.wordsNoMeterMs + POLL });
});

Deno.test("a meter that comes back starts its own count of the quiet", () => {
  const r = play([...room(300, -50), ...Array(80).fill(-160), ...room(9000, -50)], { wordsAt: [2000, 4000, 6000, 8000] });
  assertEquals(r.verdict, "done");
  assert(r.atMs >= 8300 + MIC_END.quietMs && r.atMs <= 8300 + MIC_END.quietMs + 300, `${r.atMs}`);
});

Deno.test("a phone that goes fully silent (-160) after the talking still closes", () => {
  closes(play([...room(300, -55), ...talk(3000, -18, -55), ...Array(100).fill(-160)]), 3300);
});

Deno.test("nothing said on Android, with its empty readings: still closes on time", () => {
  const holes = room(10000, -55).map((db, i) => (i % 3 === 2 ? -160 : db));
  assertEquals(play(holes), { verdict: "no_speech", atMs: MIC_END.noSpeechMs });
});

Deno.test("the first word right at the limit is not thrown away", () => {
  const before = room(MIC_END.noSpeechMs - 100, -55);
  // The meter skips a beat just as they start.
  for (const gone of [undefined, -160]) {
    closes(play([...before, gone, gone, ...talk(3000, -18, -55), ...room(6000, -55)]), MIC_END.noSpeechMs + 3100);
  }
  // Or it reads fine, and their voice has not lasted long enough to count yet.
  closes(play([...before, ...talk(3000, -18, -55), ...room(6000, -55)]), MIC_END.noSpeechMs + 2900);
});

Deno.test("voice since the last new words: counts talking only, and new words clear it", () => {
  let s = micEndStart();
  const step = (db: number, newWords = false) => (s = micEndStep(s, { db, stepMs: POLL, newWords, live: true }).state);
  room(500, -55).forEach((db) => step(db));
  talk(2000, -18, -55).forEach((db) => step(db));
  assert(s.voicedSinceWordsMs >= 1200, `${s.voicedSinceWordsMs}`);
  step(-18, true);
  assertEquals(s.voicedSinceWordsMs, 0);
  room(2000, -55).forEach((db) => step(db));
  assert(s.voicedSinceWordsMs <= 300, `${s.voicedSinceWordsMs}`);
});
