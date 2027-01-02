/**
 * Talk mode in Drona chat: hands-free, back and forth.
 *
 * The loop (components/voice/TalkMode.tsx): listen, and stop by itself when
 * the user goes quiet; write it out (the transcribe function); send it as a
 * spoken chat turn (`voice: true`: Haiku, 2 or 3 sentences); say the reply a
 * sentence at a time while the rest still streams in (the speak function,
 * Google's voice, or the phone's own when that fails); listen again.
 *
 * This file is the part with rules and no phone: where a streaming reply is
 * cut into sentences, when a turn has ended, and the words on screen. No
 * imports beyond the read-aloud text cleaner, so Deno tests it
 * (lib/talkMode.test.ts).
 */
import { speakableText } from './voiceSpeech';
import { tr } from './i18n.ts';

/** The speak function takes at most 400 characters; a little under, so a
 *  cleaned sentence never lands over it. */
export const TALK_MAX_SENTENCE_CHARS = 380;

/** A piece shorter than this ("Yes.", "Great!") goes with the next one: one
 *  voice call per sentence costs a round trip, and a lone word sounds cut. */
const MIN_PIECE_CHARS = 12;

// Not st or etc: "the 1st." and "and so on, etc." end sentences far more
// often in a coach's reply than "St." starts a name.
const ABBREVIATIONS = new Set(['dr', 'mr', 'mrs', 'ms', 'vs', 'e.g', 'i.e', 'approx']);

/** Raw pieces that end on a sentence end or a line end, and what is left. */
function cut(raw: string): { pieces: string[]; rest: string } {
  const pieces: string[] = [];
  let start = 0;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === '\n') {
      pieces.push(raw.slice(start, i));
      start = i + 1;
      continue;
    }
    if (c !== '.' && c !== '!' && c !== '?') continue;
    const next = raw[i + 1];
    // Only a mark followed by a space ends a sentence: 2.5 and x.y do not,
    // and a mark at the very end may still be "2." of "2.5".
    if (next === undefined || !/\s/.test(next)) continue;
    if (c === '.') {
      const word = /([A-Za-z.]+)$/.exec(raw.slice(start, i))?.[1]?.toLowerCase();
      if (word && ABBREVIATIONS.has(word)) continue;
    }
    pieces.push(raw.slice(start, i + 1));
    start = i + 1;
  }
  return { pieces, rest: raw.slice(start).replace(/^\s+/, "") };
}

/** A long sentence cut at a comma, else a space, under the cap. */
function split(sentence: string): string[] {
  const out: string[] = [];
  let s = sentence;
  while (s.length > TALK_MAX_SENTENCE_CHARS) {
    const head = s.slice(0, TALK_MAX_SENTENCE_CHARS);
    let at = head.lastIndexOf(', ');
    if (at > 0) at += 1;
    else at = head.lastIndexOf(' ');
    if (at <= 0) at = TALK_MAX_SENTENCE_CHARS;
    out.push(s.slice(0, at).trim());
    s = s.slice(at).trim();
  }
  if (s) out.push(s);
  return out;
}

/**
 * The sentences in `buffer` the voice can say now, and the text to keep for
 * later. While the reply streams (`final` false) only finished sentences are
 * ready, and a short last one waits for its neighbour; at the end, the rest
 * is said too. Markdown is cleaned to words (voiceSpeech.ts).
 */
export function nextSentences(buffer: string, final: boolean): { ready: string[]; rest: string } {
  const { pieces, rest } = cut(buffer);
  const raws = final && rest.trim() ? [...pieces, rest] : pieces;
  let held = final ? '' : rest;
  const ready: string[] = [];
  let acc = '';
  let accRaw = '';
  for (const raw of raws) {
    const clean = speakableText(raw, Number.MAX_SAFE_INTEGER);
    accRaw += (accRaw ? ' ' : '') + raw;
    if (!clean) continue;
    acc = acc ? `${acc} ${clean}` : clean;
    if (acc.length < MIN_PIECE_CHARS) continue;
    ready.push(...split(acc));
    acc = '';
    accRaw = '';
  }
  if (acc) {
    if (final) ready.push(...split(acc));
    // Too short to send alone while more is coming: back with the rest.
    else held = held ? `${accRaw} ${held}` : accRaw;
  }
  return { ready, rest: held };
}

/** A WAV's length, from its own header's byte rate (bytes 28-31): the speak
 *  function passes Google's file through as it came, so the rate is read,
 *  not assumed. 0 for anything too short to be a WAV. */
