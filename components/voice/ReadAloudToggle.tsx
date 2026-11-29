/**
 * "Read Drona's replies aloud": a header button that turns it on or off,
 * and while on, speaks each reply once it has finished arriving.
 *
 * On the phone, through expo-speech (the system voice): free, nothing leaves
 * the phone, works offline. The text is the reply without its tables, charts
 * or markdown (lib/voiceSpeech.ts). A new question, turning it off, or
 * leaving the chat stops the voice. A reply cut short by Stop, or one that
 * ended in an error, is not read. The mic stops the voice before it records.
 * The choice is kept on this phone.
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
import { speakableText } from '@/lib/voiceSpeech';

type ExpoSpeech = typeof import('expo-speech');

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
  const spokenId = useRef<string | null>(null);
  const wasLoading = useRef(loading);

  useEffect(() => {
    AsyncStorage.getItem(PREF_KEY).then((v) => setOn(v === '1'), () => {});
    return () => void speech.stop().catch(() => {});
  }, []);

  useEffect(() => {
    const finished = wasLoading.current && !loading;
    wasLoading.current = loading;
    // A new question: stop reading the old answer.
    if (loading) {
      void speech.stop().catch(() => {});
      return;
    }
    if (!finished) return;
    // A reply cut short by Stop, or one that ended in an error, is not read.
    if (failed || !on) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== 'assistant' || spokenId.current === last.id) return;
    if (stoppedIds.delete(last.id)) return;
    if (micActive) {
      spokenId.current = last.id; // not read later either: it was missed
      return;
    }
    const text = speakableText(last.content);
    if (!text) return;
    spokenId.current = last.id;
    speech.speak(text);
  }, [loading, on, messages, failed]);

  const toggle = () => {
    haptics.tap();
    const next = !on;
    setOn(next);
    void AsyncStorage.setItem(PREF_KEY, next ? '1' : '0').catch(() => {});
    if (!next) void speech.stop().catch(() => {});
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
