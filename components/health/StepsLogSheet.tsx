/**
 * Log today's steps by hand. For people who do not connect Apple Health or
 * Health Connect: one number, typed or set with the steppers and quick picks,
 * saved as today's steps (lib/stepsLog, source 'manual'). It then counts
 * toward the step goal and every steps card like a synced reading.
 *
 * Portal-based (never RN <Modal>, per the project's Android edge-to-edge
 * rule), built like components/program/MetricLogSheet: the sheet lifts over
 * the keyboard. The parent owns the save and passes `saving`.
 */
import { useBodyPause } from '@/hooks/useBodyPause';
import { useEffect, useState } from 'react';
import { keyboardCover } from '@/hooks/keyboardCover';
import {
  View, Text, Pressable, TouchableOpacity, StyleSheet, BackHandler, Keyboard, Platform,
  useWindowDimensions,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { SheetView } from '@/components/ui/SheetView';
import { haptics } from '@/lib/haptics';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { SheetHandle } from '@/components/ui/SheetHandle';
import {
  STEP_CHIPS, STEPS_STEP, bumpSteps, formatStepsFull, parseStepsText,
} from '@/lib/stepsEntry';
import { tr } from '@/lib/i18n';

interface Props {
  visible: boolean;
  /** Today's count when there is one, to prefill and say "Update". */
  current: number | null;
  /** The phase's step goal, shown under the title when there is one. */
  goal?: number | null;
  saving: boolean;
  onSave: (steps: number) => void;
  onClose: () => void;
}

const chipLabel = (n: number) => `${n / 1000}k`;

export function StepsLogSheet({ visible, current, goal, saving, onSave, onClose }: Props) {
  const { C } = useTheme();
  useBodyPause(visible);
  const insets = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const { mounted, slide } = useSheetSlide(visible);
  const [text, setText] = useState('');
  const [kbHeight, setKbHeight] = useState(0);

  useEffect(() => {
    if (!visible) { setKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => setKbHeight(keyboardCover(e)));
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, [visible]);

  // Prefill with today's count each time the sheet opens.
  useEffect(() => {
    if (visible) setText(current != null ? formatStepsFull(current) : '');
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);

  if (!mounted) return null;

  const steps = parseStepsText(text);
  const valid = steps != null;
  const accent = Colors.stat.steps;
  const bump = (delta: number) => {
    haptics.tick();
    setText(formatStepsFull(bumpSteps(steps ?? current ?? 0, delta)));
  };
  const pick = (n: number) => {
    haptics.selection();
    Keyboard.dismiss();
    setText(formatStepsFull(n));
  };
  const editing = current != null;

  return (
    <Portal>
      <View collapsable={false} style={s.backdrop} pointerEvents={visible ? 'auto' : 'none'}>
        {visible && (
          <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={saving ? undefined : onClose} />
          </Animated.View>
        )}
        <SheetView
          slide={slide}
          style={[s.sheet, {
            backgroundColor: C.elevated,
            paddingBottom: kbHeight > 0 ? Spacing.md : insets.bottom + Spacing.md,
            marginBottom: kbHeight,
            maxHeight: (winH - kbHeight) * 0.9,
          }]}
        >
          <Pressable style={{ flexShrink: 1 }}>
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={saving ? undefined : onClose} />
            <View style={s.header}>
              <View style={{ flex: 1 }}>
                <Text style={[s.title, { color: C.foreground }]}>{editing ? tr('Update steps') : tr('Log steps')}</Text>
                <Text style={[s.subtitle, { color: C.mutedFg }]}>
                  {goal ? tr("Today's steps. Your goal is {goal}.", { goal: formatStepsFull(goal) }) : tr("Today's steps, from your phone, watch or a guess.")}
                </Text>
              </View>
              <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} accessibilityRole="button" accessibilityLabel={tr('Close')}>
                <Icon name="x" size={15} color={C.foreground} />
              </TouchableOpacity>
            </View>

            <View style={s.valueRow}>
              <TouchableOpacity onPress={() => bump(-STEPS_STEP)} disabled={saving} style={[s.stepBtn, { borderColor: C.border }]} activeOpacity={0.7} accessibilityLabel={tr('{STEPS_STEP} steps less', { STEPS_STEP })}>
                <Icon name="minus" size={20} color={C.foreground} />
              </TouchableOpacity>
              <View style={s.readout}>
                <SheetTextInput
                  style={[s.input, { color: C.foreground }]}
                  value={text}
                  onChangeText={setText}
                  keyboardType="number-pad"
                  placeholder="0"
                  placeholderTextColor={C.textDim}
                  maxLength={7}
                  selectTextOnFocus
                  accessibilityLabel={tr('Steps today')}
                />
                <Text style={[s.unit, { color: C.textMuted }]}>{tr('steps today')}</Text>
              </View>
              <TouchableOpacity onPress={() => bump(STEPS_STEP)} disabled={saving} style={[s.stepBtn, { borderColor: C.border }]} activeOpacity={0.7} accessibilityLabel={tr('{STEPS_STEP} steps more', { STEPS_STEP })}>
                <Icon name="plus" size={20} color={C.foreground} />
              </TouchableOpacity>
            </View>

            <View style={s.chipRow}>
              {STEP_CHIPS.map((n) => {
                const active = steps === n;
                return (
                  <TouchableOpacity
                    key={n}
                    onPress={() => pick(n)}
                    disabled={saving}
                    style={[s.chip, { borderColor: active ? accent : C.border, backgroundColor: active ? colorWithAlpha(accent, 0.14) : 'transparent' }]}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.chipText, { color: active ? accent : C.textSecondary }]} maxFontSizeMultiplier={1.3}>{chipLabel(n)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              onPress={() => { if (steps != null) { haptics.selection(); onSave(steps); } }}
              disabled={saving || !valid}
              style={[s.saveBtn, { backgroundColor: C.accent, opacity: saving || !valid ? 0.6 : 1 }]}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel={tr("Save today's steps")}
            >
              {saving ? <OrbLoader color={C.primaryFg} /> : <Text style={[s.saveText, { color: C.primaryFg }]}>{editing ? tr('Update') : tr('Save')}</Text>}
            </TouchableOpacity>
          </Pressable>
        </SheetView>
      </View>
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.sm },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  valueRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: Spacing.lg },
  stepBtn: { width: 52, height: 52, borderRadius: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  readout: { alignItems: 'center', flex: 1 },
  input: { fontSize: 40, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'], textAlign: 'center', minWidth: 140, padding: 0 },
  unit: { fontSize: FontSize.sm, marginTop: 2, textTransform: 'uppercase', letterSpacing: 0.6 },
  chipRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: Spacing.xl },
  chip: { paddingHorizontal: 18, paddingVertical: 8, borderRadius: Radius.full, borderWidth: 1 },
  chipText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  saveBtn: { height: 52, borderRadius: Radius.xl, alignItems: 'center', justifyContent: 'center' },
  saveText: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.primaryFg },
});
