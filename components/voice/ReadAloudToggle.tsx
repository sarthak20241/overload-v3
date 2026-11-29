/**
 * "Read Drona's replies aloud": a header button that turns it on or off,
 * and while on, speaks each reply as it arrives, a sentence at a time.
 *
 * Drona's voice is Google's (the speak function, components/voice/
 * sentenceSpeaker.ts), so it starts about a sentence after Drona starts
 * writing. Any sentence whose voice fails is said with the phone's own
 * (expo-speech), so a reply is never cut. The text is the reply without its
 * tables, charts or markdown (lib/voiceSpeech.ts, via lib/talkMode). A new
 * question, turning it off, or leaving the chat stops the voice. A reply cut
 * short by Stop, or one that ended in an error, is not read on. The mic
 * stops the voice before it records. The choice is kept on this phone.
 *
 * One line to mount: <ReadAloudToggle messages={messages} loading={loading} />.
 * Renders nothing on a build without expo-speech's native module (an older
 * binary that got this code as an update).
 */
import { useEffect, useRef, useState } from 'react';
import { Pressable, type ViewStyle } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { createSentenceSpeaker, stopAllSpeakers } from '@/components/voice/sentenceSpeaker';

type ExpoSpeech = typeof import('expo-speech');
type ExpoAudio = typeof import('expo-audio');

// expo-audio plays Google's voice; on a build without it, every sentence
// goes to the phone's voice. Asked of the native side first, as MicButton does.
let audioModule: ExpoAudio | null | undefined;
function loadAudio(): ExpoAudio | null {
  if (audioModule !== undefined) return audioModule;
  if (!requireOptionalNativeModule('ExpoAudio')) return (audioModule = null);
  try {
    audioModule = require('expo-audio') as ExpoAudio;
  } catch {
    audioModule = null;
  }
  return audioModule;
}

let speechModule: ExpoSpeech | null | undefined;
export function loadSpeech(): ExpoSpeech | null {
  if (speechModule !== undefined) return speechModule;
  if (!requireOptionalNativeModule('ExpoSpeech')) return (speechModule = null);
  try {
    speechModule = require('expo-speech') as ExpoSpeech;
  } catch {
    speechModule = null;
  }
  return speechModule;
}

const PREF_KEY = 'drona_read_aloud_v1';

/** Stop any reply being read. The mic calls it before recording, so the
 *  recording does not pick up Drona's voice. */
export function stopSpeaking() {
  const speech = loadSpeech();
  if (speech) void speech.stop().catch(() => {});
  stopAllSpeakers();
}

// Replies cut short by a Stop tap, by id: they are not read. An id, not a
// flag, so a Stop made while no toggle is mounted cannot silence a later,
// finished reply.
const stoppedIds = new Set<string>();
export function skipReadAloudFor(messageId: string | null | undefined) {
  if (messageId) {
    stoppedIds.add(messageId);
    // A stopped reply that never finishes (the chat closed) is never deleted
    // below; keep only the last 20 ids.
    if (stoppedIds.size > 20) stoppedIds.delete(stoppedIds.values().next().value as string);
  }
  stopSpeaking();
}

// Replies not read because the mic was on when they came in.
const skipped = new Set<string>();

// True while the mic records (MicButton sets it). A reply that finishes then
// is not read aloud, or Drona's voice would end up in the clip.
let micActive = false;
export function setMicActive(active: boolean) {
  micActive = active;
  if (active) stopSpeaking();
}

interface Msg {
  id: string;
  role: string;
  content: string;
}

interface ToggleProps {
  messages: Msg[];
  loading: boolean;
  /** The turn ended in an error: its partial reply is not read. */
  failed?: boolean;
  style?: ViewStyle;
}

export function ReadAloudToggle(props: ToggleProps) {
  const speech = loadSpeech();
  if (!speech) return null;
  return <ReadAloudLive speech={speech} {...props} />;
}

function ReadAloudLive({ speech, messages, loading, failed, style }: ToggleProps & { speech: ExpoSpeech }) {
  const { C } = useTheme();
  const [on, setOn] = useState(false);
  // The reply being read (or skipped), by id.
  const spokenId = useRef<string | null>(null);
  // Google's voice, a sentence at a time while the reply still streams
  // (sentenceSpeaker); the phone's voice for any sentence that fails.
  const speakerRef = useRef<ReturnType<typeof createSentenceSpeaker> | null>(null);
  if (!speakerRef.current) speakerRef.current = createSentenceSpeaker({ audio: loadAudio(), speech });

  useEffect(() => {
    AsyncStorage.getItem(PREF_KEY).then((v) => setOn(v === '1'), () => {});
    return () => speakerRef.current?.dispose();
  }, []);

  useEffect(() => {
    const speaker = speakerRef.current!;
    const last = messages[messages.length - 1];
    if (!on || !last || last.role !== 'assistant') return;
    // A new reply: stop the old one and start on this one.
    if (spokenId.current !== last.id) {
      speaker.reset();
      spokenId.current = last.id;
      // Started while the mic records (Drona's voice would end up in the
      // clip): this reply is not read, now or later.
      if (micActive) skipped.add(last.id);
    }
    // Cut short by Stop, ended in an error, or missed while the mic was on.
    if (stoppedIds.has(last.id) || skipped.has(last.id) || (failed && !loading)) {
      speaker.reset();
      return;
    }
    if (micActive) {
      skipped.add(last.id);
      speaker.reset();
      return;
    }
    speaker.feed(last.content, !loading);
  }, [loading, on, messages, failed]);

  const toggle = () => {
    haptics.tap();
    const next = !on;
    setOn(next);
    void AsyncStorage.setItem(PREF_KEY, next ? '1' : '0').catch(() => {});
    if (!next) speakerRef.current?.reset();
    // Turning it on does not read the reply already on screen: it reads the
    // next one. Marking the current one keeps a re-render from reading it.
    const last = messages[messages.length - 1];
    if (next && last) spokenId.current = last.id;
  };

  return (
    <Pressable
      onPress={toggle}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Read Drona's replies aloud"
      style={[{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: C.muted }, style]}
    >
      <Feather name={on ? 'volume-2' : 'volume-x'} size={16} color={on ? C.foreground : C.textMuted} />
    </Pressable>
  );
}
