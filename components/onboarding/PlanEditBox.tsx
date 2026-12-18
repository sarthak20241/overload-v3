/**
 * The plan reveal's Drona text box (lib/planEdit.ts).
 *
 * It is pinned above the main button, so it is always in view: the person
 * never has to scroll to learn the plan can change. They type a change or tap
 * an idea; the plan above changes in place, in about 3 seconds, and goes to
 * the part that moved. No sheet and no chat history on
 * screen: the earlier changes ride with each request (lib/planEdit history),
 * so Drona keeps them.
 *
 * The field's edge glows (Border Beam, components/beam): slow and soft while
 * it waits, full while Drona is redoing the plan. One calm blue, the hue of
 * the sky behind it, so the main button stays the one bright thing. Less-motion phones get no glow.
 *
 * The ideas show only while the keyboard is up. Once the run's changes are
 * used, the box becomes Drona's ask to sign up; the main button under it is
 * the way to do that.
 *
 * It is in the page, not a Portal, so a plain TextInput that keeps its own
 * text is safe on Android.
 */
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { revealSurface } from '@/components/program/ProgramRoad';
import { BorderBeam } from '@/components/beam';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { MicButton, useMicAvailable } from '@/components/voice/MicButton';
import { useMicDraft } from '@/components/voice/useMicDraft';
import { haptics } from '@/lib/haptics';
import { PLAN_EDIT_IDEAS, PLAN_EDIT_MAX_CHARS, PLAN_EDIT_PLACEHOLDER, PLAN_EDIT_WORKING } from '@/lib/planEdit';


interface Props {
  busy: boolean;
  /** Drona's last answer (what changed, or why it did not go through). */
  reply: string | null;
  /** The run's changes are used (lib/planEdit planEditGate): Drona's ask to sign up. */
  signUpText: string | null;
  /** "2 more changes before you sign up", or null. */
  leftCopy: string | null;
  onSend: (text: string) => void;
  onFocus?: () => void;
}

