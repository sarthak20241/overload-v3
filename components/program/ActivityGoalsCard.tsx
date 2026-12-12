/**
 * Dashboard row: today's steps and this week's cardio.
 *
 * Steps show for anyone whose phone sends them (Apple Health / Health Connect,
 * mirrored into daily_metrics by lib/healthSync): against the phase's step
 * goal when it has one (taps through to Goal & Plan, where the goals live),
 * else as today's count beside the last 7 days (taps through to Health).
 * Cardio shows only against a phase's cardio goal, and opens the cardio sheet
 * to start a session or log one already done.
 *
 * Renders nothing with no step reading today and no cardio goal (no Health
 * connection, a failed read), so the row never says "0 steps" by mistake.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { useFocusEffect, useRouter } from 'expo-router';
import { useTheme } from '@/hooks/useTheme';
import { useSupabaseClient } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { cardioLine, goalProgress, shortSteps, stepsLine, type GoalProgress } from '@/lib/activityGoals';
import { loadActivityProgress } from '@/lib/activityProgress';
import { activityTargetsFrom, type ActivityTargets } from '@/lib/dashboardProgram';
import { loadActiveProgram, peekActiveProgram, type ActiveProgram } from '@/lib/programData';
import { averageLabel, stepsAverage, type StepsDay } from '@/lib/activityView';
import { loadStepsWeek, onStepsSynced, peekStepsWeek } from '@/lib/stepsWeek';
import { PressableScale } from '@/components/ui/PressableScale';
import { useSync } from '@/components/SyncProvider';
import { CardioSheet } from '@/components/program/CardioSheet';
import { track } from '@/lib/analytics';
import { Colors, Radius, Spacing, FontSize, FontWeight } from '@/constants/theme';

function GoalHalf({
  icon, label, value, line, progress, color,
}: {
  icon: 'activity' | 'heart' | 'footprints';
  label: string;
  value: string;
  line: string;
  progress: GoalProgress;
  color: string;
}) {
  const { C } = useTheme();
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <View style={styles.head}>
        <Icon name={icon} size={12} color={color} />
        <Text style={[styles.label, { color }]}>{label}</Text>
        <View style={{ flex: 1 }} />
        <Text style={[styles.value, { color: C.foreground }]}>{value}</Text>
      </View>
      <View style={[styles.track, { backgroundColor: C.muted }]}>
        <View style={[styles.fill, { backgroundColor: color, width: `${Math.round(progress.fraction * 100)}%` }]} />
      </View>
      <Text style={[styles.line, { color: progress.met ? color : C.textMuted }]} numberOfLines={1}>
        {line}
      </Text>
    </View>
  );
}

/** Steps with no goal: today's count, and the week as 7 small bars (today last, full colour). */
function StepsWeekHalf({ week, today, color }: { week: StepsDay[]; today: number; color: string }) {
  const { C } = useTheme();
  const avg = stepsAverage(week);
  const top = Math.max(1, ...week.map((d) => d.steps ?? 0));
  // Says how many days the average rests on: one reading is not a habit.
  const line = avg == null
    ? 'Steps today'
    : avg.days === 1
      ? `${shortSteps(avg.steps)} yesterday`
      : today >= avg.steps
        ? `Above your ${avg.days}-day average of ${shortSteps(avg.steps)}`
        : `Your ${averageLabel(avg.days)} is ${shortSteps(avg.steps)}`;
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <View style={styles.head}>
        <Icon name="footprints" size={12} color={color} />
        <Text style={[styles.label, { color }]}>Steps</Text>
        <View style={{ flex: 1 }} />
        <Text style={[styles.value, { color: C.foreground }]}>{today.toLocaleString('en-US')}</Text>
      </View>
      <View style={styles.bars}>
        {week.map((d, i) => (
          <View
            key={d.date}
            style={[
              styles.bar,
              {
                backgroundColor: d.steps == null ? C.muted : color,
                opacity: d.steps == null || i === week.length - 1 ? 1 : 0.35,
                height: d.steps == null ? 3 : Math.max(3, Math.round((d.steps / top) * 18)),
              },
            ]}
          />
        ))}
      </View>
      <Text style={[styles.line, { color: C.textMuted }]} numberOfLines={1}>{line}</Text>
    </View>
  );
}

