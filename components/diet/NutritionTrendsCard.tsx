/**
 * NutritionTrendsCard: the diet slice of the Analytics tab. It answers three
 * questions, in this order: how much do I eat a day against my goal (the big
 * number), how often do I land (days on target), and which days were off (the
 * bars). The four tiles under the chart give each macro's average against its
 * goal, and a tap on one puts it in the chart. Protein is judged as a minimum;
 * carbs and fat are shown, not judged (lib/calorieBars.ts).
 *
 * 7, 14 or 30 days with a bar a day (14 by default), or 3 months with a bar a
 * week, and back to earlier periods. A touched bar takes over the big number.
 * Self-contained (loads its own history, reloads on focus). It opens with the
 * days it showed last; with no food logged it shows a faded example
 * (components/ui/SampleChart) and the way to the diary.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { Icon } from '@/components/ui/Icon';
import { Spacing, Radius, FontSize, FontWeight, colorWithAlpha, mixHex } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser } from '@/hooks/useClerkUser';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { useSupabaseClient } from '@/lib/supabase';
import { hasLoggedFood, loadNutritionRange, useNutritionTargets, ymd, type DayNutrition, type NutritionTargets } from '@/lib/dietData';
import {
  calorieBars, canStepBack, daysIn, periodFor, PERIODS, versusGoal, versusText, weekBars, WEEKS_DAYS,
  type BarRule, type PeriodDays,
} from '@/lib/calorieBars';
import { CalorieBarChart } from '@/components/diet/CalorieBarChart';
import { PeriodPicker } from '@/components/ui/ChartParts';
import { useViewChoice } from '@/lib/viewChoice';
import { SampleChart } from '@/components/ui/SampleChart';
import { sampleCalorieDays } from '@/lib/sampleCharts';
import { haptics } from '@/lib/haptics';
import { language, lc, locale, shortDate, tr } from '@/lib/i18n';

const CHART_H = 176;

const DEFAULT_DAYS: PeriodDays = 14;
const MONTH = [tr('Jan'), tr('Feb'), tr('Mar'), tr('Apr'), tr('May'), tr('Jun'), tr('Jul'), tr('Aug'), tr('Sep'), tr('Oct'), tr('Nov'), tr('Dec')];
const WEEKDAY = [tr('Sun'), tr('Mon'), tr('Tue'), tr('Wed'), tr('Thu'), tr('Fri'), tr('Sat')];
const dateOf = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const dayLabel = (d: Date) => shortDate(MONTH[d.getMonth()], d.getDate());
const rangeLabel = (a: Date, b: Date) => a.getMonth() !== b.getMonth() ? `${dayLabel(a)} – ${dayLabel(b)}`
  : language() === 'en' ? `${dayLabel(a)} – ${b.getDate()}` : `${a.getDate()}–${dayLabel(b)}`;
const num = (n: number) => Math.round(n).toLocaleString(locale('en-US'));

type MetricKey = 'calories' | 'protein' | 'carbs' | 'fat';
interface Metric {
  key: MetricKey;
  label: string;
  /** Beside the big number. */
  unit: string;
  /** Right after a number in a sentence or a tile. */
  short: string;
  rule: BarRule;
  of: (d: DayNutrition) => number;
  goal: (t: NutritionTargets) => number;
}
const METRICS: Metric[] = [
  { key: 'calories', label: tr('Calories'), unit: 'kcal', short: '', rule: 'range', of: (d) => d.kcal, goal: (t) => t.kcal },
  { key: 'protein', label: tr('Protein'), unit: 'g', short: 'g', rule: 'atLeast', of: (d) => d.protein_g, goal: (t) => t.protein },
  { key: 'carbs', label: tr('Carbs'), unit: 'g', short: 'g', rule: 'none', of: (d) => d.carb_g, goal: (t) => t.carb },
  { key: 'fat', label: tr('Fat'), unit: 'g', short: 'g', rule: 'none', of: (d) => d.fat_g, goal: (t) => t.fat },
];

const PERIOD_OPTIONS = [
  ...PERIODS.map((p) => ({ key: p as number, label: tr('{p}D||days', { p }), spoken: tr('{p} days', { p }) })),
  { key: WEEKS_DAYS, label: '3M', spoken: tr('{months} months', { months: 3 }) },
];

type Theme = ReturnType<typeof useTheme>['C'];

