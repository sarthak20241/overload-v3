/**
 * Talk mode: hands-free Drona chat, shown over the chat while it runs.
 *
 *   listen -> (quiet for 1.5 s) -> write it out -> send as a spoken turn
 *   -> say the reply a sentence at a time as it streams in -> listen again
 *
 * The chat owns the conversation: this screen hands it what was said
 * (onUtterance) and is handed the reply as it streams (reply, replyDone).
 * Every turn lands in the chat as text, so the user can scroll it later.
 *
 * The voice: each finished sentence goes to the speak function at once
 * (Google's voice, lib/voiceTts.ts) and plays in order, so the voice starts
 * about a sentence after Drona starts writing. A sentence whose voice fails
 * is said with the phone's own voice (expo-speech), so a talk never stops.
 *
 * Tap the orb while Drona talks or thinks to cut in: the voice stops, the
 * reply is stopped, and it listens. End closes it. Nothing is recorded while
 * a reply plays, so Drona's voice never ends up in a clip.
 *
 * Mounted only where MicButton would show (useMicAvailable): a 1.0.6+
 * binary, expo-audio in the build, in-app AI.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Linking, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { levelFromMetering, MIC_COPY, micStep, VOICE_POLL_MS, VOICE_RECORDING, voicedAfter } from '@/lib/voiceInput';
import { deleteClip, transcribeClip } from '@/lib/voiceTranscribe';
import { deleteSpeech, speechFile } from '@/lib/voiceTts';
import { MIC_FAILS_BEFORE_CLOSE, nextSentences, playWatchdogMs, REPLY_START_TIMEOUT_MS, TALK_COPY, vadStart, vadStep, type VadState } from '@/lib/talkMode';
import { useToast } from '@/components/ui/Toast';
import { loadAudio, releaseSession } from '@/components/voice/MicButton';
import { loadSpeech, setMicActive, stopSpeaking } from '@/components/voice/ReadAloudToggle';

type ExpoAudio = typeof import('expo-audio');
type Phase = 'starting' | 'listening' | 'hearing' | 'thinking' | 'speaking';

interface Props {
  onClose: () => void;
  /** What the user said: send it as a spoken chat turn. */
  onUtterance: (text: string) => void;
  /** The reply to the last utterance, as far as it has streamed. */
  reply: string;
  /** The reply has finished streaming (or failed). */
  replyDone: boolean;
  replyFailed: boolean;
  /** Stop the reply in flight (the user cut in). */
  onCutIn: () => void;
}

export function TalkMode(props: Props) {
  const audio = loadAudio();
  if (!audio) return null;
  return <TalkModeLive {...props} audio={audio} />;
}

interface Queued {
  text: string;
  file: Promise<{ uri: string; seconds: number } | null>;
}

