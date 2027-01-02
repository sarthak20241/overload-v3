/**
 * Words on screen while the user talks: the rules, with no native imports
 * (Deno tests them, lib/liveWords.test.ts). The phone's speech engine is
 * components/voice/liveSpeech.ts; the box is components/voice/useMicDraft.ts.
 *
 * The phone's words are the answer (phoneHeardAll): nothing is uploaded, so
 * it is free, quick and works with no signal. The recording goes to the
 * server only when the phone could not do it: no engine, an engine that
 * failed, or one that fell silent under someone still talking. If the server
 * cannot answer either, what the phone did write is kept.
 */
import { insertTranscript, type TranscribeOutcome } from './voiceInput';
import { tr } from './i18n.ts';

export interface LiveWords {
  /** Everything from before the engine was last started again. A new start
   *  never repeats it, so it is never compared with what comes now. */
  before: string;
  /** Phrases the phone has finished with. */
  done: string;
  /** The phrase it is still changing. */
  now: string;
  /** The engine once stopped inside a phrase: what was said around then may
   *  be missing. */
  cut: boolean;
}

export const NO_WORDS: LiveWords = { before: '', done: '', now: '', cut: false };

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const join = (a: string, b: string) => (a && b ? `${a} ${b}` : a || b);
const keys = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);

/** Only capitals or punctuation differ: proof that the phone tidied up, not
 *  that it heard more. */
export function sameWords(a: string | null, b: string): boolean {
  return keys(a ?? '').join(' ') === keys(b).join(' ');
}

/** `next` is `done` said again with more on the end: some engines send the
 *  whole clip each time, some only the newest phrase. A few words may have
 *  been corrected since, but not the last one: "I had two bananas" is not
 *  "I had two eggs" said again, and repeated words on screen are easier to
 *  mend than lost ones. */
function carriesOn(done: string, next: string): boolean {
  const a = keys(done);
  const b = keys(next);
  if (a.length === 0 || b.length < a.length) return false;
  const same = a.filter((w, i) => b[i] === w).length;
  return b[a.length - 1] === a[a.length - 1] && same / a.length >= 0.6;
}

/** The engine dropped its phrase and began another without saying so (iOS
 *  does this after a pause). A correction keeps its first word or its length. */
function startedOver(now: string, next: string): boolean {
  const a = keys(now);
  const b = keys(next);
  return a.length >= 3 && b.length * 2 <= a.length && a[0] !== b[0];
}

/** One result from the phone. `closed`: a finished phrase is never sent again
 *  (Android sends each piece of the clip once), so nothing is compared. */
export function liveStep(s: LiveWords, r: { text: string; isFinal: boolean; closed?: boolean }): LiveWords {
  const text = clean(r.text);
  if (!text) return r.isFinal && s.now ? { ...s, done: join(s.done, s.now), now: '' } : s;
  let done = s.done;
  if (!r.closed && carriesOn(done, text)) done = '';
  else if (startedOver(s.now, text)) done = join(done, s.now);
  return r.isFinal ? { ...s, done: join(done, text), now: '' } : { ...s, done, now: text };
}

/** The engine stopped and is being started again: keep all it wrote. */
export function liveRestart(s: LiveWords): LiveWords {
  return { before: liveText(s), done: '', now: '', cut: s.cut || s.now !== '' };
}

export function liveText(s: LiveWords): string {
  return join(s.before, join(s.done, s.now));
}

/** The end of a long draft, cut at a word: the newest words are the ones the
 *  user is checking, and a one-line box shows only its start. */
export function tailOf(text: string, chars: number): string {
  if (text.length <= chars) return text;
  const at = text.length - chars;
  const cut = text.slice(at);
  // Already at the start of a word: nothing to drop.
  const space = text[at - 1] === ' ' ? -1 : cut.indexOf(' ');
  return `… ${(space >= 0 ? cut.slice(space + 1) : cut).trim()}`;
}

