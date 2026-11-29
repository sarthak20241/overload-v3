// Drona's streaming voice (talk mode and read-aloud), with a fake player, a
// fake phone voice and fake voice files: no phone, no network.
//
//   deno test --allow-all --unstable-sloppy-imports lib/speakerCore.test.ts
//
// What it pins: sentences play in order while the reply still streams; a
// failed voice file falls back to the phone's voice; "finished" comes once,
// after the last sentence of a done reply; a reset silences everything; and
// a late callback from a reset reply never touches the next one.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { createSentenceSpeaker, stopAllSpeakers, type SpeakerAudio, type SpeakerSpeech } from "./speakerCore.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

function fakes(opts: { failFile?: (text: string) => boolean } = {}) {
  const log: string[] = [];
  const players: { uri: string; finish: () => void; removed: boolean }[] = [];
  const speechCalls: { text: string; onDone?: () => void; onStopped?: () => void }[] = [];
  const audio: SpeakerAudio = {
    setAudioModeAsync: async () => {},
    createAudioPlayer: ({ uri }) => {
      let listener: ((st: { didJustFinish?: boolean }) => void) | null = null;
      const p = { uri, finish: () => listener?.({ didJustFinish: true }), removed: false };
      players.push(p);
      return {
        play: () => log.push(`play ${uri}`),
        pause: () => {},
        remove: () => { p.removed = true; },
        addListener: (_ev, fn) => {
          listener = fn;
          return { remove: () => { listener = null; } };
        },
      };
    },
  };
  const speech: SpeakerSpeech = {
    speak: (text, o) => {
      log.push(`phone ${text}`);
      speechCalls.push({ text, ...o });
    },
    stop: async () => {},
  };
  let n = 0;
  const fetchFile = async (text: string) =>
    opts.failFile?.(text) ? null : { uri: `file${n++}:${text.slice(0, 12)}`, seconds: 2 };
  return { log, players, speechCalls, audio, speech, fetchFile, deleteFile: () => {} };
}

Deno.test("speaker: finished sentences play in order while the reply still streams", async () => {
  const f = fakes();
  let finished = 0;
  const s = createSentenceSpeaker({ ...f, onFinished: () => finished++ });
  s.feed("Nice work on bench today. You hit 80", false);
  await settle();
  assertEquals(f.players.length, 1, "the first sentence plays before the reply is done");
  s.feed("Nice work on bench today. You hit 80 kilos for 8 reps.", true);
  await settle();
  assertEquals(f.players.length, 1, "the second waits for the first");
  f.players[0].finish();
  await settle();
  assertEquals(f.players.length, 2);
  assertEquals(finished, 0, "not finished while one still plays");
  f.players[1].finish();
  await settle();
  assertEquals(finished, 1, "finished once, after the last");
  s.dispose();
});

Deno.test("speaker: a sentence whose voice file fails is said with the phone's voice", async () => {
  const f = fakes({ failFile: (t) => t.startsWith("You hit") });
  const s = createSentenceSpeaker({ ...f });
  s.feed("Nice work on bench today. You hit 80 kilos for 8 reps.", true);
  await settle();
  f.players[0].finish();
  await settle();
  assertEquals(f.speechCalls.map((c) => c.text), ["You hit 80 kilos for 8 reps."]);
  s.dispose();
});

Deno.test("speaker: a late callback from a reset reply never touches the next one", async () => {
  const f = fakes({ failFile: () => true }); // every sentence on the phone's voice
  const s = createSentenceSpeaker({ ...f });
  s.feed("The old reply is still being said.", true);
  await settle();
  const old = f.speechCalls[0];
  s.reset();
  s.feed("A new reply starts here. And it goes on.", true);
  await settle();
  assertEquals(f.speechCalls.length, 2, "the new reply's first sentence is speaking");
  // The old sentence's stop arrives late, after the new one began.
  old.onStopped?.();
  await settle();
  assertEquals(f.speechCalls.length, 2, "the late stop did not skip ahead in the new reply");
  assert(s.busy(), "the new reply still holds its sentence");
  f.speechCalls[1].onDone?.();
  await settle();
  assertEquals(f.speechCalls.length, 3, "and it moves on when its own sentence ends");
  s.dispose();
});

Deno.test("speaker: reset silences the player and drops what was queued", async () => {
  const f = fakes();
  const s = createSentenceSpeaker({ ...f });
  s.feed("One sentence here. Two sentences here. Three sentences here.", true);
  await settle();
  assertEquals(f.players.length, 1);
  s.reset();
  assert(f.players[0].removed, "the playing one is stopped");
  assert(!s.busy());
  await settle();
  assertEquals(f.players.length, 1, "nothing queued plays after the reset");
  s.dispose();
});

Deno.test("speaker: one disposed and used again (a remount) is still stopped by stopAllSpeakers", async () => {
  const f = fakes();
  const s = createSentenceSpeaker({ ...f });
  s.dispose();
  s.feed("Back after a remount, still talking.", true);
  await settle();
  assertEquals(f.players.length, 1);
  stopAllSpeakers();
  assert(f.players[0].removed, "the mic's stop reaches it");
  s.dispose();
});
