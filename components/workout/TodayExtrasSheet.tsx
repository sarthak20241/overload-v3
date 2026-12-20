/**
 * What the TODAY card's one small line opens for people who named yoga: the
 * 5 minute yoga flow with its poses, and the sports they named. Nothing starts
 * before a button here is pressed. The line itself: TodayLine.tsx.
 */
import { useEffect } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useTheme } from '@/hooks/useTheme';

export interface ExtraRow {
  key: string;
  title: string;
  about: string;
  button: string;
  /** Done, or added to the workout. */
  on?: boolean;
  onPress: () => void;
}

export function TodayExtrasSheet({ visible, title, rows, onClose }: {
  visible: boolean;
  title: string;
  rows: ExtraRow[];
  onClose: () => void;
}) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  useBodyPause(visible);
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);
  return (
    <Portal>
      {visible ? (
        <Pressable style={[s.backdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
          <SheetSlide>
            <View style={[s.sheet, { backgroundColor: C.elevated, paddingBottom: insets.bottom + Spacing.lg }]}>
              <Pressable>
                <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />
                <View style={s.header}>
                  <Text style={[s.title, { color: C.foreground }]} maxFontSizeMultiplier={1.4}>{title}</Text>
                  <TouchableOpacity onPress={onClose} style={[s.close, { backgroundColor: C.closeBtn }]} accessibilityRole="button" accessibilityLabel="Close">
                    <Icon name="x" size={16} color={C.foreground} />
                  </TouchableOpacity>
                </View>
                {rows.map((r, i) => (
                  <View key={r.key} style={[s.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border }]}>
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
                ))}
              </Pressable>
            </View>
          </SheetSlide>
        </Pressable>
      ) : null}
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.md, marginBottom: Spacing.xs },
  title: { flexShrink: 1, fontSize: FontSize.xl, fontWeight: FontWeight.black },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg, paddingVertical: Spacing.lg },
  words: { flex: 1 },
  name: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  about: { fontSize: FontSize.md, lineHeight: 19, marginTop: 3 },
  button: { minHeight: 40, paddingHorizontal: Spacing.lg, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: FontSize.md, fontWeight: FontWeight.bold },
});
