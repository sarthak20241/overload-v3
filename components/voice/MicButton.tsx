/**
 * The mic for the food box and Drona chat: tap to talk, and it stops by
 * itself when the user does (lib/micEnd.ts; a tap stops it too). What was said
 * is added to the box for the user to check and send.
 *
 * While they talk, the phone's own speech engine writes the words on screen
 * (`onLive`, liveSpeech.ts), and those are the text: nothing is uploaded. Only
 * when the phone cannot do it does the clip go to the server.
 *
 * Self-contained, so each screen mounts it with its box's draft:
 *   const draft = useMicDraft(text, setText);
 *   <MicButton purpose="food" onLive={draft.onLive} onText={draft.onText} />
 * The text goes in as a functional update, after whatever is in the box
 * (useMicDraft.ts, lib/voiceInput.ts).
 *
 * Shown only when all of these hold (otherwise it renders nothing):
 *   - the binary declares the microphone (VOICE_FROM_VERSION). On an older
 *     binary iOS ends the app the moment it asks for the mic.
 *   - expo-audio's native module is in this build
 *   - signed in, with in-app AI: free, trial or Pro, not Connect. The same
 *     gate as the AI food log; the server checks it again.
 *
 * Permission: the first tap explains in our words, then the phone asks for
 * the microphone, and an iPhone for speech recognition too (once; a "no" there
 * only means no live words). A "never" offers Settings. A "no" to the
 * microphone leaves typing as it was.
 *
 * States: idle (mic), starting and sending (spinner), recording (stop square,
 * a ring that swells with the voice level, a buzz at start). It stops itself
 * at 60 s whatever it hears. A mic that has not started in 4 s gives up and says so.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import * as Application from 'expo-application';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { Icon } from '@/components/ui/Icon';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/hooks/useTheme';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useToast } from '@/components/ui/Toast';
import { haptics } from '@/lib/haptics';
import {
  levelFromMetering,
  voicedAfter,
  VOICE_POLL_MS,
  MAX_CLIP_MS,
  MIC_COPY,
  micStep,
  MIN_CLIP_MS,
  VOICE_RECORDING,
  voiceSupported,
} from '@/lib/voiceInput';
import { deleteClip, transcribeClip } from '@/lib/voiceTranscribe';
import { micEndStart, micEndStep } from '@/lib/micEnd';
import { draftToKeep, LIVE_COPY, phoneHeardAll, sameWords } from '@/lib/liveWords';
import { track } from '@/lib/analytics';
import { liveSpeechReady, liveSpeechSupported, startLiveSpeech, type LiveSession } from '@/components/voice/liveSpeech';
import { busyNotice } from '@/lib/foodBoxRow';
import { setMicActive, stopSpeaking } from '@/components/voice/ReadAloudToggle';
import { tr } from '@/lib/i18n';

type ExpoAudio = typeof import('expo-audio');

let audioModule: ExpoAudio | null | undefined;
export function loadAudio(): ExpoAudio | null {
  if (audioModule !== undefined) return audioModule;
  // Ask the native side first (null, not a throw, on a build without it):
  // Metro's dev runtime redboxes a failed module eval even inside try/catch.
  if (!requireOptionalNativeModule('ExpoAudio')) return (audioModule = null);
  try {
    audioModule = require('expo-audio') as ExpoAudio;
  } catch {
    audioModule = null;
  }
  return audioModule;
}

/** Back to playback, and hand the session back so music the recording
 *  paused (Spotify, Apple Music) picks up again. */
export function releaseSession(audio: ExpoAudio) {
  void audio
    .setAudioModeAsync({ allowsRecording: false })
    .then(() => audio.setIsAudioActiveAsync(false))
    .catch(() => {});
}

/** A mic that has not started by now is not going to: say so instead of
 *  leaving a button that seems to do nothing. (Seen on a simulator whose
 *  Mac had not given it the microphone: prepare never returned.) */
const START_BUDGET_MS = 4000;

function withinMs<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('mic start timed out')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

