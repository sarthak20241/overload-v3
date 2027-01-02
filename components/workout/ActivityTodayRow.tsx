/**
 * "Activity today" on the TODAY card's two sheets (the session preview and the
 * done-for-today sheet): today's walks, runs and rides in one line, totalled by
 * kind (lib/activityView `activityToday`). A tap opens History's Activity view.
 * Draws nothing when there is nothing to show. It only reports: a walk never
 * counts as the day's session.
 */
import { memo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { PressableScale } from '@/components/ui/PressableScale';
import { useTheme } from '@/hooks/useTheme';
import type { ActivityKind, ActivityToday } from '@/lib/activityView';
import { Colors, Spacing, Radius, FontSize, FontWeight, IconSize } from '@/constants/theme';
import { tr } from '@/lib/i18n';

/** An activity's kind as an icon (History's activity cards use the same). */
export const ACTIVITY_ICON: Record<ActivityKind, 'footprints' | 'route' | 'bike' | 'activity' | 'navigation'> = {
  walk: 'footprints',
  hike: 'navigation',
  run: 'route',
  ride: 'bike',
  swim: 'activity',
  row: 'activity',
  other: 'activity',
};

export const ActivityTodayRow = memo(function ActivityTodayRow({ line, onPress }: { line: ActivityToday | null; onPress: () => void }) {
  const { C } = useTheme();
  if (!line) return null;
  return (
    <PressableScale
      onPress={onPress}
      style={[s.row, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
      accessibilityRole="button"
      accessibilityLabel={tr('Activity today: {text}', { text: line.text })}
      accessibilityHint={tr('Opens your activity in History')}
    >
      <View style={[s.icon, { backgroundColor: C.washFill }]}>
        <Icon name={ACTIVITY_ICON[line.kind]} size={IconSize.sm} color={Colors.stat.steps} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.label, { color: C.textMuted }]}>{tr('ACTIVITY TODAY')}</Text>
        <Text style={[s.text, { color: C.foreground }]} numberOfLines={1}>{line.text}</Text>
      </View>
      <Icon name="chevron-right" size={IconSize.md} color={C.textMuted} />
    </PressableScale>
  );
});

const s = StyleSheet.create({
  row: {
    flexDirection: 'row', alignItems: 'center', gap: Spacing.md,
    paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md,
    borderRadius: Radius.lg, borderWidth: 1,
  },
  icon: { width: 28, height: 28, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6 },
  text: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, marginTop: 2 },
});
