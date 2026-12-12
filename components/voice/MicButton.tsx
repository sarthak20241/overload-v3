/**
 * The mic for the food box and Drona chat: tap to talk, tap to stop, and
 * what was said is added to the box for the user to check and send.
 *
 * Self-contained, so each screen mounts it with one line:
 *   <MicButton purpose="food" onText={(t) => setText((prev) => insertTranscript(prev, t))} />
 * The screen passes a functional update, so text typed while the clip
 * uploads is kept and the transcript goes after it (lib/voiceInput.ts).
 *
 * Shown only when all of these hold (otherwise it renders nothing):
 *   - the binary declares the microphone (VOICE_FROM_VERSION). On an older
 *     binary iOS ends the app the moment it asks for the mic.
 *   - expo-audio's native module is in this build
 *   - signed in, with in-app AI: free, trial or Pro, not Connect. The same
 *     gate as the AI food log; the server checks it again.
 *
 * Permission: the first tap explains in our words, then the phone asks. A
 * "never" offers Settings. A "no" leaves typing as it was.
 *
 * States: idle (mic), starting and sending (spinner), recording (stop square,
 * a ring that swells with the voice level, a buzz at start). It stops itself
 * at 60 s. A mic that has not started in 4 s gives up and says so.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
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
import { busyNotice } from '@/lib/foodBoxRow';
import { setMicActive, stopSpeaking } from '@/components/voice/ReadAloudToggle';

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

function MicButtonLive({ purpose, onText, disabled, size = 28, iconColor, style, fill, onBusyChange, visitor = false, startKey = 0, audio }: Props & { audio: ExpoAudio }) {
  const { C } = useTheme();
  const toast = useToast();
  const recorder = audio.useAudioRecorder(VOICE_RECORDING as unknown as Parameters<ExpoAudio['useAudioRecorder']>[0]);
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const mounted = useRef(true);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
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
      // Leaving the screen mid-clip: stop, drop the file, give the audio
      // session back. Nothing is uploaded.
      if (phaseRef.current === 'recording') {
        setMicActive(false);
        const r = recorderRef.current;
        void r.stop().then(() => deleteClip(r.uri), () => {});
        releaseSession(audioRef.current);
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
  const finishRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (phase !== 'recording') {
      level.value = withTiming(0, { duration: 120 });
      return;
    }
    const t = setInterval(() => {
      try {
        const st = recorder.getStatus();
        level.value = withTiming(levelFromMetering(st.metering), { duration: 120 });
        voicedMsRef.current = voicedAfter(voicedMsRef.current, st.metering, VOICE_POLL_MS);
        heldMsRef.current = st.durationMillis ?? 0;
      } catch {
        /* a status read that fails leaves the ring still */
      }
      // A minute is the cap: stop and write out what is there.
      if (heldMsRef.current >= MAX_CLIP_MS) void finishRef.current();
    }, VOICE_POLL_MS);
    return () => clearInterval(t);
  }, [phase]);
  const ringStyle = useAnimatedStyle(() => ({
    opacity: level.value > 0 ? 0.25 + level.value * 0.35 : 0,
    transform: [{ scale: 1 + level.value * 0.55 }],
  }));

  const begin = useCallback(async () => {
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
      setP('recording');
    } catch {
      deleteClip(recorder.uri); // a prepare that timed out may have made one
      releaseSession(audio);
      setP('idle');
      if (mounted.current) toast.show({ type: 'error', text: "The mic didn't start. Try again, or type it." });
    }
  }, [audio, recorder]);

  const finish = useCallback(async () => {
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
    try {
      await recorder.stop();
    } catch {
      /* the file below is what counts */
    }
    releaseSession(audio);
    const uri = recorder.uri;
    // The screen closed while the recorder stopped: nobody will see the
    // text, so nothing is uploaded or paid for.
    if (!mounted.current) {
      deleteClip(uri);
      return;
    }
    if (!uri || clipMs < MIN_CLIP_MS) {
      deleteClip(uri);
      setP('idle');
      return;
    }
    const upload = new AbortController();
    uploadRef.current = upload;
    const out = await transcribeClip(uri, purpose, upload.signal, voicedMsRef.current, visitor);
    uploadRef.current = null;
    if (!mounted.current) return;
    setP('idle');
    if (out.ok) onTextRef.current(out.text);
    else toast.show({ type: out.kind === 'nothing_heard' ? 'info' : 'error', text: out.message, durationMs: 4000 });
  }, [audio, recorder, purpose, visitor]);
  finishRef.current = finish;

  // The screen may disable the mic (a send started) while the permission
  // prompt is open, so "Allow" reads the latest value before it starts.
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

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
    if (step === 'record') return void begin();
    if (step === 'unavailable') {
      toast.show({ type: 'error', text: "The mic isn't available on this phone. Typing works." });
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
    Alert.alert(MIC_COPY.explainTitle, MIC_COPY.explainBody, [
      {
        text: MIC_COPY.explainAllow,
        onPress: async () => {
          try {
            const asked = await audio.requestRecordingPermissionsAsync();
            if (!asked.granted) toast.show({ type: 'info', text: MIC_COPY.deniedToast, durationMs: 2500 });
            // Granted, but a send started while the prompt was open: the
            // mic stays off quietly; the next tap records.
            // Only from idle: a tap while the prompt was open may have
            // started (or be starting) the mic already.
            else if (!disabledRef.current && phaseRef.current === 'idle') void begin();
          } catch {
            toast.show({ type: 'error', text: "The mic didn't start. Try again, or type it." });
          }
        },
      },
    ]);
  }, [audio, begin, finish]);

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
        recording ? 'Stop and write it out' : phase === 'sending' ? 'Writing out what you said' : phase === 'starting' ? 'Starting the mic' : 'Talk instead of typing'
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