const BINARY_HAS_MIC = voiceSupported({
  nativeVersion: Application.nativeApplicationVersion,
  platform: Platform.OS,
  isDev: __DEV__,
  devFlag: process.env.EXPO_PUBLIC_VOICE_DEV === '1',
});

interface Props {
  purpose: 'food' | 'chat';
  /** Called with what was heard. Add it to the box; never send it. */
  onText: (text: string) => void;
  /** The words as the user talks, then null once they are settled (onText has
   *  them, or nothing came). Never called on a phone that cannot
   *  write words live. */
  onLive?: (words: string | null) => void;
  disabled?: boolean;
  /** Tap target and ring size. 28 in the food box, 36 in chat. */
  size?: number;
  iconColor?: string;
  style?: ViewStyle;
  /** Drawn as a filled circle in this colour while idle: the food box's one
   *  round button (lib/foodBoxRow). While it records, the fill gives way to
   *  the red stop square and level ring. */
  fill?: string;
  /** True from the tap until the text is back (starting, recording,
   *  sending). The food box keeps the mic mounted while this holds. */
  onBusyChange?: (busy: boolean) => void;
  /** No account yet (the plan reveal's Drona box). The mic shows on any
   *  build that has it, and the clip goes on the visitor limits. */
  visitor?: boolean;
  /** A new number starts the mic, as a tap would (the widget's mic button, when
   *  the widget itself cannot listen). 0 or absent: nothing. */
  startKey?: number;
}

/** This build, account and plan have the mic: MicButton would render. For a
 *  screen that lays its row out differently with and without it. */
export function useMicAvailable(visitor = false): boolean {
  const { isSignedIn } = useClerkUser();
  const { access } = useCoachAccess();
  if (visitor) return BINARY_HAS_MIC && !!loadAudio();
  const hasAi = access.state === 'paid' || access.state === 'trialing' || access.state === 'free';
  return BINARY_HAS_MIC && !!isSignedIn && hasAi && !access.aiBlocked && !!loadAudio();
}

export function MicButton(props: Props) {
  const available = useMicAvailable(props.visitor);
  const audio = available ? loadAudio() : null;
  if (!audio) return null;
  return <MicButtonLive {...props} audio={audio} />;
}

type Phase = 'idle' | 'starting' | 'recording' | 'sending';