function TalkModeLive({ onClose, onUtterance, reply, replyDone, replyFailed, onCutIn, audio }: Props & { audio: ExpoAudio }) {
  const { C } = useTheme();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  // The latest handlers, so the meter's timer is not rebuilt on every
  // streamed word (the chat's callbacks change as messages do).
  const onUtteranceRef = useRef(onUtterance);
  onUtteranceRef.current = onUtterance;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const micFails = useRef(0);
  const recorder = audio.useAudioRecorder(VOICE_RECORDING as unknown as Parameters<ExpoAudio['useAudioRecorder']>[0]);
  const [phase, setPhase] = useState<Phase>('starting');
  const [hint, setHint] = useState<string | null>(null);
  const phaseRef = useRef<Phase>('starting');
  const alive = useRef(true);
  const setP = (p: Phase) => {
    phaseRef.current = p;
    if (alive.current) setPhase(p);
  };

  // One turn at a time: a turn number guards every async step, so a cut-in
  // or End drops whatever an older turn was still doing.
  const turnRef = useRef(0);
  const vadRef = useRef<VadState>(vadStart());
  const voicedRef = useRef(0);
  const uploadRef = useRef<AbortController | null>(null);
  const speakAbort = useRef<AbortController | null>(null);
  // The reply: how much of it has been cut into sentences, what is left over,
  // and the sentences waiting to be said.
  const seenRef = useRef(0);
  const bufferRef = useRef('');
  const queueRef = useRef<Queued[]>([]);
  const playingRef = useRef(false);
  const playerRef = useRef<ReturnType<ExpoAudio['createAudioPlayer']> | null>(null);
  const awaitingReply = useRef(false);
  // Moves on when a sentence never says it finished (playWatchdogMs).
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replyDoneRef = useRef(replyDone);
  replyDoneRef.current = replyDone;

  const level = useSharedValue(0);
  const pulse = useSharedValue(1);

  const stopVoice = useCallback(() => {
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = null;
    speakAbort.current?.abort();
    speakAbort.current = null;
    const p = playerRef.current;
    playerRef.current = null;
    if (p) {
      try {
        p.pause();
        p.remove();
      } catch {
        /* already gone */
      }
    }
    stopSpeaking();
    for (const q of queueRef.current) void q.file.then((f) => deleteSpeech(f?.uri));
    queueRef.current = [];
    playingRef.current = false;
  }, []);

  const stopRecorder = useCallback(async () => {
    try {
      if (recorder.getStatus().isRecording) await recorder.stop();
    } catch {
      /* the file is what counts */
    }
  }, [recorder]);

  const listen = useCallback(async () => {
    const turn = ++turnRef.current;
    awaitingReply.current = false;
    setP('starting');
    stopVoice();
    vadRef.current = vadStart();
    voicedRef.current = 0;
    try {
      await audio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!alive.current || turn !== turnRef.current) return;
      recorder.record();
      micFails.current = 0;
      haptics.tap();
      setP('listening');
    } catch {
      if (!alive.current || turn !== turnRef.current) return;
      // Never a loop of failures: try once more, then close with a message.
      micFails.current += 1;
      if (micFails.current >= MIC_FAILS_BEFORE_CLOSE) {
        toast.show({ type: 'error', text: TALK_COPY.micFailed, durationMs: 4000 });
        onCloseRef.current();
        return;
      }
      setHint(TALK_COPY.failed);
      setTimeout(() => {
        if (alive.current && turn === turnRef.current) void listen();
      }, 800);
    }
  }, [audio, recorder, stopVoice, toast]);

  const finishTurn = useCallback(async (verdict: 'done' | 'no_speech') => {
    const turn = turnRef.current;
    setP('hearing');
    await stopRecorder();
    const uri = recorder.uri;
    if (!alive.current || turn !== turnRef.current) return void deleteClip(uri);
    if (verdict === 'no_speech' || !uri) {
      deleteClip(uri);
      setHint(TALK_COPY.noSpeech);
      return void listen();
    }
    haptics.tick();
    const upload = new AbortController();
    uploadRef.current = upload;
    const out = await transcribeClip(uri, 'chat', upload.signal, voicedRef.current);
    uploadRef.current = null;
    if (!alive.current || turn !== turnRef.current) return;
    if (!out.ok || !out.text.trim()) {
      setHint(out.ok ? TALK_COPY.noSpeech : out.message);
      return void listen();
    }
    setHint(null);
    // Start a fresh reply: the chat's last assistant message from here on.
    seenRef.current = 0;
    bufferRef.current = '';
    awaitingReply.current = true;
    setP('thinking');
    onUtteranceRef.current(out.text.trim());
    // A send the chat refused, or a reply that never comes: listen again.
    setTimeout(() => {
      if (alive.current && turn === turnRef.current && phaseRef.current === 'thinking' && seenRef.current === 0) {
        awaitingReply.current = false;
        setHint(TALK_COPY.failed);
        void listen();
      }
    }, REPLY_START_TIMEOUT_MS);
  }, [listen, recorder, stopRecorder]);

  // The meter, while listening: the level ring and the end of the turn.
  useEffect(() => {
    if (phase !== 'listening') {
      level.value = withTiming(0, { duration: 150 });
      return;
    }
    const t = setInterval(() => {
      let db: number | undefined;
      try {
        db = recorder.getStatus().metering;
      } catch {
        db = undefined;
      }
      level.value = withTiming(levelFromMetering(db), { duration: 120 });
      voicedRef.current = voicedAfter(voicedRef.current, db, VOICE_POLL_MS);
      const step = vadStep(vadRef.current, db, VOICE_POLL_MS);
      vadRef.current = step.state;
      if (step.verdict !== 'listening' && phaseRef.current === 'listening') void finishTurn(step.verdict);
    }, VOICE_POLL_MS);
    return () => clearInterval(t);
  }, [phase, finishTurn, recorder, level]);

  // Thinking and speaking pulse.
  useEffect(() => {
    if (phase === 'thinking' || phase === 'speaking' || phase === 'hearing') {
      pulse.value = withRepeat(withSequence(withTiming(1.08, { duration: 600 }), withTiming(1, { duration: 600 })), -1);
    } else {
      pulse.value = withTiming(1, { duration: 200 });
    }
  }, [phase, pulse]);

  const playNext = useCallback(async () => {
    const turn = turnRef.current;
    if (playingRef.current) return;
    const item = queueRef.current.shift();
    if (!item) {
      // Said it all and nothing more is coming: listen again.
      if (replyDoneRef.current && !bufferRef.current.trim() && awaitingReply.current) {
        awaitingReply.current = false;
        setTimeout(() => {
          if (alive.current && turn === turnRef.current) void listen();
        }, 250);
      }
      return;
    }
    playingRef.current = true;
    setP('speaking');
    const got = await item.file;
    const uri = got?.uri ?? null;
    if (!alive.current || turn !== turnRef.current) {
      deleteSpeech(uri);
      return;
    }
    // Once per sentence, from whichever comes first: its "finished", an
    // error, a stop, or the watchdog.
    let moved = false;
    let cleanup = () => {};
    const next = () => {
      if (moved) return;
      moved = true;
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
      cleanup();
      playingRef.current = false;
      if (alive.current && turn === turnRef.current) void playNext();
    };
    watchdogRef.current = setTimeout(next, playWatchdogMs({ audioSeconds: got?.seconds, chars: item.text.length }));
    if (uri) {
      try {
        await audio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        const player = audio.createAudioPlayer({ uri });
        playerRef.current = player;
        const sub = player.addListener('playbackStatusUpdate', (st: { didJustFinish?: boolean }) => {
          if (st.didJustFinish) next();
        });
        cleanup = () => {
          sub.remove();
          try {
            player.remove();
          } catch {
            /* gone */
          }
          if (playerRef.current === player) playerRef.current = null;
          deleteSpeech(uri);
        };
        player.play();
        return;
      } catch {
        deleteSpeech(uri);
      }
    }
    // The phone's own voice for this sentence.
    const speech = loadSpeech();
    if (!speech) return next();
    // A stop from anywhere moves on too: next() does nothing once a cut-in
    // or End has started a new turn.
    speech.speak(item.text, { onDone: next, onStopped: next, onError: next });
  }, [audio, listen]);

  // The reply as it streams: cut finished sentences off and start their voice.
  useEffect(() => {
    if (!awaitingReply.current) return;
    if (replyFailed && replyDone) {
      setHint(TALK_COPY.failed);
      awaitingReply.current = false;
      return void listen();
    }
    // The typewriter only grows the text; if it ever shrinks, nothing is said twice.
    if (reply.length < seenRef.current) seenRef.current = reply.length;
    const fresh = reply.slice(seenRef.current);
    seenRef.current = reply.length;
    const { ready, rest } = nextSentences(bufferRef.current + fresh, replyDone);
    bufferRef.current = rest;
    if (ready.length) {
      if (!speakAbort.current) speakAbort.current = new AbortController();
      const signal = speakAbort.current.signal;
      for (const text of ready) queueRef.current.push({ text, file: speechFile(text, signal) });
    }
    void playNext();
  }, [reply, replyDone, replyFailed, listen, playNext]);

  // Open: ask for the mic if needed, then listen. Close: stop everything.
  useEffect(() => {
    alive.current = true;
    setMicActive(true);
    (async () => {
      let perm: Awaited<ReturnType<ExpoAudio['getRecordingPermissionsAsync']>> | null = null;
      try {
        perm = await audio.getRecordingPermissionsAsync();
      } catch {
        perm = null;
      }
      const step = micStep(perm);
      if (step === 'record') return void listen();
      if (step === 'settings') {
        Alert.alert(MIC_COPY.settingsTitle, MIC_COPY.settingsBody, [
          { text: MIC_COPY.settingsLater, style: 'cancel', onPress: onClose },
          { text: MIC_COPY.settingsOpen, onPress: () => { onClose(); void Linking.openSettings(); } },
        ]);
        return;
      }
      if (step === 'unavailable') return onClose();
      try {
        const asked = await audio.requestRecordingPermissionsAsync();
        if (asked.granted && alive.current) void listen();
        else onClose();
      } catch {
        onClose();
      }
    })();
    return () => {
      alive.current = false;
      turnRef.current++;
      uploadRef.current?.abort();
      stopVoice();
      void (async () => {
        try {
          if (recorder.getStatus().isRecording) await recorder.stop();
        } catch {
          /* gone */
        }
        deleteClip(recorder.uri);
        releaseSession(audio);
      })();
      setMicActive(false);
    };
    // Once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cutIn = useCallback(() => {
    if (phaseRef.current === 'speaking' || phaseRef.current === 'thinking') {
      haptics.tap();
      onCutIn();
      void listen();
    } else if (phaseRef.current === 'listening') {
      // Done talking before the quiet stretch: send now.
      void finishTurn(vadRef.current.voicedMs >= 300 ? 'done' : 'no_speech');
    }
  }, [finishTurn, listen, onCutIn]);

  const ring = useAnimatedStyle(() => ({ transform: [{ scale: 1 + level.value * 0.6 }], opacity: 0.18 + level.value * 0.4 }));
  const orb = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  const status =
    phase === 'starting' ? TALK_COPY.starting
    : phase === 'listening' ? TALK_COPY.listening
    : phase === 'hearing' ? TALK_COPY.hearing
    : phase === 'thinking' ? TALK_COPY.thinking
    : TALK_COPY.speaking;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[s.screen, { backgroundColor: C.background, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
        <Text style={[s.title, { color: C.textSecondary }]}>Drona AI</Text>
        <Pressable
          onPress={cutIn}
          style={s.orbWrap}
          accessibilityRole="button"
          accessibilityLabel={phase === 'speaking' || phase === 'thinking' ? 'Cut in and talk' : phase === 'listening' ? 'Send now' : status}
        >
          <Animated.View pointerEvents="none" style={[s.ring, { backgroundColor: C.accentText }, ring]} />
          <Animated.View style={[s.orb, { backgroundColor: phase === 'listening' ? C.accentText : C.card, borderColor: C.accentText }, orb]}>
            <Feather
              name={phase === 'speaking' ? 'volume-2' : phase === 'listening' ? 'mic' : 'more-horizontal'}
              size={28}
              color={phase === 'listening' ? C.background : C.accentText}
            />
          </Animated.View>
        </Pressable>
        <Text style={[s.status, { color: C.foreground }]} accessibilityLiveRegion="polite">{status}</Text>
        <Text style={[s.hint, { color: C.textMuted }]}>{hint ?? ' '}</Text>
        <View style={{ flex: 1 }} />
        <Text style={[s.privacy, { color: C.textDim }]}>{TALK_COPY.privacy}</Text>
        <Pressable onPress={onClose} style={[s.end, { backgroundColor: C.card, borderColor: C.border }]} accessibilityRole="button" accessibilityLabel="End talk mode">
          <Feather name="x" size={14} color={C.foreground} />
          <Text style={[s.endText, { color: C.foreground }]}>{TALK_COPY.end}</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', paddingHorizontal: 24 },
  title: { fontSize: 13, fontWeight: '600', letterSpacing: 0.4 },
  orbWrap: { marginTop: 96, width: 200, height: 200, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 140, height: 140, borderRadius: 70 },
  orb: { width: 120, height: 120, borderRadius: 60, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5 },
  status: { marginTop: 28, fontSize: 20, fontWeight: '600' },
  hint: { marginTop: 8, fontSize: 14, textAlign: 'center' },
  privacy: { fontSize: 12, textAlign: 'center', marginBottom: 16 },
  end: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999, borderWidth: 1 },
  endText: { fontSize: 15, fontWeight: '600' },
});
