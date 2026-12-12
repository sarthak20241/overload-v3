/**
 * The phone's own speech engine, beside the recorder: it writes out words
 * while the user talks (lib/liveWords.ts). It only ever adds. The recording
 * is expo-audio's and does not depend on it, so a phone with no engine, no
 * language pack or no permission has the mic it always had.
 *
 * iOS: SFSpeechRecognizer, on the phone itself when its speech files are there
 * (else Apple's service, see liveTriesService). The audio session is asked for
 * exactly as expo-audio sets it, so starting this does not disturb the
 * recorder.
 * Android 13+: the phone's recognizer, fed by this app's own microphone stream.
 * Below 13 the recognizer opens the microphone itself and would fight the
 * recorder for it, so it is not used.
 *
 * Asked of the native side first: a store build from before it (1.0.7 builds
 * 158 and 161, 1.0.6) has no module, and importing the package there throws.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import {
  LIVE_FALLBACK_LANG,
  liveLang,
  liveRestart,
  liveRestarts,
  liveStep,
  liveText,
  liveTriesService,
  NO_WORDS,
  type LiveWords,
} from '@/lib/liveWords';

type Speech = (typeof import('expo-speech-recognition'))['ExpoSpeechRecognitionModule'];

let speechModule: Speech | null | undefined;
function loadSpeech(): Speech | null {
  if (speechModule !== undefined) return speechModule;
  const supported = Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 33);
  if (!supported || !requireOptionalNativeModule('ExpoSpeechRecognition')) return (speechModule = null);
  try {
    speechModule = (require('expo-speech-recognition') as typeof import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
  } catch {
    speechModule = null;
  }
  return speechModule;
}

/** This build and phone can write words out live (permission not asked yet). */
export function liveSpeechSupported(): boolean {
  return !!loadSpeech();
}

/**
 * May the phone write words out? On iOS the first call asks (the phone asks
 * once, ever). Never throws; a "no" means recording without live words.
 * Call it after the microphone is allowed.
 */
export async function liveSpeechReady(): Promise<boolean> {
  const speech = loadSpeech();
  if (!speech) return false;
  try {
    if (Platform.OS === 'ios') {
      let p = await speech.getSpeechRecognizerPermissionsAsync();
      if (!p.granted && p.status === 'undetermined') p = await speech.requestSpeechRecognizerPermissionsAsync();
      if (!p.granted) return false;
    }
    return speech.isRecognitionAvailable();
  } catch {
    return false;
  }
}

export interface LiveSession {
  /** Still listening (not failed, not stopped). */
  running(): boolean;
  /** Stop, and wait until the engine has let go of the microphone. */
  stop(): Promise<void>;
}

/** The engine lets go in a few ms; never hold the user's clip for longer. */
const STOP_BUDGET_MS = 400;

/** On the phone itself where it can (iOS). Off for the rest of this app run
 *  once the phone's own speech files turned out to be missing. Android's
 *  default engine picks for itself: asked to stay on the phone, it fails. */
let onDevice = Platform.OS === 'ios';

/** Start writing words out. `onWords` gets the whole draft so far. */
export function startLiveSpeech(onWords: (text: string) => void): LiveSession {
  const speech = loadSpeech();
  if (!speech) return { running: () => false, stop: async () => {} };

  const intl = Intl.DateTimeFormat().resolvedOptions();
  let lang = liveLang(intl.locale, intl.timeZone);
  let words: LiveWords = NO_WORDS;
  let shown = '';
  let active = true;
  let startedAt = 0;
  let restarts = 0;
  let lastError: string | null = null;
  let onEnd: (() => void) | null = null;

  const run = () => {
    startedAt = Date.now();
    lastError = null;
    speech.start({
      lang,
      interimResults: true,
      // Also what makes Android 13+ feed the recognizer from this app's own
      // stream (EXTRA_AUDIO_SOURCE in ExpoSpeechService.kt) and not open the
      // microphone against the recorder. Do not turn it off.
      continuous: true,
      maxAlternatives: 1,
      requiresOnDeviceRecognition: onDevice,
      iosTaskHint: 'dictation',
      // What expo-audio sets for a recording (AudioModule.swift).
      iosCategory: { category: 'playAndRecord', categoryOptions: ['allowBluetooth'], mode: 'default' },
    });
  };

  const subs = [
    speech.addListener('result', (e) => {
      if (!active) return;
      words = liveStep(words, { text: e.results[0]?.transcript ?? '', isFinal: e.isFinal });
      const text = liveText(words);
      if (text === shown) return;
      shown = text;
      onWords(text);
    }),
    speech.addListener('error', (e) => {
      lastError = e.error;
    }),
    speech.addListener('end', () => {
      if (!active) {
        onEnd?.();
        return;
      }
      const ranMs = Date.now() - startedAt;
      if (lastError === 'language-not-supported' && lang !== LIVE_FALLBACK_LANG) {
        lang = LIVE_FALLBACK_LANG;
      } else if (liveTriesService({ onDevice, error: lastError, heard: shown !== '' })) {
        onDevice = false;
      } else if (liveRestarts({ error: lastError, ranMs, restarts })) {
        restarts++;
        words = liveRestart(words);
      } else {
        close();
        return;
      }
      try {
        run();
      } catch {
        close();
      }
    }),
  ];
  const close = () => {
    active = false;
    subs.forEach((s) => s.remove());
  };

  try {
    run();
  } catch {
    close();
  }

  return {
    running: () => active,
    stop: async () => {
      if (!active) return;
      active = false;
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, STOP_BUDGET_MS);
        onEnd = () => {
          clearTimeout(t);
          resolve();
        };
        try {
          speech.abort();
        } catch {
          clearTimeout(t);
          resolve();
        }
      });
      subs.forEach((s) => s.remove());
    },
  };
}
