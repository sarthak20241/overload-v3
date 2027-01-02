/**
 * What the TODAY card's one small line opens for people who named yoga: the
 * 5 minute yoga flow with a clip of each pose, and the sports they named. Nothing starts
 * before a button here is pressed. The line itself: TodayLine.tsx.
 */
import { useEffect } from 'react';
import { Animated, BackHandler, Pressable, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ClipRow, ClipScrollView } from '@/components/exercises/ClipScroll';
import { ExerciseClipThumb, openExerciseDetails } from '@/components/exercises/ExerciseClip';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useNativeSheet } from '@/hooks/useNativeSheet';
import { useTheme } from '@/hooks/useTheme';
import type { WarmupMove } from '@/lib/warmup';
import { tr } from '@/lib/i18n';

export interface ExtraRow {
  key: string;
  title: string;
  about: string;
  button: string;
  /** Done, or added to the workout. */
  on?: boolean;
  onPress: () => void;
  /** Its poses, each with a clip. A tap on one shows how to do it. */
  moves?: readonly WarmupMove[];
}

export function TodayExtrasSheet({ visible, title, rows, onClose }: {
  visible: boolean;
  title: string;
  rows: ExtraRow[];
  onClose: () => void;
}) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { mounted, slid, onSheetLayout, slideStyle } = useNativeSheet(visible);
  useBodyPause(visible);
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);
  if (!visible && !mounted) return null;
  return (
    <Portal>
      <View collapsable={false} style={s.fill} pointerEvents={visible ? 'auto' : 'none'}>
        {visible ? <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]} onPress={onClose} /> : null}
        <Animated.View style={[s.slide, slideStyle]} pointerEvents="box-none">
          <View onLayout={onSheetLayout} style={[s.sheet, { backgroundColor: C.elevated, maxHeight: height * 0.85 }]}>
            <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />
            <View style={s.header}>
              <Text style={[s.title, { color: C.foreground }]} maxFontSizeMultiplier={1.4}>{title}</Text>
              <TouchableOpacity onPress={onClose} style={[s.close, { backgroundColor: C.closeBtn }]} accessibilityRole="button" accessibilityLabel={tr('Close')}>
                <Icon name="x" size={16} color={C.foreground} />
              </TouchableOpacity>
            </View>
            <ClipScrollView style={s.scroll} contentContainerStyle={{ paddingBottom: insets.bottom + Spacing.lg }} alwaysBounceVertical={false} showsVerticalScrollIndicator={false}>
              {rows.map((r, i) => (
                <View key={r.key} style={[s.block, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border }]}>
                  <View style={s.row}>
                    <View style={s.words}>
                      <Text style={[s.name, { color: C.foreground }]}>
                        {r.title}
                        {r.on ? <>{'\u00A0'}<Icon name="check" size={14} color={C.successText} /></> : null}
                      </Text>
                      <Text style={[s.about, { color: C.textMuted }]}>{r.about}</Text>
                    </View>
                    <TouchableOpacity
                      onPress={r.onPress}
                      style={[s.button, { backgroundColor: r.on || i > 0 ? C.closeBtn : C.primary }]}
                      accessibilityRole="button"
                      accessibilityLabel={`${r.button}: ${r.title}`}
                    >
                      <Text style={[s.buttonText, { color: r.on || i > 0 ? C.foreground : C.primaryFg }]} maxFontSizeMultiplier={1.3}>{r.button}</Text>
                    </TouchableOpacity>
                  </View>
                  {r.moves?.map((m) => (
                    <ClipRow key={m.name} style={s.move}>
                      {(live) => (
                        <>
                          {/* The still first: players made during the slide slow it down. */}
                          <ExerciseClipThumb exercise={{ name: m.name }} subject={{ from: 'warmup' }} size={56} live={live && slid && visible} />
                          <Pressable
                            onPress={() => openExerciseDetails({ name: m.name }, { from: 'warmup' })}
                            style={({ pressed }) => [s.words, pressed && { opacity: 0.6 }]}
                            accessibilityRole="button"
                            accessibilityLabel={`${tr(m.name)}, ${tr(m.dose)}`}
                            accessibilityHint={tr('Shows how to do it')}
                          >
                            <Text style={[s.moveName, { color: C.foreground }]}>{tr(m.name)}</Text>
                            <Text style={[s.dose, { color: C.textMuted }]}>{tr(m.dose)}</Text>
                          </Pressable>
                        </>
                      )}
                    </ClipRow>
                  ))}
                </View>
              ))}
            </ClipScrollView>
          </View>
        </Animated.View>
      </View>
    </Portal>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  slide: { flex: 1, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.md, marginBottom: Spacing.xs },
  title: { flexShrink: 1, fontSize: FontSize.xl, fontWeight: FontWeight.black },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  // Shrinks to what the sheet has room for, and never grows past its content.
  scroll: { flexGrow: 0, flexShrink: 1 },
  block: { paddingVertical: Spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  move: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, marginTop: Spacing.md },
  moveName: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  dose: { fontSize: FontSize.sm, marginTop: 2 },
  words: { flex: 1 },
  name: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  about: { fontSize: FontSize.md, lineHeight: 19, marginTop: 3 },
  button: { minHeight: 40, paddingHorizontal: Spacing.lg, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: FontSize.md, fontWeight: FontWeight.bold },
});
