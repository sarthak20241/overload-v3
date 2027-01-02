/**
 * The card for Drona's log_outside_workout tool: a session done somewhere the
 * app did not see (another app, paper, memory), with every exercise and set
 * Drona read, so the user checks it before anything is saved. The tap queues
 * it like any finished workout (lib/coachWorkoutLog, lib/syncQueue).
 */
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { DronaMark } from '@/components/coach/DronaMark';
import { useUnits } from '@/hooks/useBasicInfo';
import { setLabel, type CoachWorkoutLog } from '@/lib/coachWorkoutLog';
import { dayLabel } from '@/lib/coachSchedule';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { tr } from '@/lib/i18n';

export interface OutsideWorkoutResult {
  error: string | null;
}

export function OutsideWorkoutCard({
  log,
  today,
  routineMatched,
  result,
  busy,
  onApply,
}: {
  log: CoachWorkoutLog;
  today: string;
  /** The routine named on the log is one of the user's: the rotation counts it. */
  routineMatched: boolean;
  result: OutsideWorkoutResult | null;
  busy: boolean;
  onApply: () => void;
}) {
  const { C } = useTheme();
  const units = useUnits();
  const done = !!result && !result.error;
  const title = done ? tr('Added to History') : result?.error ? tr('Not saved') : tr('Add this workout');
  const blocked = !!log.problem;
  const sets = log.exercises.reduce((n, e) => n + e.sets.length, 0);

  return (
    <Animated.View
      entering={FadeInDown.duration(240)}
      style={[s.card, { backgroundColor: C.card, borderColor: C.primaryBorder }]}
    >
      <View style={s.head}>
        <DronaMark size={13} color={C.accentText} state="static" />
        <Text style={[s.title, { color: C.accentText }]}>{title}</Text>
      </View>

      {!!log.summary && <Text style={[s.summary, { color: C.foreground }]}>{log.summary}</Text>}

      <View style={s.header}>
        <Text style={[s.name, { color: C.foreground }]} numberOfLines={2}>{log.name}</Text>
        <Text style={[s.meta, { color: C.textMuted }]}>
          {tr('{day}  {x}  {sets} sets', { day: dayLabel(log.day, today), x: log.durationGiven ? `${log.durationMinutes} min` : `~${log.durationMinutes} min`, sets })}
        </Text>
      </View>

      <View style={s.list}>
        {log.exercises.map((e, i) => (
          <View key={i} style={s.exercise}>
            <Text style={[s.exName, { color: C.foreground }]}>{e.name}</Text>
            <Text style={[s.sets, { color: C.textMuted }]}>{e.sets.map((x) => setLabel(x, units)).join('  ·  ')}</Text>
          </View>
        ))}
      </View>

      {log.routineName && (
        <Text style={[s.note, { color: C.textDim }]}>
          {routineMatched
            ? tr('Counts as your {routineName} day, so your TODAY card moves on to the next session.', { routineName: log.routineName })
            : tr('You have no saved routine called "{routineName}", so this saves as a one-off.', { routineName: log.routineName })}
        </Text>
      )}
      {log.unclear.map((u, i) => (
        <Text key={i} style={[s.note, { color: C.textDim }]}>{tr('Check: {u}', { u })}</Text>
      ))}
      {blocked && <Text style={[s.note, { color: C.textMuted }]}>{log.problem}</Text>}
      {result?.error && <Text style={[s.note, { color: C.textMuted }]}>{result.error}</Text>}

      {!done && !blocked && (
        <TouchableOpacity
          onPress={onApply}
          disabled={busy}
          style={[s.apply, { backgroundColor: C.accent, opacity: busy ? 0.6 : 1 }]}
          activeOpacity={0.85}
          accessibilityRole="button"
          accessibilityLabel={tr('Save to History')}
        >
          {busy ? <OrbLoader size="small" color={C.accentFg} /> : <Icon name="check" size={14} color={C.accentFg} />}
          <Text style={[s.applyText, { color: C.accentFg }]}>{tr('Save to History')}</Text>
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
  header: { gap: 2, marginTop: 2 },
  name: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  meta: { fontSize: FontSize.sm, fontVariant: ['tabular-nums'] },
  list: { gap: 8 },
  exercise: { gap: 2 },
  exName: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  sets: { fontSize: FontSize.xs, lineHeight: 16, fontVariant: ['tabular-nums'] },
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
