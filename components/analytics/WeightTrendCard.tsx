/**
 * The Weight card on Analytics. It answers: what do I weigh really (the 7-day
 * average, as the big number), where is it going (pace), how far did I come
 * (change in the picked period), and when am I there (to goal, with a date when
 * the pace leads to it). Numbers: lib/weightTrend.ts, chart:
 * components/ui/WeightTrendChart.tsx. A touched day takes over the big number.
 */
import { useEffect, useMemo, useState } from 'react';
import { AppState, View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { MiniAreaChart } from '@/components/ui/MiniAreaChart';
import { PeriodPicker } from '@/components/ui/ChartParts';
import { SampleChart } from '@/components/ui/SampleChart';
import { UnitSwitch } from '@/components/ui/UnitSwitch';
import { WeightTrendChart } from '@/components/ui/WeightTrendChart';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { localDayISO } from '@/lib/bodyLog';
import { sampleWeight } from '@/lib/sampleCharts';
import {
  dayIndex, dayNumberLabel, goalDay, goalDirection, inPeriod, msToNextLocalDay, paceTone, periodChange, PERIODS,
  weightTrend, type Period, type WeightUnit,
} from '@/lib/weightTrend';
import { dec, tr } from '@/lib/i18n';

const SPOKEN: Record<Period, string> = { '1M': tr('1 month'), '3M': tr('{months} months', { months: 3 }), '6M': tr('{months} months', { months: 6 }), '1Y': tr('1 year'), ALL: tr('All time') };
const PERIOD_OPTIONS = PERIODS.map((p) => ({ key: p, label: p === 'ALL' ? tr('All||period') : p === '1Y' ? tr('1Y||year') : p, spoken: SPOKEN[p] }));

const one = (v: number) => dec((Math.round(v * 10) / 10).toFixed(1));
// Sign from the rounded number, so -0.04 reads "0.0", not "−0.0".
const signed = (v: number) => {
  const r = one(Math.abs(v));
  return (r === '0.0' ? '' : v > 0 ? '+' : '−') + r;
};

/** Today's day number, kept right while the screen stays open past midnight. */
function useLocalDayIndex(): number {
  const read = () => dayIndex(`${localDayISO()}T00:00:00.000Z`); // a date-only day, read as itself
  const [day, setDay] = useState(read);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { setDay(read()); arm(); }, msToNextLocalDay() + 1000);
    };
    arm();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') { setDay(read()); arm(); }
    });
    return () => { clearTimeout(timer); sub.remove(); };
  }, []);
  return day;
}

