/**
 * The ask for a progress photo: a viewfinder with a body in it and a camera
 * button, and a few words. One tap opens the camera. Tapping beside it, the X
 * or Android's back button is "not now". The body is always the drawn one: this
 * comes up by itself, also in a gym, so it never shows a photo of the person.
 */
import { useEffect } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, ZoomIn } from 'react-native-reanimated';
import { Viewfinder } from '@/components/progress/Viewfinder';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { PressableScale } from '@/components/ui/PressableScale';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useTheme } from '@/hooks/useTheme';
import { tr } from '@/lib/i18n';

export function PhotoAskCard({ title, line, saved, onAdd, onLater }: {
  title: string; line: string;
  /** The small line that says where the photo goes. */
  saved: string | null; onAdd: () => void; onLater: () => void;
}) {
  const { C } = useTheme();
  useBodyPause(true); // mounted only while it shows
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onLater(); return true; });
    return () => sub.remove();
  }, [onLater]);
  return (
    <Portal>
      <Animated.View entering={FadeIn.duration(220)} exiting={FadeOut.duration(150)} style={s.back} accessibilityViewIsModal importantForAccessibility="yes">
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]} onPress={onLater} accessibilityElementsHidden importantForAccessibility="no" />
        <Animated.View entering={ZoomIn.duration(240)} style={[s.card, { backgroundColor: C.elevated, borderColor: C.borderSubtle }]}>
          <PressableScale onPress={onAdd} accessibilityRole="button" accessibilityLabel={tr('{title}. {line} {saved} Open the camera', { title, line, saved: saved ?? '' })} style={s.picture}>
            <Viewfinder width={186} background={C.muted} line={C.foreground} figure={C.handle} />
            <View style={[s.button, { backgroundColor: C.elevated }]}>
              <View style={[s.shoot, { backgroundColor: C.accent }]}><Icon name="camera" size={28} color={C.primaryFg} /></View>
            </View>
          </PressableScale>
          <Text style={[s.title, { color: C.foreground }]} accessibilityRole="header">{title}</Text>
          <Text style={[s.line, { color: C.textSecondary }]}>{line}</Text>
          {saved && (
            <View style={s.private}>
              <Icon name="lock" size={12} color={C.textSecondary} />
              <Text style={[s.privateText, { color: C.textSecondary }]}>{saved}</Text>
            </View>
          )}
          <Pressable onPress={onLater} hitSlop={10} accessibilityRole="button" accessibilityLabel={tr('Not now')} style={s.x}><Icon name="x" size={18} color={C.textMuted} /></Pressable>
        </Animated.View>
      </Animated.View>
    </Portal>
  );
}

const s = StyleSheet.create({
  back: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: Spacing.xxl },
  card: { width: '100%', maxWidth: 320, alignItems: 'center', borderRadius: Radius.xxl, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: Spacing.xl, paddingTop: Spacing.xxl, paddingBottom: Spacing.xl },
  // Room for the half of the button that hangs below the frame.
  picture: { alignItems: 'center', paddingBottom: 34 },
  button: { position: 'absolute', bottom: 0, width: 74, height: 74, borderRadius: 37, alignItems: 'center', justifyContent: 'center' },
  shoot: { width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, textAlign: 'center', marginTop: Spacing.md },
  line: { fontSize: FontSize.lg, textAlign: 'center', marginTop: 4 },
  private: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.lg },
  privateText: { flexShrink: 1, fontSize: FontSize.sm },
  x: { position: 'absolute', top: 14, right: 14, width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
});
