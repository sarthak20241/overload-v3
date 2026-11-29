/**
 * Drona's voice for a reply that is still streaming: talk mode and the chat's
 * read-aloud both use it.
 *
 *   feed(text so far, done?) -> finished sentences (lib/talkMode nextSentences)
 *   -> each one asked of the speak function at once (Google's voice,
 *   lib/voiceTts) -> played in order with expo-audio
 *
 * So the voice starts about a sentence after Drona starts writing, not after
 * the whole reply. A sentence whose voice fails (busy, the day's cap, no
 * network) is said with the phone's own voice, so the reply is never cut.
 * Each sentence moves on exactly once: its "finished", an error, a stop, or a
 * watchdog of its own length (a call or Siri can swallow "finished").
 *
 * No React and no native imports, so Deno tests it (lib/speakerCore.test.ts);
 * components/voice/sentenceSpeaker.ts gives it the real voice file calls.
 * stopAllSpeakers() silences every live one (the mic calls it before it
 * records).
 */
import { nextSentences, playWatchdogMs } from './talkMode';

/** The parts of expo-audio this uses (a fake in lib/speakerCore.test.ts). */
export interface SpeakerAudio {
  setAudioModeAsync(mode: { allowsRecording: boolean; playsInSilentMode: boolean }): Promise<void>;
  createAudioPlayer(src: { uri: string }): {
    play(): void;
    pause(): void;
    remove(): void;
    addListener(ev: 'playbackStatusUpdate', fn: (st: { didJustFinish?: boolean }) => void): { remove(): void };
  };
}
/** The parts of expo-speech this uses. */
export interface SpeakerSpeech {
  speak(text: string, opts: { onDone?: () => void; onStopped?: () => void; onError?: () => void }): void;
  stop(): Promise<void>;
}

interface Queued {
  text: string;
  file: Promise<{ uri: string; seconds: number } | null>;
}

export interface SentenceSpeaker {
  /** The reply as far as it has streamed. `done`: nothing more is coming. */
  feed(text: string, done: boolean): void;
  /** Silence it and forget the reply (a new reply, a cut-in, a close). */
  reset(): void;
  /** True while a sentence is waiting or playing. */
  busy(): boolean;
}

const live = new Set<SentenceSpeaker>();

export function stopAllSpeakers() {
  for (const s of live) s.reset();
}

export function createSentenceSpeaker(deps: {
  audio: SpeakerAudio | null;
  speech: SpeakerSpeech | null;
  /** One sentence to a playable file (lib/voiceTts speechFile), or null. */
  fetchFile: (text: string, signal: AbortSignal) => Promise<{ uri: string; seconds: number } | null>;
  deleteFile: (uri: string | null | undefined) => void;
  /** The first sentence starts playing. */
  onSpeaking?: () => void;
  /** Everything fed has been said and `done` was given. */
  onFinished?: () => void;
}): SentenceSpeaker & { dispose(): void } {
  // A generation number guards every async step: a reset drops whatever an
  // older reply was still doing.
  let gen = 0;
  let seen = 0;
  let buffer = '';
  let done = false;
  let queue: Queued[] = [];
  let playing = false;
  let abort: AbortController | null = null;
  let player: ReturnType<SpeakerAudio['createAudioPlayer']> | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let finishedSent = false;
  // The phone's voice was used for this reply (so a reset stops it).
  let usedSpeech = false;

  const silence = () => {
    if (watchdog) clearTimeout(watchdog);
    watchdog = null;
    abort?.abort();
    abort = null;
    const p = player;
    player = null;
    if (p) {
      try {
        p.pause();
        p.remove();
      } catch {
        /* already gone */
      }
    }
    if (usedSpeech && deps.speech) void deps.speech.stop().catch(() => {});
    usedSpeech = false;
    for (const q of queue) void q.file.then((f) => deps.deleteFile(f?.uri));
    queue = [];
    playing = false;
  };

  const playNext = async () => {
    const g = gen;
    if (playing) return;
    const item = queue.shift();
    if (!item) {
      if (done && !buffer.trim() && !finishedSent) {
        finishedSent = true;
        deps.onFinished?.();
      }
      return;
    }
    playing = true;
    deps.onSpeaking?.();
    const got = await item.file;
    const uri = got?.uri ?? null;
    if (g !== gen) return void deps.deleteFile(uri);
    let moved = false;
    let cleanup = () => {};
    const next = () => {
      if (moved) return;
      moved = true;
      // A late callback from a reply that was reset (the phone voice's
      // onStopped comes after stop()) must not touch the new reply's state.
      if (g !== gen) return;
      if (watchdog) clearTimeout(watchdog);
      watchdog = null;
      cleanup();
      playing = false;
      void playNext();
    };
    watchdog = setTimeout(next, playWatchdogMs({ audioSeconds: got?.seconds, chars: item.text.length }));
    if (uri && deps.audio) {
      try {
        // Playback, not the earpiece: recording mode routes iOS sound there.
        await deps.audio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (g !== gen) return void deps.deleteFile(uri);
        const p = deps.audio.createAudioPlayer({ uri });
        player = p;
        const sub = p.addListener('playbackStatusUpdate', (st: { didJustFinish?: boolean }) => {
          if (st.didJustFinish) next();
        });
        cleanup = () => {
          sub.remove();
          try {
            p.remove();
          } catch {
            /* gone */
          }
          if (player === p) player = null;
          deps.deleteFile(uri);
        };
        p.play();
        return;
      } catch {
        deps.deleteFile(uri);
      }
    }
    // The phone's own voice for this sentence.
    if (!deps.speech) return next();
    usedSpeech = true;
    deps.speech.speak(item.text, { onDone: next, onStopped: next, onError: next });
  };

  const self = {
    feed(text: string, isDone: boolean) {
      // Back in the live set if a remount disposed it: the mic's
      // stopAllSpeakers() must always reach a speaker that talks.
      live.add(self);
      // The typewriter only grows the text; if it ever shrinks, nothing is
      // said twice.
      if (text.length < seen) seen = text.length;
      const fresh = text.slice(seen);
      seen = text.length;
      done = isDone;
      const { ready, rest } = nextSentences(buffer + fresh, isDone);
      buffer = rest;
      if (ready.length) {
        if (!abort) abort = new AbortController();
        const signal = abort.signal;
        for (const t of ready) queue.push({ text: t, file: deps.fetchFile(t, signal) });
      }
      void playNext();
    },
    reset() {
      gen++;
      silence();
      seen = 0;
      buffer = '';
      done = false;
      finishedSent = false;
    },
    busy() {
      return playing || queue.length > 0;
    },
    dispose() {
      self.reset();
      live.delete(self);
    },
  };
  live.add(self);
  return self;
}