export function wavSeconds(bytes: Uint8Array): number {
  if (bytes.length <= 44) return 0;
  const byteRate = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(28, true);
  return byteRate > 0 ? (bytes.length - 44) / byteRate : 0;
}

/** How long a sentence may play before talk mode moves on without its
 *  "finished" (a call, Siri or a route change can swallow it): its own
 *  length and 3 s, or from the words for the phone's voice (about 14
 *  characters a second) and 4 s. */
export function playWatchdogMs(p: { audioSeconds?: number; chars: number }): number {
  if (p.audioSeconds && p.audioSeconds > 0) return Math.round(p.audioSeconds * 1000) + 3000;
  return Math.round((p.chars / 14) * 1000) + 4000;
}

/** A sent turn whose reply has not started by now (a send the chat refused,
 *  a dead network) goes back to listening with a message. */
export const REPLY_START_TIMEOUT_MS = 20_000;

/** The mic failing to start this many times in a row closes talk mode. */
export const MIC_FAILS_BEFORE_CLOSE = 2;

// ── When the user has finished speaking ────────────────────────────────────

export const VAD = {
  /** The meter level a voice reaches at the phone (lib/voiceInput VOICED_DB). */
  voicedDb: -40,
  /** At least this much speech before a quiet stretch can end the turn. */
  minVoicedMs: 300,
  /** This long quiet after speech ends the turn. */
  endQuietMs: 1500,
  /** No speech at all by now: nothing is sent, listen again. */
  noSpeechMs: 8000,
  /** The mic's own cap. */
  maxMs: 60_000,
} as const;

export interface VadState {
  elapsedMs: number;
  voicedMs: number;
  quietMs: number;
}

export function vadStart(): VadState {
  return { elapsedMs: 0, voicedMs: 0, quietMs: 0 };
}

/** One meter poll (dBFS, -160 silent to 0 loud). */
export function vadStep(
  s: VadState,
  db: number | undefined,
  stepMs: number,
): { state: VadState; verdict: 'listening' | 'done' | 'no_speech' } {
  const loud = typeof db === 'number' && Number.isFinite(db) && db >= VAD.voicedDb;
  const state: VadState = {
    elapsedMs: s.elapsedMs + stepMs,
    voicedMs: s.voicedMs + (loud ? stepMs : 0),
    quietMs: loud ? 0 : s.quietMs + stepMs,
  };
  const spoke = state.voicedMs >= VAD.minVoicedMs;
  if (state.elapsedMs >= VAD.maxMs) return { state, verdict: spoke ? 'done' : 'no_speech' };
  if (spoke && state.quietMs >= VAD.endQuietMs) return { state, verdict: 'done' };
  if (!spoke && state.elapsedMs >= VAD.noSpeechMs) return { state, verdict: 'no_speech' };
  return { state, verdict: 'listening' };
}

// ── Who sees it ────────────────────────────────────────────────────────────

/** PostHog flag (multivariate, id 1143684), "on" for everyone since
 *  2026-11-29. The kill switch is its "off" variant at 100%, which reads as
 *  "off". Do not switch the flag itself off: PostHog then sends no variant,
 *  which reads as TALK_MODE_FLAG_FALLBACK, and the button stays. */
export const TALK_MODE_FLAG = 'talk-mode';

/** What the button reads when PostHog has not sent the flag: on. The app
 *  reads its flags once a session, so a session started before talk-mode
 *  existed never sees it. Only an explicit "off" hides the button. */
export const TALK_MODE_FLAG_FALLBACK = 'on';

export function talkButtonShows(p: { flag: string | null; micAvailable: boolean; inWorkout: boolean }): boolean {
  return p.flag === 'on' && p.micAvailable && !p.inWorkout;
}

// ── Words on screen ────────────────────────────────────────────────────────

export const TALK_COPY = {
  button: tr('Talk'),
  buttonLabel: tr('Talk with Drona AI, hands-free'),
  starting: tr('Getting the mic ready'),
  listening: tr("I'm listening"),
  hearing: tr('Got it, one sec'),
  thinking: tr('Thinking'),
  speaking: tr('Tap to cut in'),
  noSpeech: tr("I didn't catch that. Go ahead."),
  failed: tr("That one didn't go through. Say it again."),
  micFailed: tr("The mic didn't start. Try the mic button, or type it."),
  end: tr('End'),
  privacy: tr("Google writes out what you say and reads Drona AI's replies aloud."),
} as const;