/** What the box shows: what is typed, then the draft. `live` null: no clip. */
export function boxWithDraft(typed: string, live: string | null, p: { max?: number; tail: number }): string {
  if (!live) return typed;
  return tailOf(insertTranscript(typed, live, p.max), p.tail);
}

/** The words no longer fit in the box: the rest of what they say is cut. */
export function draftIsFull(typed: string, live: string | null, max: number | undefined): boolean {
  return !!live && !!max && insertTranscript(typed, live).length > max;
}

/** The language the phone listens for. In India always English (India): it
 *  writes Latin letters, as the app and the server do, and a Hindi phone
 *  would write Devanagari. Elsewhere, the phone's own. */
export function liveLang(locale: string | undefined, timeZone: string | undefined): string {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta' || /[-_]IN$/i.test(locale ?? '')) return 'en-IN';
  const m = /^([a-z]{2,3})(?:[-_][A-Za-z]{4})?[-_]([A-Z]{2})$/.exec(locale ?? '');
  return m ? `${m[1]}-${m[2]}` : LIVE_FALLBACK_LANG;
}

/** Tried once when the phone does not know `liveLang`'s answer. */
export const LIVE_FALLBACK_LANG = 'en-US';

/** Errors after which starting the engine again cannot help. */
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'network', 'interrupted']);
/** A run shorter than this is an engine that does not work here, not a pause. */
const MIN_RUN_MS = 1500;
const MAX_RESTARTS = 5;

/** The engine ended while the mic is still open: start it again? */
export function liveRestarts(p: { error: string | null; ranMs: number; restarts: number }): boolean {
  if (p.error && FATAL.has(p.error)) return false;
  return p.ranMs >= MIN_RUN_MS && p.restarts < MAX_RESTARTS;
}

/** An iPhone can say it does this itself while its speech files are not on it
 *  yet: the engine then fails at once. Apple's speech service is the one
 *  retry, as the permission text says. */
const NOT_ON_PHONE = new Set(['audio-capture', 'service-not-allowed', 'network']);
export function liveTriesService(p: { onDevice: boolean; error: string | null; heard: boolean }): boolean {
  return p.onDevice && !p.heard && !!p.error && NOT_ON_PHONE.has(p.error);
}

/** The talker may go on this long past the last new words before the phone is
 *  taken to have missed some. Words land a beat behind the voice. */
export const MISSED_VOICE_MS = 2500;

/** The engine ended in time after the mic closed. `pending`: its last phrase
 *  was still open then. `cut`: LiveWords.cut. */
export function finishedClean(p: { error: string | null; pending: boolean; cut?: boolean }): boolean {
  if (p.cut || p.pending) return false;
  return p.error === null || p.error === 'no-speech';
}

/** The phone wrote it all down: use its words, send nothing. */
export function phoneHeardAll(p: {
  words: string | null;
  /** The engine was still listening when the mic closed. */
  running: boolean;
  /** It ended by itself after that, so its last words are in. */
  finished: boolean;
  /** Voice heard since the last new words (lib/micEnd.ts). */
  voicedSinceWordsMs: number;
}): boolean {
  return !!p.words && p.running && p.finished && p.voicedSinceWordsMs <= MISSED_VOICE_MS;
}

/** The server gave no text. The draft to keep, or null for none. Kept also
 *  when the server heard nothing: they saw those words, and nothing is sent
 *  until they check them. A plan
 *  without in-app voice, or no sign-in, keeps nothing. */
export function draftToKeep(out: TranscribeOutcome, draft: string | null): string | null {
  if (out.ok || !draft) return null;
  return out.kind === 'no_access' || out.kind === 'signed_out' ? null : draft;
}

export const LIVE_COPY = {
  /** Shown with a kept draft. */
  kept: tr("That's what your phone heard. Check it before you send."),
  /** The box is full while they still talk. */
  full: tr('The box is full. Send this, then say the rest.'),
} as const;
