/**
 * Sign-up's "All done!" beat, right after the commit hold and before the
 * plan build: the fist bump (ui/FistBump), then the words.
 */
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { FistBump } from '@/components/ui/FistBump';
import Animated, { Easing, FadeInDown, SlideInRight } from 'react-native-reanimated';
import { Colors, FontFamily, FontSize, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { tr } from '@/lib/i18n';

export function CommitReady({ title }: { title: string }) {
  const { C } = useTheme();
  return (
    <Animated.View entering={SlideInRight.duration(360).easing(Easing.out(Easing.cubic))} style={r.wrap}>
      <FistBump holeColor={C.heroWash[1]} />

      <Animated.View entering={FadeInDown.delay(250).duration(350)} style={r.doneRow}>
        <View style={[r.check, { backgroundColor: C.primary }]}>
          <Icon name="check" size={11} color={C.primaryFg} />
        </View>
        <Text style={[r.doneText, { color: C.foreground }]}>{tr('All done!')}</Text>
      </Animated.View>
      <Animated.Text entering={FadeInDown.delay(330).duration(350)} style={[r.title, { color: C.foreground }]}>
        {title}
      </Animated.Text>
    </Animated.View>
  );
}

const r = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', paddingTop: Spacing.xxl, paddingHorizontal: Spacing.xl },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.xl },
  check: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { fontSize: FontSize.sm, fontWeight: '600' },
  title: {
    fontFamily: FontFamily.display,
    fontSize: 28,
    lineHeight: 34,
    textAlign: 'center',
    marginTop: Spacing.md,
  },
});
