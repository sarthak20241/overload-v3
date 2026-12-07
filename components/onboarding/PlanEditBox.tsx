/**
 * The plan reveal's Drona text box (lib/planEdit.ts).
 *
 * It sits on the page under the plan as one more section of it: a section
 * header, the place to type, a row of ideas, and Drona's answer. The person
 * types a change or taps an idea; the plan above changes in place. No sheet
 * and no chat history on screen: the earlier changes ride with each request
 * (lib/planEdit history), so Drona keeps them.
 *
 * The field is a filled capsule, like the plan's groups
 * (components/program/ProgramRoad 'grouped'). Its edge glows (Border Beam,
 * components/beam) only while Drona is redoing the plan, so the motion means
 * "working" and nothing moves the rest of the time.
 *
 * Once the run's changes are used, the box becomes Drona's ask to sign up.
 *
 * The owner (app/onboarding.tsx) does the request and scrolls the box above
 * the keyboard. The box is in the page, not a Portal, so a plain TextInput
 * that keeps its own text is safe on Android.
 */
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, type LayoutChangeEvent } from 'react-native';
import Animated, { FadeIn, FadeInDown, useReducedMotion } from 'react-native-reanimated';
import { Feather } from '@expo/vector-icons';
import { FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { revealSurface } from '@/components/program/ProgramRoad';
import { BorderBeam } from '@/components/beam';
import { haptics } from '@/lib/haptics';
import { PLAN_EDIT_IDEAS, PLAN_EDIT_MAX_CHARS, PLAN_EDIT_PLACEHOLDER, PLAN_EDIT_WORKING } from '@/lib/planEdit';


interface Props {
  busy: boolean;
  /** Drona's last answer (what changed, or why it did not go through). */
  reply: string | null;
  /** At least one change landed. */
  changed: boolean;
  /** The run's changes are used (lib/planEdit planEditGate): Drona asks to sign up. */
  signUp: { text: string; button: string } | null;
  /** "2 more changes before you sign up", or null. */
  leftCopy: string | null;
  onSend: (text: string) => void;
  onSignUp: () => void;
  onFocus?: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
  /** Goes up by one when the pinned "Change something" link is tapped. */
  focusSignal?: number;
}

export function PlanEditBox({ busy, reply, changed, signUp, leftCopy, onSend, onSignUp, onFocus, onLayout, focusSignal = 0 }: Props) {
  const { C, mode } = useTheme();
  const sky = revealSurface(mode);
  const [text, setText] = useState('');
  // People who asked their phone for less motion get the words alone.
  const reduceMotion = useReducedMotion();

  // The pinned link brings the reader here: the keyboard opens and the beam
  // runs one time, so the eye lands on the box.
  const inputRef = useRef<TextInput>(null);
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (focusSignal <= 0) return;
    inputRef.current?.focus();
    setArrived(true);
    const t = setTimeout(() => setArrived(false), 2200);
    return () => clearTimeout(t);
  }, [focusSignal]);

  const send = (value: string) => {
    const v = value.trim();
    if (!v || busy || signUp) return;
    haptics.selection();
    setText('');
    onSend(v);
  };
  const canSend = text.trim().length > 0 && !busy;

  if (signUp && !busy) {
    return (
      <Animated.View entering={FadeIn.duration(250)} onLayout={onLayout} style={s.wrap}>
        <Text accessibilityRole="header" style={[s.header, { color: C.textSecondary }]}>Change it</Text>
        <View style={[s.askGroup, { backgroundColor: sky.card }]}>
          <Text style={[s.askText, { color: C.foreground }]}>{signUp.text}</Text>
        </View>
        {/* Quiet, so the lime stays with the one button at the foot of the screen. */}
        <TouchableOpacity
          onPress={onSignUp}
          style={[s.askBtn, { borderColor: C.foreground }]}
          accessibilityRole="button"
          accessibilityLabel={signUp.button}
        >
          <Text style={[s.askBtnText, { color: C.foreground }]}>{signUp.button}</Text>
        </TouchableOpacity>
      </Animated.View>
    );
  }

  const line = busy ? PLAN_EDIT_WORKING : reply;
  const field = (
    <View style={[s.field, { backgroundColor: sky.card }]}>
      <TextInput
        ref={inputRef}
        style={[s.input, { color: C.foreground }]}
        value={text}
        onChangeText={setText}
        onFocus={onFocus}
        onSubmitEditing={() => send(text)}
        placeholder={PLAN_EDIT_PLACEHOLDER}
        // textMuted, not textDim: small text has to pass 4.5:1.
        placeholderTextColor={C.textMuted}
        maxLength={PLAN_EDIT_MAX_CHARS}
        returnKeyType="send"
        blurOnSubmit
        editable={!busy}
        accessibilityLabel="Tell Drona AI what to change in your plan"
      />
      <TouchableOpacity
        onPress={() => send(text)}
        disabled={!canSend}
        // 34 pt to the eye, 44 pt to the thumb.
        hitSlop={SEND_SLOP}
        style={[s.sendBtn, { backgroundColor: canSend ? C.foreground : C.muted }]}
        accessibilityRole="button"
        accessibilityLabel="Send"
      >
        <Feather name="arrow-up" size={16} color={canSend ? C.background : C.textMuted} />
      </TouchableOpacity>
    </View>
  );
  return (
    <Animated.View entering={FadeInDown.delay(260).duration(400)} onLayout={onLayout} style={s.wrap}>
      <Text accessibilityRole="header" style={[s.header, { color: C.textSecondary }]}>
        {changed ? 'Change something else' : 'Want something different?'}
      </Text>

      <BorderBeam size="md" colorVariant="mono" theme={mode} borderRadius={PILL_RADIUS} strength={0.6} active={(busy || arrived) && !reduceMotion}>
        {field}
      </BorderBeam>

      {line != null && (
        <Animated.Text
          key={line}
          entering={FadeIn.duration(220)}
          style={[s.reply, { color: busy ? C.textMuted : C.textSecondary }]}
          accessibilityLiveRegion="polite"
        >
          {line}
        </Animated.Text>
      )}

      {leftCopy && !busy && <Text style={[s.left, { color: C.textMuted }]}>{leftCopy}</Text>}

      {reply == null && !busy && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.ideas}
        >
          {PLAN_EDIT_IDEAS.map((idea) => (
            <TouchableOpacity
              key={idea}
              onPress={() => send(idea)}
              hitSlop={IDEA_SLOP}
              style={[s.idea, { backgroundColor: sky.card }]}
              accessibilityRole="button"
              accessibilityLabel={idea}
            >
              <Text style={[s.ideaText, { color: C.foreground }]}>{idea}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}
    </Animated.View>
  );
}

const PILL_RADIUS = 26;
const SEND_SLOP = { top: 5, bottom: 5, left: 5, right: 5 };
// Up and down only: sideways the chips sit 8 apart.
const IDEA_SLOP = { top: 6, bottom: 6 };

const s = StyleSheet.create({
  wrap: { marginTop: Spacing.lg },
  // Same label as the plan's (components/program/ProgramRoad 'reveal').
  header: { fontSize: 13, lineHeight: 18, marginBottom: 10 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderRadius: PILL_RADIUS, paddingLeft: 20, paddingRight: 8 },
  input: { flex: 1, fontSize: 16, lineHeight: 21, paddingVertical: 10 },
  sendBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },

  // Under the field, on its text edge: an iOS section footer.
  reply: { fontSize: 14, lineHeight: 20, marginTop: 10 },
  left: { fontSize: 13, lineHeight: 18, marginTop: 4 },

  ideas: { gap: 8, paddingTop: 12 },
  idea: { borderRadius: Radius.full, paddingHorizontal: 14, paddingVertical: 8 },
  ideaText: { fontSize: 13, lineHeight: 18 },

  askGroup: { borderRadius: Radius.xxl, borderCurve: 'continuous', padding: 16 },
  askText: { fontSize: 15, lineHeight: 21 },
  askBtn: { alignItems: 'center', justifyContent: 'center', minHeight: 48, borderWidth: 1, borderRadius: Radius.full, marginTop: 12 },
  askBtnText: { fontSize: 15, fontWeight: FontWeight.semibold },
});