function MicButtonLive({ purpose, onText, onLive, disabled, size = 28, iconColor, style, fill, onBusyChange, visitor = false, startKey = 0, audio }: Props & { audio: ExpoAudio }) {
  const { C } = useTheme();
  const toast = useToast();
  const recorder = audio.useAudioRecorder(VOICE_RECORDING as unknown as Parameters<ExpoAudio['useAudioRecorder']>[0]);
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const mounted = useRef(true);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const onLiveRef = useRef(onLive);
  onLiveRef.current = onLive;
  // The phone's speech engine for the clip in progress, and its draft.
  const liveRef = useRef<LiveSession | null>(null);
  const draftRef = useRef<string | null>(null);
  const newWordsRef = useRef(false);
  const voicedSinceWordsRef = useRef(0);
  const showDraft = (words: string | null) => {
    if (draftRef.current === words) return;
    draftRef.current = words;
    if (mounted.current) onLiveRef.current?.(words);
  };
  const onBusyRef = useRef(onBusyChange);
  onBusyRef.current = onBusyChange;
  const setP = (p: Phase) => {
    const notice = busyNotice(phaseRef.current, p, mounted.current);
    phaseRef.current = p;
    if (mounted.current) setPhase(p);
    // Only while on screen (busyNotice); the unmount cleanup below clears a
    // clip in progress, so the screen never keeps a stale "busy".
    if (notice !== null) onBusyRef.current?.(notice);
  };

  // The unmount cleanup reads these through refs, so it acts on the
  // recorder in use at unmount, not the one from the first render.
  // The upload in flight, cancelled if the screen closes: nobody is there to
  // see the text, and a cancelled upload may spare the speech call.
  const uploadRef = useRef<AbortController | null>(null);
  const recorderRef = useRef(recorder);
  recorderRef.current = recorder;
  const audioRef = useRef(audio);
  audioRef.current = audio;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (phaseRef.current !== 'idle') onBusyRef.current?.(false);
      uploadRef.current?.abort();
      if (draftRef.current) onLiveRef.current?.(null);
      // Leaving the screen mid-clip: stop, drop the file, give the audio
      // session back. Nothing is uploaded.
      if (phaseRef.current === 'recording') {
        setMicActive(false);
        const r = recorderRef.current;
        const quiet = liveRef.current?.stop();
        liveRef.current = null;
        void r.stop().then(() => deleteClip(r.uri), () => {});
        // The session cannot be handed back while the engine still listens.
        void Promise.resolve(quiet).then(() => releaseSession(audioRef.current));
      }
    };
  }, []);

  // The level ring and the minute cap read the recorder only while it
  // records. Polling it any other time (useAudioRecorderState polls from
  // mount) asks a recorder that may be mid-prepare, and on a simulator whose
  // prepare never returned that froze the JS thread.
  // The polled length lives in a ref, and the minute cap is checked inside
  // the poll, so recording does not re-render the button ten times a second.
  const level = useSharedValue(0);
  const heldMsRef = useRef(0);
  // How long the meter read a voice-loud level (sent with the clip).
  const voicedMsRef = useRef(0);
  const finishRef = useRef<(heard?: boolean) => Promise<void>>(async () => {});
  useEffect(() => {
    if (phase !== 'recording') {
      level.value = withTiming(0, { duration: 120 });
      return;
    }
    let end = micEndStart();
    let last = Date.now();
    const t = setInterval(() => {
      let db: number | undefined;
      try {
        const st = recorder.getStatus();
        level.value = withTiming(levelFromMetering(st.metering), { duration: 120 });
        voicedMsRef.current = voicedAfter(voicedMsRef.current, st.metering, VOICE_POLL_MS);
        heldMsRef.current = st.durationMillis ?? 0;
        db = st.metering;
      } catch {
        /* a status read that fails leaves the ring still */
      }
      // A minute is the cap: stop and write out what is there.
      if (heldMsRef.current >= MAX_CLIP_MS) return void finishRef.current();
      // Closed by itself once they stop talking. Real time, not the poll's: a
      // busy phone runs this late. A long gap (the app was away) is one step.
      const now = Date.now();
      const step = micEndStep(end, {
        db,
        stepMs: Math.min(now - last, 500),
        newWords: newWordsRef.current,
        live: liveRef.current?.running() ?? false,
      });
      last = now;
      newWordsRef.current = false;
      end = step.state;
      voicedSinceWordsRef.current = end.voicedSinceWordsMs;
      if (step.verdict !== 'listening') void finishRef.current(step.verdict === 'done');
    }, VOICE_POLL_MS);
    return () => clearInterval(t);
  }, [phase]);
  // Leaving the app closes the mic, like a tap: what was said is kept. The app has
  // the background audio mode (for the food widget's mic), so iOS would let the
  // phone's speech engine listen on.
  useEffect(() => {
    if (phase !== 'recording') return;
    const leave = (st: string) => { if (st === 'background') void finishRef.current(); };
    leave(AppState.currentState); // They left while it was starting.
    const sub = AppState.addEventListener('change', leave);
    return () => sub.remove();
  }, [phase]);
  const ringStyle = useAnimatedStyle(() => ({
    opacity: level.value > 0 ? 0.25 + level.value * 0.35 : 0,
    transform: [{ scale: 1 + level.value * 0.55 }],
  }));

  const begin = useCallback(async (withWords: boolean) => {
    setP('starting');
    heldMsRef.current = 0;
    voicedMsRef.current = 0;
    // Drona reading a reply aloud would end up in the recording.
    stopSpeaking();
    try {
      await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await withinMs(recorder.prepareToRecordAsync(), START_BUDGET_MS);
      // The screen closed while the mic was starting: the unmount cleanup
      // only stops a recorder that is recording, so never start this one.
      if (!mounted.current) {
        phaseRef.current = 'idle';
        deleteClip(recorder.uri); // prepare may have created the file
        releaseSession(audio);
        return;
      }
      recorder.record();
      setMicActive(true);
      haptics.tap();
      newWordsRef.current = false;
      voicedSinceWordsRef.current = 0;
      // After the recorder, so the clip never waits for it.
      liveRef.current = withWords
        ? startLiveSpeech((words) => {
          // The last words can land just after the mic closes.
          if (phaseRef.current !== 'recording' && phaseRef.current !== 'sending') return;
          if (!sameWords(draftRef.current, words)) {
            newWordsRef.current = true;
            voicedSinceWordsRef.current = 0;
          }
          showDraft(words);
        })
        : null;
      setP('recording');
    } catch {
      deleteClip(recorder.uri); // a prepare that timed out may have made one
      releaseSession(audio);
      setP('idle');
      if (mounted.current) toast.show({ type: 'error', text: tr("The mic didn't start. Try again, or type it.") });
    }
  }, [audio, recorder]);

  // `heard` false: nothing was said (lib/micEnd), so nothing is sent.
  const finish = useCallback(async (heard = true) => {
    if (phaseRef.current !== 'recording') return;
    // A status read that throws must not leave the button stuck on
    // 'recording': fall back to the length last polled.
    let clipMs = heldMsRef.current;
    try {
      clipMs = recorder.getStatus().durationMillis ?? heldMsRef.current;
    } catch {
      /* keep the polled length */
    }
    setP('sending');
    setMicActive(false);
    haptics.tick();
    const live = liveRef.current;
    liveRef.current = null;
    const running = live?.running() ?? false;
    const [finished] = await Promise.all([
      heard ? live?.finish() : live?.stop(),
      recorder.stop().catch(() => {
        /* the file below is what counts */
      }),
    ]);
    releaseSession(audio);
    const uri = recorder.uri;
    // The screen closed while the recorder stopped: nobody will see the
    // text, so nothing is uploaded or paid for.
    if (!mounted.current) {
      deleteClip(uri);
      return;
    }
    // How it went, never what was said: the phones that cannot write the
    // words themselves show up here.
    const report = (path: 'phone' | 'server' | 'none', ok: boolean, why?: string) =>
      track('voice_input', {
        path,
        ok,
        why,
        purpose,
        seconds: Math.round(clipMs / 1000),
        phone_engine: !live ? 'off' : draftRef.current ? 'words' : 'silent',
        phone_error: live?.error() ?? undefined,
      });
    if (phoneHeardAll({ words: draftRef.current, running, finished: finished === true, voicedSinceWordsMs: voicedSinceWordsRef.current })) {
      deleteClip(uri);
      setP('idle');
      onTextRef.current(draftRef.current!);
      report('phone', true); // reads the draft, so before it is cleared
      showDraft(null);
      return;
    }
    if (!uri || clipMs < MIN_CLIP_MS || !heard) {
      report('none', false, !heard ? 'no_speech' : 'too_short');
      deleteClip(uri);
      showDraft(null);
      setP('idle');
      if (!heard) toast.show({ type: 'info', text: MIC_COPY.nothingSaid, durationMs: 4000 });
      return;
    }
    const upload = new AbortController();
    uploadRef.current = upload;
    const out = await transcribeClip(uri, purpose, upload.signal, voicedMsRef.current, visitor);
    uploadRef.current = null;
    if (!mounted.current) return;
    setP('idle');
    // The final words (or a kept draft) and the end of the draft land
    // together, so the box never flashes empty between them.
    const kept = draftToKeep(out, draftRef.current);
    report('server', out.ok, out.ok ? undefined : out.kind);
    if (out.ok) onTextRef.current(out.text);
    else if (kept) onTextRef.current(kept);
    showDraft(null);
    if (out.ok) return;
    if (kept) toast.show({ type: 'info', text: LIVE_COPY.kept, durationMs: 4000 });
    else toast.show({ type: out.kind === 'nothing_heard' ? 'info' : 'error', text: out.message, durationMs: 4000 });
  }, [audio, recorder, purpose, visitor]);
  finishRef.current = finish;

  // The screen may disable the mic (a send started) while the permission
  // prompt is open, so "Allow" reads the latest value before it starts.
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  // The microphone is allowed. An iPhone may ask about speech recognition
  // here, so the mic starts only if nothing changed meanwhile.
  const start = useCallback(async () => {
    const withWords = !!onLiveRef.current && (await liveSpeechReady());
    if (!mounted.current || disabledRef.current || phaseRef.current !== 'idle') return;
    await begin(withWords);
  }, [begin]);

  const onPress = useCallback(async () => {
    if (phaseRef.current === 'recording') return void finish();
    if (phaseRef.current === 'sending' || phaseRef.current === 'starting') return;
    let perm: Awaited<ReturnType<ExpoAudio['getRecordingPermissionsAsync']>> | null = null;
    try {
      perm = await audio.getRecordingPermissionsAsync();
    } catch {
      perm = null;
    }
    const step = micStep(perm);
    if (step === 'record') return void start();
    if (step === 'unavailable') {
      toast.show({ type: 'error', text: tr("The mic isn't available on this phone. Typing works.") });
      return;
    }
    if (step === 'settings') {
      Alert.alert(MIC_COPY.settingsTitle, MIC_COPY.settingsBody, [
        { text: MIC_COPY.settingsLater, style: 'cancel' },
        { text: MIC_COPY.settingsOpen, onPress: () => void Linking.openSettings() },
      ]);
      return;
    }
    // One button only: the message always goes on to the phone's ask.
    const body = !(onLiveRef.current && liveSpeechSupported())
      ? MIC_COPY.explainBody
      : Platform.OS === 'ios'
        ? MIC_COPY.explainBodyLiveIos
        : MIC_COPY.explainBodyLiveAndroid;
    Alert.alert(MIC_COPY.explainTitle, body, [
      {
        text: MIC_COPY.explainAllow,
        onPress: async () => {
          try {
            const asked = await audio.requestRecordingPermissionsAsync();
            if (!asked.granted) toast.show({ type: 'info', text: MIC_COPY.deniedToast, durationMs: 2500 });
            // Granted, but a send started while the prompt was open: the
            // mic stays off quietly; the next tap records.
            // (start() also checks that no other tap began a clip.)
            else void start();
          } catch {
            toast.show({ type: 'error', text: tr("The mic didn't start. Try again, or type it.") });
          }
        },
      },
    ]);
  }, [audio, start, finish]);

  const onPressRef = useRef(onPress);
  onPressRef.current = onPress;
  useEffect(() => {
    if (startKey > 0 && phaseRef.current === 'idle' && !disabledRef.current) void onPressRef.current();
  }, [startKey]);

  const recording = phase === 'recording';
  // Filled (the food box's round button): the fill shows until it records.
  const filled = !!fill && !recording;
  const tint = filled ? C.background : iconColor ?? C.textSecondary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled && !recording}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={
        recording ? tr('Stop and write it out') : phase === 'sending' ? tr('Writing out what you said') : phase === 'starting' ? tr('Starting the mic') : tr('Talk instead of typing')
      }
      accessibilityState={{ busy: phase === 'sending' || phase === 'starting', disabled: !!disabled && !recording }}
      style={[{ width: size, height: size, opacity: disabled && !recording ? 0.4 : 1 }, filled && { borderRadius: size / 2, backgroundColor: fill }, s.wrap, style]}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { borderRadius: size / 2, backgroundColor: C.dangerText }, ringStyle]}
      />
      {phase === 'sending' || phase === 'starting' ? (
        <ActivityIndicator size="small" color={tint} />
      ) : recording ? (
        <View style={[s.stop, { backgroundColor: C.dangerText }]} />
      ) : (
        <Icon name="mic" size={16} color={tint} />
      )}
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
  stop: { width: 11, height: 11, borderRadius: 2.5 },
});

