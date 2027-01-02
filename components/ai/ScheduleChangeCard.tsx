/**
 * The card for Drona's change_schedule tool: which days change, and to what.
 * Nothing changes until the button is tapped; the tap asks the server to save
 * the days and remake today's pick (lib/dailySuggestion requestPlanChange).
 * Rules and labels live in lib/coachSchedule so they are tested.
 */
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { DronaMark } from '@/components/coach/DronaMark';
import { scheduleLine, type CoachSchedule } from '@/lib/coachSchedule';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { tr } from '@/lib/i18n';

export interface ScheduleApplyResult {
  error: string | null;
  /** The new TODAY pick reached the dashboard. False: Home shows it on its next open. */
  pickShown?: boolean;
}

export function ScheduleChangeCard({
  schedule,
  today,
  result,
  busy,
  onApply,
}: {
  schedule: CoachSchedule;
  /** The user's local day (YYYY-MM-DD), for "Today" / "Tomorrow". */
  today: string;
  result: ScheduleApplyResult | null;
  busy: boolean;
  onApply: () => void;
}) {
  const { C } = useTheme();
  const done = !!result && !result.error;
  const title = done ? tr('Plan changed') : result?.error ? tr('Not changed') : tr('Change your plan');
  const blocked = !!schedule.problem;

  return (
    <Animated.View
      entering={FadeInDown.duration(240)}
      style={[s.card, { backgroundColor: C.card, borderColor: C.primaryBorder }]}
    >
      <View style={s.head}>
        <DronaMark size={13} color={C.accentText} state="static" />
        <Text style={[s.title, { color: C.accentText }]}>{title}</Text>
      </View>

      {!!schedule.summary && <Text style={[s.summary, { color: C.foreground }]}>{schedule.summary}</Text>}

      <View style={s.list}>
        {schedule.changes.map((c) => {
          const line = scheduleLine(c, today);
          return (
            <View key={c.day} style={s.row}>
              <Text style={[s.when, { color: C.textMuted }]}>{line.when}</Text>
              <Text style={[s.what, { color: C.foreground }]} numberOfLines={1}>{line.what}</Text>
            </View>
          );
        })}
      </View>

      {blocked && <Text style={[s.note, { color: C.textMuted }]}>{schedule.problem}</Text>}
      {result?.error && <Text style={[s.note, { color: C.textMuted }]}>{result.error}</Text>}
      {done && (
        <Text style={[s.note, { color: C.textDim }]}>
          {result?.pickShown === false
            ? tr('Saved. Your TODAY card shows it next time you open Home. The other days stay on your rotation.')
            : tr('Your TODAY card follows this now. The other days stay on your rotation.')}
        </Text>
      )}

      {!done && !blocked && (
        <TouchableOpacity
          onPress={onApply}
          disabled={busy}
          style={[s.apply, { backgroundColor: C.accent, opacity: busy ? 0.6 : 1 }]}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={tr('Apply to my plan')}
        >
          {busy ? <OrbLoader size="small" color={C.accentFg} /> : <Icon name="calendar" size={14} color={C.accentFg} />}
          <Text style={[s.applyText, { color: C.accentFg }]}>{tr('Apply to my plan')}</Text>
        </TouchableOpacity>
      )}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  card: {
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: 10,
    marginTop: 8,
    marginBottom: 4,
    alignSelf: 'flex-start',
    maxWidth: '92%',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { flex: 1, fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.3, textTransform: 'uppercase' },
  summary: { fontSize: FontSize.sm, lineHeight: 20 },
  list: { gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  when: { width: 92, fontSize: FontSize.sm },
  what: { flex: 1, fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  note: { fontSize: FontSize.xs, lineHeight: 16, marginTop: 2 },
  apply: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: Radius.md,
    marginTop: 2,
  },
  applyText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
});