export function ActivityGoalsCard() {
  const { C } = useTheme();
  const router = useRouter();
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const clerkId = user?.id ?? null;
  const [targets, setTargets] = useState<ActivityTargets | null>(null);
  const [cardio, setCardio] = useState<GoalProgress | null>(null);
  const [week, setWeek] = useState<StepsDay[] | null>(() => (clerkId ? peekStepsWeek(clerkId) ?? null : null));
  // Only the newest reading may paint: the cached program's run and the
  // revalidated one can resolve out of order.
  const runSeq = useRef(0);
  const stepsSeq = useRef(0);
  const [cardioOpen, setCardioOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // A queued workout counts until it syncs; re-read when the queue changes so
  // the count holds steady across the upload.
  const { pendingCount } = useSync();

  const readSteps = useCallback((fresh?: boolean) => {
    if (!clerkId) { setWeek(null); return; }
    const seq = ++stepsSeq.current;
    loadStepsWeek(supabase, clerkId, { fresh }).then((w) => {
      // A failed read keeps what is on screen.
      if (seq === stepsSeq.current && w) setWeek(w);
    });
  }, [supabase, clerkId]);

  // Steps: on focus, and again after each health sync that wrote new readings
  // (the sync runs on app open, after this card has painted).
  useFocusEffect(useCallback(() => { readSteps(); }, [readSteps]));
  useEffect(() => onStepsSynced(() => readSteps(true)), [readSteps]);

  // The goals come from the program the dashboard shares (cached, so this
  // paints without waiting on it); only the week's cardio is read here, and
  // read again only if the fresh program moved the goals.
  useFocusEffect(useCallback(() => {
    if (!clerkId) { setTargets(null); setCardio(null); return; }
    let live = true;
    let shown: ActivityTargets | null | undefined;
    const run = (program: ActiveProgram | null) => {
      const next = activityTargetsFrom(program);
      if (shown !== undefined && JSON.stringify(next) === JSON.stringify(shown)) return;
      shown = next;
      const seq = ++runSeq.current;
      setTargets(next);
      if (next?.cardioTarget == null) { setCardio(null); return; }
      loadActivityProgress(supabase, clerkId, { stepsTarget: null, cardioTarget: next.cardioTarget }).then((p) => {
        if (live && seq === runSeq.current) setCardio(p?.cardio ?? null);
      });
    };
    const cached = peekActiveProgram(clerkId);
    if (cached !== undefined) run(cached);
    loadActiveProgram(supabase, clerkId).then(
      (p) => { if (live) run(p); },
      // A failed program read hides the goal parts, as before, unless a
      // cached program already answered.
      () => { if (live && cached === undefined) run(null); },
    );
    return () => { live = false; };
  }, [supabase, clerkId, pendingCount, reloadKey]));

  // Today's reading: none yet today (no Health connection, or the sync has
  // not run) hides the steps half rather than showing 0.
  const todaySteps = week?.[week.length - 1]?.steps ?? null;
  const stepsGoal = todaySteps != null ? goalProgress(todaySteps, targets?.stepsTarget) : null;
  const showSteps = todaySteps != null;
  if (!showSteps && !cardio) return null;
  const stepsColor = Colors.stat.steps;
  const cardioColor = Colors.stat.streak;
  return (
    <View style={{ paddingHorizontal: Spacing.xl, marginBottom: Spacing.xxl }}>
      <View style={[styles.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
        {showSteps && (
          <PressableScale
            haptic="tap"
            onPress={() => {
              track('steps_card_tapped', { has_goal: !!stepsGoal, steps: todaySteps });
              router.push(stepsGoal ? '/goal-plan' : '/health');
            }}
            style={{ flex: 1 }}
            accessibilityRole="button"
            accessibilityLabel={stepsGoal
              ? `Steps today, ${todaySteps} of ${stepsGoal.target}`
              : `Steps today, ${todaySteps}. Open Health`}
          >
            {stepsGoal ? (
              <GoalHalf
                icon="footprints"
                label="Steps"
                value={`${shortSteps(stepsGoal.done)} / ${shortSteps(stepsGoal.target)}`}
                line={stepsLine(stepsGoal)}
                progress={stepsGoal}
                color={stepsColor}
              />
            ) : (
              <StepsWeekHalf week={week!} today={todaySteps!} color={stepsColor} />
            )}
          </PressableScale>
        )}
        {showSteps && cardio && <View style={[styles.divider, { backgroundColor: C.borderSubtle }]} />}
        {cardio && (
          <PressableScale
            haptic="tap"
            onPress={() => {
              track('cardio_sheet_opened', { done: cardio.done, target: cardio.target });
              setCardioOpen(true);
            }}
            style={{ flex: 1 }}
            accessibilityRole="button"
            accessibilityLabel="Log cardio"
          >
            <GoalHalf
              icon="heart"
              label="Cardio"
              value={`${cardio.done} / ${cardio.target}`}
              line={cardioLine(cardio)}
              progress={cardio}
              color={cardioColor}
            />
          </PressableScale>
        )}
      </View>
      <CardioSheet
        visible={cardioOpen}
        onClose={() => setCardioOpen(false)}
        onLogged={() => setReloadKey((k) => k + 1)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold, letterSpacing: 0.6, textTransform: 'uppercase' },
  value: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  line: { fontSize: FontSize.xs },
  divider: { width: 1, alignSelf: 'stretch' },
  bars: { height: 18, flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  bar: { flex: 1, borderRadius: 2 },
});