/** The chart's colours for one metric: its own hue, and that hue faded into the card. */
function colorsFor(C: Theme, key: MetricKey) {
  const bar = C.macro[key];
  return {
    bar,
    under: mixHex(C.card, bar, 0.45),
    over: C.foreground,
    overBase: mixHex(C.card, C.foreground, 0.4),
    line: C.textMuted,
    base: C.borderLight,
    label: C.textMuted,
    labelStrong: C.foreground,
  };
}

/** What the card keeps on the phone: the days it showed last. */
type Loaded = { key: string; weekly: boolean; history: DayNutrition[] };

export function NutritionTrendsCard() {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const userId = user?.id;
  const { targetsOn } = useNutritionTargets();
  const [pickedDays, setDays] = useState<PeriodDays>(DEFAULT_DAYS);
  // One bar a day for a short period, or one a week for 3 months. The pick is kept.
  const [view, setView] = useViewChoice('nutrition-chart', ['days', 'weeks'] as const, 'days');
  const days: number = view === 'weeks' ? WEEKS_DAYS : pickedDays;
  // 0 ends today; 1 is the period just before it, and so on.
  const [offset, setOffset] = useState(0);
  // The loaded days and which period they are, so a period still loading is
  // drawn dimmed instead of under the new period's header. It starts from the
  // days shown last time, so the card is there when the tab opens.
  const [loaded, setLoaded] = useState<Loaded | null>(() => readCache<Loaded>('nutritionTrend', userId));
  // Whether the user has ever logged food. Then the real card stays, with its
  // controls, even for a period with nothing logged; only a user who never
  // logged sees the example. Days are kept on the phone only for a logger.
  const [everLogged, setEverLogged] = useState(() => loaded != null);
  // Bumped each time the screen comes into focus, so food logged elsewhere
  // shows on return. Starts at 0: the first focus does the first load.
  const [focusTick, setFocusTick] = useState(0);
  // The period whose load failed, so the card says so instead of leaving the
  // last period's bars dimmed under the new header for good.
  const [failed, setFailed] = useState<string | null>(null);
  useFocusEffect(useCallback(() => { setFocusTick((t) => t + 1); }, []));

  // The tab is built early, maybe before the phone's saved days are read.
  useEffect(() => {
    if (!userId) return;
    let on = true;
    hydrateCache(userId, ['nutritionTrend']).then(() => {
      const kept = readCache<Loaded>('nutritionTrend', userId);
      if (!on || !kept) return;
      setEverLogged(true);
      setLoaded((now) => now ?? kept);
    });
    return () => { on = false; };
  }, [userId]);

  const span = periodFor(new Date(), days, offset);
  const key = `${ymd(span.start)}:${daysIn(span)}`;
  useEffect(() => {
    if (focusTick === 0) return;
    let on = true;
    setFailed(null);
    // strict: a failed read must not pass for "no food logged" and show the example.
    loadNutritionRange(supabase, span.start, daysIn(span), { strict: true })
      .then(async (h) => {
        // An empty period is not "never": ask once more before the example.
        const ever = h.some((d) => d.kcal > 0) || everLogged || await hasLoggedFood(supabase);
        if (!on) return;
        const next = { key, weekly: days === WEEKS_DAYS, history: h };
        if (ever) {
          setEverLogged(true);
          // Only a view the card can open in: 7 and 30 days are not remembered.
          if (offset === 0 && (days === DEFAULT_DAYS || days === WEEKS_DAYS)) writeCache('nutritionTrend', userId, next);
        }
        setLoaded(next);
      })
      .catch(() => { if (on) setFailed(key); });
    return () => { on = false; };
    // `key` stands for the span; everLogged only saves a read here, and a
    // change to it needs no reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, key, focusTick]);

  const retry = () => setFocusTick((t) => t + 1);
  if (!loaded) return <Waiting failed={failed === key} onRetry={retry} />;

  return (
    <NutritionTrendsView
      history={loaded.history}
      weekly={loaded.weekly}
      stale={loaded.key !== key}
      everLogged={everLogged}
      failed={failed === key}
      onRetry={retry}
      days={days}
      offset={offset}
      onDays={(d) => {
        setOffset(0);
        if (d === WEEKS_DAYS) { setView('weeks'); return; }
        setView('days');
        setDays(d as PeriodDays);
      }}
      onOffset={setOffset}
      targetsOn={targetsOn}
    />
  );
}

/** The card's place while its first days are read, so the page below does not jump. */
export function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const { C } = useTheme();
  const block = { backgroundColor: C.muted, borderRadius: Radius.md };
  return (
    <View style={[s.card, { backgroundColor: C.card }]}>
      <View style={s.header}>
        <Text style={[s.title, { color: C.foreground }]}>{tr('Nutrition')}</Text>
      </View>
      {failed ? (
        <TouchableOpacity onPress={onRetry} accessibilityRole="button">
          <Text style={[s.failed, { color: C.textMuted }]}>{tr("Couldn't load these days. Tap to try again.")}</Text>
        </TouchableOpacity>
      ) : (
        <View accessibilityLabel={tr('Loading')} accessible>
          <View style={[block, { width: 130, height: 34, marginTop: Spacing.sm + 4 }]} />
          <View style={[block, { height: 34, marginTop: Spacing.lg + 21 }]} />
          <View style={[block, { height: CHART_H, marginTop: Spacing.lg }]} />
          <View style={[block, { height: 78, marginTop: Spacing.lg + 42 }]} />
        </View>
      )}
    </View>
  );
}

/** The card itself, from days already read. */
export function NutritionTrendsView({
  history, weekly, stale, everLogged, failed, onRetry, days, offset, onDays, onOffset, targetsOn,
}: {
  history: DayNutrition[];
  /** Drawn as one bar a week. It belongs to these days, not to the picked
   *  period: while the next one loads, the last one keeps its own shape. */
  weekly: boolean;
  /** These are the last period's days: the new ones are still being read. */
  stale: boolean;
  everLogged: boolean;
  failed: boolean;
  onRetry: () => void;
  days: number;
  offset: number;
  onDays: (days: number) => void;
  onOffset: (offset: number) => void;
  targetsOn: (date: Date) => NutritionTargets;
}) {
  const { C } = useTheme();
  const { width } = useWindowDimensions();
  const [metricKey, setMetricKey] = useState<MetricKey>('calories');
  // The touched day, by its date: a new period or a new day never moves it to another bar.
  const [pickedIso, setPickedIso] = useState<string | null>(null);
  const chartWidth = width - Spacing.xl * 2 - Spacing.lg * 2;
  const metric = METRICS.find((m) => m.key === metricKey)!;
  const colors = colorsFor(C, metric.key);
  const todayIso = ymd(new Date());

  // Each day against the goal it had: fuel days, one-day goals, past changes.
  const all = useMemo(() => METRICS.map((m) => {
    const goalFor = (iso: string) => m.goal(targetsOn(dateOf(iso)));
    const { bars, summary } = calorieBars(history.map((d) => ({ dayIso: d.dayIso, kcal: m.of(d) })), goalFor, todayIso, m.rule);
    return { m, goalFor, bars, summary, versus: versusGoal(bars), goalToday: Math.round(goalFor(todayIso)) };
  }), [history, targetsOn, todayIso]);

  if (!everLogged) {
    // Around the user's own goal when they have one. No day counts as today:
    // the example shows finished days.
    const sample = sampleCalorieDays(new Date(), (iso) => targetsOn(dateOf(iso)).kcal);
    return (
      <View style={[s.card, { backgroundColor: C.card }]}>
        <Text style={[s.title, { color: C.foreground }]}>{tr('Nutrition')}</Text>
        <View style={{ marginTop: Spacing.md }}>
          <SampleChart
            hint={tr('Log a meal to see your days against your calorie goal.')}
            action={{ label: tr('Log a meal'), onPress: () => router.push('/nutrition' as any) }}
          >
            <CalorieBarChart
              bars={calorieBars(sample.days, sample.goal, '').bars}
              label={tr('An example')}
              width={chartWidth}
              height={CHART_H}
              colors={colorsFor(C, 'calories')}
            />
          </SampleChart>
        </View>
      </View>
    );
  }

  const { bars: dayBars, summary, versus, goalFor } = all.find((x) => x.m.key === metric.key)!;
  const weeks = weekly ? weekBars(dayBars, goalFor, metric.rule) : null;
  const bars = weeks ?? dayBars;
  const { start, end } = periodFor(new Date(), days, offset);
  const backOk = canStepBack(days, offset);
  const span = days === WEEKS_DAYS ? tr('{months} months', { months: 3 }) : tr('{days} days', { days });
  const pickedIndex = pickedIso == null ? -1 : bars.findIndex((b) => b.dayIso === pickedIso);
  const picked = pickedIndex >= 0 ? bars[pickedIndex] : null;
  const pickedWeek = pickedIndex >= 0 ? weeks?.[pickedIndex] : undefined;
  const loggedAny = bars.some((b) => b.status !== 'none');
  const today = dayBars.find((b) => b.today && b.status !== 'none');

  // The big number and the line under it: the touched day or week, else the average,
  // else (only today is logged) today so far.
  let big = '–';
  let line = tr('Nothing logged in these days');
  if (picked) {
    const d = dateOf(picked.dayIso);
    const when = pickedWeek
      ? picked.today ? tr('This week’s average') : tr('{d} average', { d: rangeLabel(d, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6)) })
      : picked.today ? tr('Today so far') : `${WEEKDAY[d.getDay()]}, ${dayLabel(d)}`;
    big = picked.status === 'none' ? '–' : num(picked.kcal);
    const gap = picked.status === 'none' ? (pickedWeek?.today ? tr('no full day yet') : tr('nothing logged')) : picked.today && !pickedWeek ? '' : lc(versusText(picked.kcal - picked.goal, picked.goal, metric.short));
    line = gap ? `${when} · ${gap}` : when;
  } else if (summary.avgKcal != null) {
    big = num(summary.avgKcal);
    const gap = versus ? lc(versusText(versus.diff, versus.avgGoal, metric.short)) : '';
    line = gap ? tr('Daily average · {gap}', { gap }) : tr('Daily average');
  } else if (today) {
    big = num(today.kcal);
    line = tr('Today so far');
  }
  const judged = metric.rule !== 'none' && summary.logged > 0;
  const loggedDays = dayBars.filter((b) => !b.today && b.status !== 'none').length;
  const doneDays = dayBars.filter((b) => !b.today).length;
  const setPick = (i: number | null) => setPickedIso(i == null ? null : bars[i]?.dayIso ?? null);
  const spoken = (weekly ? tr('{label} per day, {start}, each week against its goal', { label: metric.label, start: rangeLabel(start, end) }) : tr('{label} per day, {start}, each day against its goal', { label: metric.label, start: rangeLabel(start, end) }));

  return (
    <View style={[s.card, { backgroundColor: C.card }]}>
      <View style={s.header}>
        <Text style={[s.title, { color: C.foreground }]}>{tr('Nutrition')}</Text>
        <View style={s.stepper}>
          <TouchableOpacity
            onPress={() => onOffset(offset + 1)}
            disabled={!backOk}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={tr('Previous {span}', { span })}
          >
            <Icon name="chevron-left" size={16} color={backOk ? C.textSecondary : C.borderLight} />
          </TouchableOpacity>
          <Text style={[s.range, { color: C.textSecondary }]} maxFontSizeMultiplier={1.3}>{rangeLabel(start, end)}</Text>
          <TouchableOpacity
            onPress={() => onOffset(offset - 1)}
            disabled={offset === 0}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={tr('Next {span}', { span })}
          >
            <Icon name="chevron-right" size={16} color={offset > 0 ? C.textSecondary : C.borderLight} />
          </TouchableOpacity>
        </View>
      </View>

      {failed && (
        <TouchableOpacity onPress={onRetry} accessibilityRole="button">
          <Text style={[s.failed, { color: C.textMuted }]}>{tr("Couldn't load these days. Tap to try again.")}</Text>
        </TouchableOpacity>
      )}

      <View style={stale && s.stale}>
        <View style={s.hero}>
          <View style={s.heroLeft}>
            <Text style={[s.big, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {big}<Text style={[s.bigUnit, { color: C.textMuted }]}> {metric.unit}</Text>
            </Text>
          </View>
          {pickedWeek && pickedWeek.days > 0 && (
            <View style={s.heroRight}>
              <Text style={[s.side, { color: C.foreground }]} maxFontSizeMultiplier={1.2}>
                {pickedWeek.logged}<Text style={{ color: C.textMuted }}>/{pickedWeek.days}</Text>
              </Text>
              <Text style={[s.sideLabel, { color: C.textMuted }]} maxFontSizeMultiplier={1.2}>{tr('days logged')}</Text>
            </View>
          )}
          {!picked && (judged || (metric.rule === 'none' && loggedDays > 0)) && (
            <View style={s.heroRight}>
              <Text style={[s.side, { color: C.foreground }]} maxFontSizeMultiplier={1.2}>
                {judged ? summary.inRange : loggedDays}
                <Text style={{ color: C.textMuted }}>/{judged ? summary.logged : doneDays}</Text>
              </Text>
              <Text style={[s.sideLabel, { color: C.textMuted }]} maxFontSizeMultiplier={1.2}>{judged ? tr('days on target') : tr('days logged')}</Text>
            </View>
          )}
        </View>
        <Text style={[s.line, { color: C.textMuted }]}>{line}</Text>
      </View>

      <View style={s.periods}>
        <PeriodPicker options={PERIOD_OPTIONS} selected={days} onSelect={(d) => { setPickedIso(null); onDays(d); }} />
      </View>

      {loggedAny && (
        <View style={[s.plot, stale && s.stale]}>
          <CalorieBarChart
            bars={bars}
            weekly={weekly}
            label={spoken}
            width={chartWidth}
            height={CHART_H}
            colors={colors}
            active={pickedIndex >= 0 ? pickedIndex : null}
            onActive={setPick}
            valueText={picked ? `${big} ${metric.unit}, ${line}` : undefined}
          />
          {metric.rule !== 'none' && (
            <View style={s.legend}>
              <Key color={colors.bar} label={tr('On target')} C={C} />
              <Key color={colors.under} label={tr('Under')} C={C} />
              {metric.rule === 'range' && <Key color={colors.over} label={tr('Over')} C={C} />}
            </View>
          )}
        </View>
      )}

      <View style={[s.tiles, { borderTopColor: C.borderSubtle }, stale && s.stale]}>
        {all.map(({ m, summary: sum, versus: v, goalToday, bars: b }) => {
          const on = m.key === metric.key;
          // Only today is logged: today, like the big number.
          const value = sum.avgKcal ?? b.find((x) => x.today && x.status !== 'none')?.kcal ?? null;
          const goal = v?.avgGoal ?? goalToday;
          return (
            <TouchableOpacity
              key={m.key}
              style={[s.tile, on && { backgroundColor: C.muted }]}
              onPress={() => { if (!on) { haptics.selection(); setMetricKey(m.key); } }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={tr('{label}: {x}{x2}. Show in the chart', { label: m.label, x: value == null ? tr('nothing logged') : tr('{value} {unit} a day', { value: num(value), unit: m.unit }), x2: goal > 0 ? tr(', goal {goal}', { goal: num(goal) }) : '' })}
            >
              <Text style={[s.tileLabel, { color: on ? C.foreground : C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>{m.label}</Text>
              <Text style={[s.tileValue, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {value == null ? '–' : `${num(value)}${m.short}`}
              </Text>
              <View style={[s.track, { backgroundColor: colorWithAlpha(C.macro[m.key], 0.2) }]}>
                <View style={[s.fill, { backgroundColor: C.macro[m.key], width: `${goal > 0 && value != null ? Math.min(100, (value / goal) * 100) : 0}%` }]} />
              </View>
              <Text style={[s.tileGoal, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {goal > 0 ? tr('of {goal}{short}', { goal: num(goal), short: m.short }) : tr('no goal')}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function Key({ color, label, C }: { color: string; label: string; C: Theme }) {
  return (
    <View style={s.key}>
      <View style={[s.swatch, { backgroundColor: color }]} />
      <Text style={[s.keyText, { color: C.textMuted }]} maxFontSizeMultiplier={1.3}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.xl, padding: Spacing.lg },
  stale: { opacity: 0.4 },
  failed: { fontSize: FontSize.sm, marginTop: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
  title: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  range: { fontSize: FontSize.sm, fontVariant: ['tabular-nums'] },
  hero: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: Spacing.sm, minHeight: 42 },
  heroLeft: { flexShrink: 1 },
  big: { fontSize: 34, lineHeight: 42, fontWeight: FontWeight.semibold, letterSpacing: -0.8 },
  bigUnit: { fontSize: FontSize.base, fontWeight: FontWeight.medium, letterSpacing: 0 },
  heroRight: { alignItems: 'flex-end', paddingBottom: 5 },
  side: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  sideLabel: { fontSize: 11, marginTop: 1 },
  line: { fontSize: FontSize.sm, lineHeight: 17 },
  periods: { marginTop: Spacing.lg },
  plot: { marginTop: Spacing.lg },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.lg, rowGap: 4, marginTop: Spacing.md },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  keyText: { fontSize: 11 },
  // The tiles run a little past the card's padding, so the picked one's fill
  // lines its text up with the rest of the card.
  tiles: { flexDirection: 'row', gap: 2, marginTop: Spacing.lg, paddingTop: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth, marginHorizontal: -Spacing.sm, marginBottom: -4 },
  tile: { flex: 1, paddingHorizontal: Spacing.sm, paddingVertical: Spacing.sm, borderRadius: Radius.md },
  tileLabel: { fontSize: 11, fontWeight: FontWeight.medium },
  tileValue: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold, marginTop: 2 },
  tileGoal: { fontSize: 11, marginTop: 5 },
  track: { height: 4, borderRadius: 2, marginTop: 6, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
});
