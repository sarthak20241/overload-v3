/**
 * The card for Drona's plan_day_workout tool: one day's own workout, a changed
 * version of a saved routine or a one-off, with every exercise shown. The tap
 * saves it for that day (lib/dailySuggestion requestPlanChange); the saved
 * routine is never changed. Rules and labels live in lib/dayWorkout.
 */
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { DronaMark } from '@/components/coach/DronaMark';
import { useUnits } from '@/hooks/useBasicInfo';
import { dayExerciseLine, type CoachDayWorkout } from '@/lib/dayWorkout';
import { dayLabel } from '@/lib/coachSchedule';
import { OrbLoader } from '@/components/ui/OrbLoader';
import type { ScheduleApplyResult } from './ScheduleChangeCard';

export function DayWorkoutCard({
  plan,
  today,
  result,
  busy,
  onApply,
}: {
  plan: CoachDayWorkout;
  today: string;
  result: ScheduleApplyResult | null;
  busy: boolean;
  onApply: () => void;
}) {
  const { C } = useTheme();
  const units = useUnits();
  const done = !!result && !result.error;
  const label = dayLabel(plan.day, today);
  // "today" and "tomorrow" read in lower case mid-sentence; a date keeps its own.
  const when = label === 'Today' || label === 'Tomorrow' ? label.toLowerCase() : label;
  const title = done ? `Set for ${when}` : result?.error ? 'Not set' : `Workout for ${when}`;
  const blocked = !!plan.problem;

  return (
    <Animated.View
      entering={FadeInDown.duration(240)}
      style={[s.card, { backgroundColor: C.card, borderColor: C.primaryBorder }]}
    >
      <View style={s.head}>
        <DronaMark size={13} color={C.accentText} state="static" />
        <Text style={[s.title, { color: C.accentText }]}>{title}</Text>
      </View>

      {!!plan.summary && <Text style={[s.summary, { color: C.foreground }]}>{plan.summary}</Text>}

      <Text style={[s.name, { color: C.foreground }]} numberOfLines={2}>{plan.workout.name}</Text>
      <View style={s.list}>
        {plan.workout.exercises.map((e, i) => (
          <View key={i} style={s.exercise}>
            <Text style={[s.exName, { color: C.foreground }]}>{e.name}</Text>
            <Text style={[s.line, { color: C.textMuted }]}>{dayExerciseLine(e, units)}</Text>
            {!!e.note && <Text style={[s.line, { color: C.textDim }]}>{e.note}</Text>}
          </View>
        ))}
      </View>

      <Text style={[s.note, { color: C.textDim }]}>
        {plan.base
          ? `For ${when} only. Your saved ${plan.base.name ?? 'routine'} stays as it is.`
          : `A one-off for ${when}. Your saved routines stay as they are.`}
      </Text>
      {blocked && <Text style={[s.note, { color: C.textMuted }]}>{plan.problem}</Text>}
      {result?.error && <Text style={[s.note, { color: C.textMuted }]}>{result.error}</Text>}
      {done && plan.day === today && (
        <Text style={[s.note, { color: C.textDim }]}>
          {result?.pickShown === false ? 'Your TODAY card shows it next time you open Home.' : 'Your TODAY card shows it now. Tap Start there when you are ready.'}
        </Text>
      )}

      {!done && !blocked && (
        <TouchableOpacity
          onPress={onApply}
          disabled={busy}
          style={[s.apply, { backgroundColor: Colors.primary, opacity: busy ? 0.6 : 1 }]}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel="Use this workout"
        >
          {busy ? <OrbLoader size="small" color={Colors.primaryFg} /> : <Icon name="calendar" size={14} color={Colors.primaryFg} />}
          <Text style={s.applyText}>Use this workout</Text>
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
  name: { fontSize: FontSize.base, fontWeight: FontWeight.bold, marginTop: 2 },
  list: { gap: 8 },
  exercise: { gap: 2 },
  exName: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  line: { fontSize: FontSize.xs, lineHeight: 16, fontVariant: ['tabular-nums'] },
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
  applyText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.primaryFg },
});
