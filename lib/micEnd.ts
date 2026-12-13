/**
 * When the mic closes by itself: the user has stopped talking.
 *
 * The mic button (components/voice/MicButton.tsx) reads the recorder's level
 * ten times a second and asks this file after each reading. Pure rules, no
 * imports, so Deno tests them (lib/micEnd.test.ts).
 *
 * A fixed level cannot tell a voice from a room: a gym with music on sits as
 * loud as a person talking in a quiet kitchen, and a mic waiting for "quiet"
 * there would never close. So "voice" is judged against two things learned
 * from the clip itself:
 *   floor  the room: drops at once to a lower reading, climbs slowly
 *   peak   the talker: the level their own voice has been reaching. Music
 *          well below it is not them.
 * A voice also lasts: a beat crosses the bar and is gone, so most of the last
 * 0.4 s must be over it. (Tuned on spoken clips mixed with hiss and with music
 * at 100 to 170 beats a minute, on both phones' meters.)
 *
 * When the phone writes the words out live (lib/liveWords.ts), new words are
 * proof of talking too, and hold the mic open while the level says quiet.
 */

export const MIC_END = {
  /** A reading this far over the room counts as a voice. */
  overFloorDb: 10,
  /** Never ask for less than this (near-silence wobbles by 10 dB) or more
   *  (a voice at the phone always gets here). */
  minVoiceDb: -50,
  maxVoiceDb: -14,
  /** And at least this far up from the room to the talker's own level: music
   *  with a beat swings far over its quiet moments, the talker further. */
  towardPeak: 0.5,
  /** The room level climbs this slowly, so talking does not become "the room". */
  floorRisePerSec: 1.5,
  peakFallPerSec: 1,
  /** The share of the way to a louder reading per poll: one dropped weight
   *  does not become the talker's level. */
  peakAttack: 0.3,
  /** A voice fills this many of its last readings (0.4 s); a drum beat or a
   *  dropped weight is over in one or two. */
  holdOf: 4,
  holdMin: 3,
  /** This much voice before a pause can close the mic. */
  minVoicedMs: 300,
  /** This long with no voice closes it. Long enough to think of the next
   *  food: once the words are in the box, the mic's place is the send arrow. */
  quietMs: 2500,
  /** Past that, this much more when the last readings are loud: they may have
   *  just started again. Bounded, so a beat in the room cannot hold it. */
  resumeMs: 400,
  /** New words on screen this recently keep it open. They land a beat late. */
  wordsHoldMs: 1200,
  /** In a room too loud to judge by level (`loudRoomDb`): words came, then none for this long.
   *  Only there. In a quieter one the level knows better: the phone's engine
   *  can fall silent under someone still talking (Hindi, a slow network). */
  wordsOnlyMs: 5000,
  loudRoomDb: -35,
  /** The meter reads nothing while words come (a phone that gives the sound to
   *  its speech engine only): words came, then none for this long. Longer than
   *  a pause in the voice, as words land late. */
  wordsNoMeterMs: 3500,
  /** Nothing said at all by now (not judged in a loud room). */
  noSpeechMs: 8000,
  /** The meter skips a reading now and then. Gone for longer than this, it
   *  may be missing a voice: that time never counts as "nothing said". */
  meterGapMs: 500,
} as const;

/** Below this the meter gave no reading (Android says -160 when asked twice
 *  in one buffer; a recorder just starting says the same). */
const NO_READING_DB = -100;

export interface MicEndState {
  /** Time the meter was working: "nothing said" is judged on this. */
  heardMs: number;
  /** Since the last reading. */
  gapMs: number;
  voicedMs: number;
  quietMs: number;
  /** The room (dBFS). Null until the first reading. */
  floor: number | null;
  /** The talker (dBFS). Null until a voice is heard. */
  peak: number | null;
  /** The last readings, newest last: over the bar or not. */
  recent: boolean[];
  /** Since the live words last changed. Null when none came. */
  sinceWordsMs: number | null;
  /** Voice since then: the phone may be missing words. */
  voicedSinceWordsMs: number;
  /** The meter has worked at least once. */
  metered: boolean;
  /** Words landed long after the last reading: the meter cannot hear them. */
  deaf: boolean;
}

export function micEndStart(): MicEndState {
  return { heardMs: 0, gapMs: 0, voicedMs: 0, quietMs: 0, floor: null, peak: null, recent: [], sinceWordsMs: null, voicedSinceWordsMs: 0, metered: false, deaf: false };
}