export function PlanEditBox({ busy, reply, signUpText, leftCopy, onSend, onFocus }: Props) {
  const { C, mode } = useTheme();
  const sky = revealSurface(mode);
  // A control's edge has to show against what is around it (3:1), in both themes.
  const well = mode === 'dark'
    ? { fill: 'rgba(0,0,0,0.28)', edge: 'rgba(255,255,255,0.30)' }
    : { fill: '#FFFFFF', edge: 'rgba(20,30,60,0.26)' };
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  // People who asked their phone for less motion get the words alone.
  const reduceMotion = useReducedMotion();

  const send = (value: string) => {
    const v = value.trim();
    if (!v || busy || signUpText) return;
    haptics.selection();
    setText('');
    onSend(v);
  };
  const canSend = text.trim().length > 0 && !busy;
  // One round button, as in the food box: the mic while the box is empty,
  // the send arrow once there are words. No account here: visitor limits.
  const micReady = useMicAvailable(true);
  const [micBusy, setMicBusy] = useState(false);
  // The words as they talk. One line fits about 28 letters, so it shows the end.
  const draft = useMicDraft(text, setText, { max: PLAN_EDIT_MAX_CHARS, tail: 28 });
  const showMic = micReady && (micBusy || text.trim().length === 0);

  if (signUpText && !busy) {
    return (
      <Animated.View entering={FadeIn.duration(250)} style={[s.ask, { backgroundColor: sky.card }]}>
        <Text style={[s.askText, { color: C.foreground }]}>{signUpText}</Text>
      </Animated.View>
    );
  }

  // While Drona works the box itself says so (words + the thinking orb), so
  // the line above it is only ever Drona's answer.
  const line = busy ? null : reply;
  return (
    <View style={s.wrap}>
      {line != null && (
        <Animated.Text
          key={line}
          entering={FadeIn.duration(220)}
          style={[s.reply, { color: C.textSecondary }]}
          accessibilityLiveRegion="polite"
        >
          {line}
        </Animated.Text>
      )}
      {leftCopy && !busy && <Text style={[s.left, { color: C.textMuted }]}>{leftCopy}</Text>}

      {focused && !busy && (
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

      <BorderBeam
        size="md"
        // One calm blue, the sky's own hue. No colour shift.
        colorVariant="ocean"
        staticColors
        theme={mode}
        borderRadius={PILL_RADIUS}
        // Waiting: a soft pass. Working: the full beam. The speed stays the
        // same, so the light does not jump when Drona starts.
        strength={busy ? 1 : 0.8}
        duration={4.5}
        active={!reduceMotion}
      >
        <View style={[s.field, { backgroundColor: well.fill, borderColor: well.edge }]}>
          <TextInput
            style={[s.input, { color: C.foreground }]}
            value={draft.value}
            onChangeText={draft.onChangeText}
            onFocus={() => { setFocused(true); onFocus?.(); }}
            onBlur={() => setFocused(false)}
            onSubmitEditing={() => { if (!draft.drafting) send(text); }}
            placeholder={busy ? PLAN_EDIT_WORKING : PLAN_EDIT_PLACEHOLDER}
            // textMuted, not textDim: small text has to pass 4.5:1.
            placeholderTextColor={C.textMuted}
            maxLength={PLAN_EDIT_MAX_CHARS}
            returnKeyType="send"
            blurOnSubmit
            editable={!busy}
            accessibilityLabel="Tell Drona AI what to change in your plan"
          />
          {busy ? (
            // The app's own "Drona is thinking" mark, where the send arrow was.
            <View style={s.sendBtn} accessibilityLiveRegion="polite">
              <OrbLoader size={24} state="working" accessibilityLabel={PLAN_EDIT_WORKING} />
            </View>
          ) : showMic ? (
            <MicButton
              purpose="chat"
              visitor
              size={34}
              fill={C.foreground}
              onBusyChange={setMicBusy}
              onLive={draft.onLive}
              onText={draft.onText}
            />
          ) : (
            <TouchableOpacity
              onPress={() => send(text)}
              disabled={!canSend}
              // 34 pt to the eye, 44 pt to the thumb.
              hitSlop={SEND_SLOP}
              style={[s.sendBtn, { backgroundColor: canSend ? C.foreground : C.muted }]}
              accessibilityRole="button"
              accessibilityLabel="Send"
            >
              <Icon name="arrow-up" size={16} color={canSend ? C.background : C.textMuted} />
            </TouchableOpacity>
          )}
        </View>
      </BorderBeam>
    </View>
  );
}

const PILL_RADIUS = 26;
const SEND_SLOP = { top: 5, bottom: 5, left: 5, right: 5 };
// Up and down only: sideways the chips sit 8 apart.
const IDEA_SLOP = { top: 6, bottom: 6 };

const s = StyleSheet.create({
  wrap: { marginBottom: 10 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderRadius: PILL_RADIUS, borderWidth: 1, paddingLeft: 20, paddingRight: 8 },
  input: { flex: 1, fontSize: 16, lineHeight: 21, paddingVertical: 10 },
  sendBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },

  // Above the field: Drona's answer sits next to the plan it changed.
  reply: { fontSize: 14, lineHeight: 20, marginBottom: 8, paddingHorizontal: 4 },
  left: { fontSize: 13, lineHeight: 18, marginBottom: 8, paddingHorizontal: 4 },

  ideas: { gap: 8, paddingBottom: 10 },
  idea: { borderRadius: Radius.full, paddingHorizontal: 14, paddingVertical: 8 },
  ideaText: { fontSize: 13, lineHeight: 18 },

  ask: { borderRadius: Radius.xl, borderCurve: 'continuous', padding: 16, marginBottom: 10 },
  askText: { fontSize: 15, lineHeight: 21 },
});