export function WeightTrendCard({ unit, log, ready, goal, chartWidth, onAdd, onHistory }: {
  unit: WeightUnit;
  log: { date: string; value: number }[];
  /** The log was read: until then an empty one shows no example. */
  ready: boolean;
  goal: number | null;
  chartWidth: number;
  onAdd: () => void;
  onHistory: () => void;
}) {
  const { C } = useTheme();
  // The same colour as the other lines: white on dark, near-black on light.
  // Green or red is kept for the pace, where it means good or bad.
  const color = C.primary;
  const trend = useMemo(() => weightTrend(log), [log]);
  const points = trend.points;
  const today = useLocalDayIndex();
  const [period, setPeriod] = useState<Period>('3M');
  const shown = useMemo(() => inPeriod(points, period, today), [points, period, today]);
  // The touched day, not a list index: a new period keeps the same reading or none.
  const [pickedDay, setPickedDay] = useState<number | null>(null);
  const pickedIndex = pickedDay == null ? -1 : shown.findIndex((p) => p.day === pickedDay);
  const picked = pickedIndex >= 0 ? shown[pickedIndex] : null;

  const avg = trend.latestAvg;
  const daysSince = points.length > 0 ? today - points[points.length - 1].day : 0;
  const stale = daysSince >= 7;
  // A pace from weigh-ins a week or more old is not "now": hide it until the next weigh-in.
  const pace = stale ? null : trend.weeklyRate;
  const dir = goalDirection(goal, avg, unit);
  const gap = goal != null && avg != null ? goal - avg : null;
  const tone = paceTone(pace, dir, unit, gap);
  const paceColor = tone === 'good' ? C.successText : tone === 'bad' ? C.dangerText : C.foreground;
  const change = periodChange(shown);
  const eta = goalDay(gap, pace, today, unit);

  const line = picked
    ? tr('{day} · weighed {value} {unit}', { day: dayNumberLabel(picked.day), value: one(picked.value), unit })
    : stale ? tr('7-day average · last weigh-in {daysSince} days ago', { daysSince }) : tr('7-day average');

  return (
    <View style={[s.card, { backgroundColor: C.card }]}>
      <View style={s.header}>
        <View style={s.headerLeft}>
          <Text style={[s.title, { color: C.foreground }]}>{tr('Weight')}</Text>
          <UnitSwitch kind="body" surface="analytics_weight" />
        </View>
        <TouchableOpacity
          onPress={onAdd}
          style={[s.add, { backgroundColor: C.muted }]}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={tr('Log weight')}
        >
          <Icon name="plus" size={16} color={C.foreground} />
        </TouchableOpacity>
      </View>

      {avg == null ? (
        <View style={s.sample}>
          <SampleChart pending={!ready} hint={tr('Tap + to weigh in and start your line.')}>
            <MiniAreaChart data={sampleWeight(null)} width={chartWidth} height={120} color={color} />
          </SampleChart>
        </View>
      ) : (
        <>
          <Text style={[s.big, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
            {one(picked ? picked.avg : avg)}<Text style={[s.bigUnit, { color: C.textMuted }]}> {unit}</Text>
          </Text>
          <Text style={[s.line, { color: stale && !picked ? C.warningText : C.textMuted }]}>{line}</Text>

          {points.length < 2 ? (
            <View style={s.sample}>
              <SampleChart hint={tr('Log another day to see your line.')}>
                <MiniAreaChart data={sampleWeight(dir)} width={chartWidth} height={120} color={color} />
              </SampleChart>
            </View>
          ) : (
            <>
              <View style={s.periods}>
                <PeriodPicker options={PERIOD_OPTIONS} selected={period} onSelect={(p) => { setPickedDay(null); setPeriod(p); }} />
              </View>
              {shown.length < 2 ? (
                <Text style={[s.none, { color: C.textMuted }]}>{tr('Not enough weigh-ins here')}</Text>
              ) : (
                <View style={s.plot}>
                  <WeightTrendChart
                    points={shown}
                    endDay={today}
                    width={chartWidth}
                    unit={unit}
                    goal={goal}
                    color={color}
                    surface={C.card}
                    gridColor={C.borderSubtle}
                    goalColor={C.textMuted}
                    labelColor={C.textMuted}
                    labelStrong={C.foreground}
                    active={pickedIndex >= 0 ? pickedIndex : null}
                    onActive={(i) => setPickedDay(i == null ? null : shown[i]?.day ?? null)}
                    valueText={picked ? tr('{avg} {unit} average, {line}', { avg: one(picked.avg), unit, line }) : undefined}
                  />
                </View>
              )}

              <View style={[s.stats, { borderTopColor: C.borderSubtle }]}>
                <Stat
                  label={tr('Pace')}
                  value={pace == null ? '–' : `${signed(pace)} ${unit}`}
                  sub={pace != null ? tr('a week') : stale ? tr('weigh in again') : tr('needs a week')}
                  color={paceColor}
                />
                <Stat
                  label={tr('Change||weight')}
                  value={change == null ? '–' : `${signed(change)} ${unit}`}
                  // The first weigh-in in view, not the period's name: three weeks of data are not "3 months".
                  sub={change == null ? tr('no weigh-ins') : today - shown[0].day > 366 ? tr('since the start') : tr('since {day}', { day: dayNumberLabel(shown[0].day) })}
                />
                {goal != null && gap != null && (
                  <Stat
                    label={tr('To goal')}
                    value={dir === 'hold' ? tr('There') : `${one(Math.abs(gap))} ${unit}`}
                    sub={dir !== 'hold' && eta != null ? tr('about {eta}', { eta: dayNumberLabel(eta) }) : tr('goal {goal} {unit}', { goal: one(goal), unit })}
                  />
                )}
              </View>
            </>
          )}
        </>
      )}

      {points.length > 0 && (
        <TouchableOpacity onPress={onHistory} style={[s.history, { borderTopColor: C.borderSubtle }]} accessibilityRole="button">
          <Text style={[s.historyText, { color: C.textSecondary }]}>{tr('All weigh-ins')}</Text>
          <View style={s.historyRight}>
            <Text style={[s.historyText, { color: C.textMuted }]}>{log.length}</Text>
            <Icon name="chevron-right" size={14} color={C.textMuted} />
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
}

function Stat({ label, value, sub, color }: { label: string; value: string; sub: string; color?: string }) {
  const { C } = useTheme();
  return (
    <View style={s.stat}>
      <Text style={[s.statLabel, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{label}</Text>
      <Text style={[s.statValue, { color: color ?? C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{value}</Text>
      <Text style={[s.statLabel, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{sub}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.xl, padding: Spacing.lg, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  add: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  sample: { marginTop: Spacing.md },
  big: { fontSize: 34, lineHeight: 42, fontWeight: FontWeight.semibold, letterSpacing: -0.8, marginTop: Spacing.sm },
  bigUnit: { fontSize: FontSize.base, fontWeight: FontWeight.medium, letterSpacing: 0 },
  line: { fontSize: FontSize.sm, lineHeight: 17 },
  periods: { marginTop: Spacing.lg },
  plot: { marginTop: Spacing.lg },
  none: { fontSize: FontSize.sm, textAlign: 'center', marginVertical: 40 },
  stats: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.lg, paddingTop: Spacing.lg, borderTopWidth: StyleSheet.hairlineWidth },
  stat: { flex: 1 },
  statLabel: { fontSize: 11, lineHeight: 15 },
  statValue: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold, marginVertical: 2 },
  history: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: Spacing.lg, marginHorizontal: -Spacing.lg, marginBottom: -Spacing.lg, paddingHorizontal: Spacing.lg, paddingVertical: 14,
  },
  historyRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  historyText: { fontSize: FontSize.sm },
});