/**
 *   listening  keep recording
 *   done       they have finished: stop and write it out
 *   no_speech  nothing was said: stop, send nothing
 */
export type MicEndVerdict = 'listening' | 'done' | 'no_speech';

export function micEndStep(
  s: MicEndState,
  p: {
    /** The recorder's level (dBFS), if it gave one. */
    db: number | undefined;
    stepMs: number;
    /** The live words changed since the last step. */
    newWords: boolean;
    /** The phone is still writing words out (it did not stop or fail). */
    live: boolean;
  },
): { state: MicEndState; verdict: MicEndVerdict } {
  const db = typeof p.db === 'number' && Number.isFinite(p.db) && p.db > NO_READING_DB ? p.db : null;
  const sec = p.stepMs / 1000;

  let { floor, peak } = s;
  let { recent } = s;
  if (db !== null) {
    floor = floor === null ? db : db < floor ? db : Math.min(db, floor + MIC_END.floorRisePerSec * sec);
    const overRoom = Math.max(MIC_END.minVoiceDb, Math.min(MIC_END.maxVoiceDb, floor + MIC_END.overFloorDb));
    const overTalker = peak === null ? -Infinity : floor + (peak - floor) * MIC_END.towardPeak;
    const loud = db >= Math.max(overRoom, overTalker);
    recent = [...recent, loud].slice(-MIC_END.holdOf);
    if (peak !== null) peak -= MIC_END.peakFallPerSec * sec;
    if (loud) peak = peak === null ? db : db > peak ? peak + (db - peak) * MIC_END.peakAttack : peak;
  }

  const voice = db !== null ? recent.filter(Boolean).length >= MIC_END.holdMin : false;
  // A bottomed-out meter (-160) can be a phone that silences a quiet room, so
  // after talking it counts as a pause. No number at all says nothing.
  const blind = typeof p.db !== 'number' || !Number.isFinite(p.db);
  const gapMs = db === null ? s.gapMs + p.stepMs : 0;
  const state: MicEndState = {
    heardMs: s.heardMs + (gapMs <= MIC_END.meterGapMs ? p.stepMs : 0),
    gapMs,
    voicedMs: s.voicedMs + (voice ? p.stepMs : 0),
    // Time the meter could not hear is not quiet.
    quietMs: voice || (s.deaf && db !== null) ? 0 : s.quietMs + (blind ? 0 : p.stepMs),
    floor,
    peak,
    recent,
    sinceWordsMs: p.newWords ? 0 : s.sinceWordsMs === null ? null : s.sinceWordsMs + p.stepMs,
    voicedSinceWordsMs: p.newWords ? 0 : s.voicedSinceWordsMs + (voice ? p.stepMs : 0),
    metered: s.metered || db !== null,
    deaf: db === null && (s.deaf || (p.newWords && gapMs > MIC_END.wordsHoldMs)),
  };
  return { state, verdict: verdictOf(state, p.live) };
}

function verdictOf(s: MicEndState, live: boolean): MicEndVerdict {
  const words = s.sinceWordsMs !== null;
  // No level and no words: nothing to judge by. The tap and the minute cap
  // still end the clip, as they always did.
  if (!s.metered && !words) return 'listening';
  // Only the words to judge by. An engine that stopped says nothing either.
  if (words && (s.deaf || !s.metered)) return live && s.sinceWordsMs! >= MIC_END.wordsNoMeterMs ? 'done' : 'listening';
  const loudRoom = s.floor !== null && s.floor >= MIC_END.loudRoomDb;
  const spoke = s.voicedMs >= MIC_END.minVoicedMs || words;
  // In a loud room "no voice" may be a soft one under the music: throwing that
  // clip away is worse than waiting for the tap.
  // Nor on a reading that is missing or loud: their first word may be starting.
  if (!spoke) {
    const starting = s.gapMs > 0 || s.recent.includes(true);
    return s.heardMs >= MIC_END.noSpeechMs && !loudRoom && !starting ? 'no_speech' : 'listening';
  }
  const wordsStill = !words || s.sinceWordsMs! >= MIC_END.wordsHoldMs;
  // Loud again this very moment: wait the 0.2 s it takes to tell them from a
  // knock. (A missing reading keeps the last answer.)
  const starting = s.recent.slice(-2).includes(true);
  if (s.quietMs >= MIC_END.quietMs && wordsStill && !(starting && s.quietMs < MIC_END.quietMs + MIC_END.resumeMs)) return 'done';
  if (live && loudRoom && words && s.sinceWordsMs! >= MIC_END.wordsOnlyMs) return 'done';
  return 'listening';
}
