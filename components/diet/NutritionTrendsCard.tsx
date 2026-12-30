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
 * Self-contained (loads its own history, reloads on focus). It reads the 3
 * months once and cuts every period from them, so a change of period waits for
 * nothing; only a step back past them reads again. It opens with the days it
 * showed last. Days not read yet are shimmering bars, never another period's
 * numbers. With no food logged it shows a faded example
 * (components/ui/SampleChart) and the way to the diary.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Animated, { FadeIn } from 'react-native-reanimated';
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
  calorieBars, canStepBack, daysFrom, daysIn, periodFor, PERIODS, versusGoal, versusText, weekBars, WEEKS, WEEKS_DAYS,
  type BarRule, type PeriodDays,
} from '@/lib/calorieBars';
import { CalorieBarChart, CalorieBarsLoading, loadingFill } from '@/components/diet/CalorieBarChart';
import { Skeleton } from '@/components/diet/DayLoading';
import { PeriodPicker } from '@/components/ui/ChartParts';
import { useViewChoice } from '@/lib/viewChoice';
import { SampleChart } from '@/components/ui/SampleChart';
import { sampleCalorieDays } from '@/lib/sampleCharts';
import { haptics } from '@/lib/haptics';

const CHART_H = 176;

const DEFAULT_DAYS: PeriodDays = 14;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dateOf = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const dayLabel = (d: Date) => `${MONTH[d.getMonth()]} ${d.getDate()}`;
const rangeLabel = (a: Date, b: Date) => `${dayLabel(a)} – ${a.getMonth() === b.getMonth() ? b.getDate() : dayLabel(b)}`;
const num = (n: number) => Math.round(n).toLocaleString('en-US');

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
  { key: 'calories', label: 'Calories', unit: 'kcal', short: '', rule: 'range', of: (d) => d.kcal, goal: (t) => t.kcal },
  { key: 'protein', label: 'Protein', unit: 'g', short: 'g', rule: 'atLeast', of: (d) => d.protein_g, goal: (t) => t.protein },
  { key: 'carbs', label: 'Carbs', unit: 'g', short: 'g', rule: 'none', of: (d) => d.carb_g, goal: (t) => t.carb },
  { key: 'fat', label: 'Fat', unit: 'g', short: 'g', rule: 'none', of: (d) => d.fat_g, goal: (t) => t.fat },
];

const PERIOD_OPTIONS = [
  ...PERIODS.map((p) => ({ key: p as number, label: `${p}D`, spoken: `${p} days` })),
  { key: WEEKS_DAYS, label: '3M', spoken: '3 months' },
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

/** What the card keeps on the phone: the last 3 months, oldest first. */
type Kept = { history: DayNutrition[] };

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
  // The last 3 months. They start from the ones kept on the phone, so the card
  // is there when the tab opens.
  const [recent, setRecent] = useState<DayNutrition[] | null>(() => readCache<Kept>('nutritionTrend', userId)?.history ?? null);
  // Earlier periods, by their span, once stepped back to.
  const [past, setPast] = useState<Record<string, DayNutrition[]>>({});
  // Whether the user has ever logged food. Then the real card stays, with its
  // controls, even for a period with nothing logged; only a user who never
  // logged sees the example. Days are kept on the phone only for a logger.
  const [everLogged, setEverLogged] = useState(() => recent != null);
  // Bumped each time the screen comes into focus, so food logged elsewhere
  // shows on return. Starts at 0: the first focus does the first load.
  const [focusTick, setFocusTick] = useState(0);
  // The spans whose last read failed, so the card says so instead of shimmering for good.
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  useFocusEffect(useCallback(() => { setFocusTick((t) => t + 1); }, []));

  // The tab is built early, maybe before the phone's saved days are read.
  useEffect(() => {
    if (!userId) return;
    let on = true;
    hydrateCache(userId, ['nutritionTrend']).then(() => {
      const kept = readCache<Kept>('nutritionTrend', userId)?.history;
      if (!on || !kept) return;
      setEverLogged(true);
      setRecent((now) => now ?? kept);
    });
    return () => { on = false; };
  }, [userId]);

  const now = new Date();
  const keyOf = (p: { start: Date; end: Date }) => `${ymd(p.start)}:${daysIn(p)}`;
  const long = periodFor(now, WEEKS_DAYS, 0);
  const longKey = keyOf(long);
  useEffect(() => {
    if (focusTick === 0) return;
    let on = true;
    setFailed((f) => ({ ...f, [longKey]: false }));
    // strict: a failed read must not pass for "no food logged" and show the example.
    loadNutritionRange(supabase, long.start, daysIn(long), { strict: true })
      .then(async (h) => {
        // Three empty months are not "never": ask once more before the example.
        const ever = h.some((d) => d.kcal > 0) || everLogged || await hasLoggedFood(supabase);
        if (!on) return;
        if (ever) {
          setEverLogged(true);
          writeCache<Kept>('nutritionTrend', userId, { history: h });
        }
        setRecent(h);
      })
      .catch(() => { if (on) setFailed((f) => ({ ...f, [longKey]: true })); });
    return () => { on = false; };
    // `longKey` stands for the span; everLogged only saves a read here, and a
    // change to it needs no reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, longKey, focusTick]);

  // A period that starts before the 3 months has its own read.
  const span = periodFor(now, days, offset);
  const key = keyOf(span);
  const isPast = span.start < long.start;
  useEffect(() => {
    if (focusTick === 0 || !isPast) return;
    let on = true;
    setFailed((f) => ({ ...f, [key]: false }));
    loadNutritionRange(supabase, span.start, daysIn(span), { strict: true })
      .then((h) => { if (on) setPast((p) => ({ ...p, [key]: h })); })
      .catch(() => { if (on) setFailed((f) => ({ ...f, [key]: true })); });
    return () => { on = false; };
    // `key` stands for the span.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, userId, key, isPast, focusTick]);

  // Until this visit's read lands, days kept from an earlier date are shown as
  // what they are: a period that ends on the last kept day, under its own dates.
  const lastKept = recent?.length ? recent[recent.length - 1].dayIso : null;
  const cut = (p: { start: Date; end: Date }) => daysFrom(recent, ymd(p.start), daysIn(p));
  let shown = span;
  let history = isPast ? past[key] ?? null : cut(span);
  if (!history && !isPast && lastKept && lastKept < ymd(now)) {
    const kept = periodFor(dateOf(lastKept), days, offset);
    history = cut(kept);
    if (history) shown = kept;
  }

  const didFail = !!failed[isPast ? key : longKey];
  const retry = () => setFocusTick((t) => t + 1);
  if (!recent) return <Waiting failed={didFail} onRetry={retry} />;

  return (
    <NutritionTrendsView
      history={history}
      span={shown}
      everLogged={everLogged}
      failed={didFail}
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

const NO_DAYS: DayNutrition[] = [];

/** The read failed: says so, and a tap tries again. */
function LoadFailed({ onRetry }: { onRetry: () => void }) {
  const { C } = useTheme();
  return (
    <TouchableOpacity onPress={onRetry} accessibilityRole="button">
      <Text style={[s.failed, { color: C.textMuted }]}>Couldn't load these days. Tap to try again.</Text>
    </TouchableOpacity>
  );
}

/** The big number and its line, not known yet. As tall as the real ones. */
function HeroLoading() {
  const { C } = useTheme();
  return (
    <View accessible accessibilityLabel="Loading">
      <View style={[s.hero, s.heroLoading]}><Skeleton color={loadingFill(C)} width={124} height={28} radius={Radius.sm} /></View>
      <View style={s.lineLoading}><Skeleton color={loadingFill(C)} width={176} height={11} radius={4} /></View>
    </View>
  );
}

/** The card's place while its first days are read, so the page below does not jump. */
export function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const { C } = useTheme();
  const { width } = useWindowDimensions();
  return (
    <View style={[s.card, { backgroundColor: C.card }]}>
      <View style={s.header}>
        <Text style={[s.title, { color: C.foreground }]}>Nutrition</Text>
      </View>
      {failed ? <LoadFailed onRetry={onRetry} /> : (
        <>
          <HeroLoading />
          <View style={s.periods}><Skeleton color={loadingFill(C)} width="100%" height={34} radius={Radius.md} /></View>
          <View style={s.plot}>
            <CalorieBarsLoading count={DEFAULT_DAYS} width={width - Spacing.xl * 2 - Spacing.lg * 2} height={CHART_H} />
          </View>
          <View style={s.tilesLoading}><Skeleton color={loadingFill(C)} width="100%" height={88} radius={Radius.md} /></View>
        </>
      )}
    </View>
  );
}

/** The card itself. With no days yet (`history` null) every number and bar shimmers; the controls work. */
export function NutritionTrendsView({
  history: read, span: { start, end }, everLogged, failed, onRetry, days, offset, onDays, onOffset, targetsOn,
}: {
  /** The picked period's days, or null while they are being read. */
  history: DayNutrition[] | null;
  /** The days they cover, for the header. */
  span: { start: Date; end: Date };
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
  const loading = read == null;
  const history = read ?? NO_DAYS;
  const weekly = days === WEEKS_DAYS;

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
        <Text style={[s.title, { color: C.foreground }]}>Nutrition</Text>
        <View style={{ marginTop: Spacing.md }}>
          <SampleChart
            hint="Log a meal to see your days against your calorie goal."
            action={{ label: 'Log a meal', onPress: () => router.push('/nutrition' as any) }}
          >
            <CalorieBarChart
              bars={calorieBars(sample.days, sample.goal, '').bars}
              label="An example"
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
  const backOk = canStepBack(days, offset);
  const spanText = days === WEEKS_DAYS ? '3 months' : `${days} days`;
  const pickedIndex = pickedIso == null ? -1 : bars.findIndex((b) => b.dayIso === pickedIso);
  const picked = pickedIndex >= 0 ? bars[pickedIndex] : null;
  const pickedWeek = pickedIndex >= 0 ? weeks?.[pickedIndex] : undefined;
  const loggedAny = bars.some((b) => b.status !== 'none');
  const today = dayBars.find((b) => b.today && b.status !== 'none');

  // The big number and the line under it: the touched day or week, else the average,
  // else (only today is logged) today so far.
  let big = '–';
  let line = 'Nothing logged in these days';
  if (picked) {
    const d = dateOf(picked.dayIso);
    const when = pickedWeek
      ? picked.today ? 'This week’s average' : `${rangeLabel(d, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 6))} average`
      : picked.today ? 'Today so far' : `${WEEKDAY[d.getDay()]}, ${dayLabel(d)}`;
    big = picked.status === 'none' ? '–' : num(picked.kcal);
    const gap = picked.status === 'none' ? (pickedWeek?.today ? 'no full day yet' : 'nothing logged') : picked.today && !pickedWeek ? '' : versusText(picked.kcal - picked.goal, picked.goal, metric.short).toLowerCase();
    line = gap ? `${when} · ${gap}` : when;
  } else if (summary.avgKcal != null) {
    big = num(summary.avgKcal);
    const gap = versus ? versusText(versus.diff, versus.avgGoal, metric.short).toLowerCase() : '';
    line = gap ? `Daily average · ${gap}` : 'Daily average';
  } else if (today) {
    big = num(today.kcal);
    line = 'Today so far';
  }
  const judged = metric.rule !== 'none' && summary.logged > 0;
  const loggedDays = dayBars.filter((b) => !b.today && b.status !== 'none').length;
  const doneDays = dayBars.filter((b) => !b.today).length;
  const setPick = (i: number | null) => setPickedIso(i == null ? null : bars[i]?.dayIso ?? null);
  const spoken = `${metric.label} per day, ${rangeLabel(start, end)}, each ${weekly ? 'week' : 'day'} against its goal`;

  return (
    <View style={[s.card, { backgroundColor: C.card }]}>
      <View style={s.header}>
        <Text style={[s.title, { color: C.foreground }]}>Nutrition</Text>
        <View style={s.stepper}>
          <TouchableOpacity
            onPress={() => onOffset(offset + 1)}
            disabled={!backOk}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`Previous ${spanText}`}
          >
            <Icon name="chevron-left" size={16} color={backOk ? C.textSecondary : C.borderLight} />
          </TouchableOpacity>
          <Text style={[s.range, { color: C.textSecondary }]} maxFontSizeMultiplier={1.3}>{rangeLabel(start, end)}</Text>
          <TouchableOpacity
            onPress={() => onOffset(offset - 1)}
            disabled={offset === 0}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`Next ${spanText}`}
          >
            <Icon name="chevron-right" size={16} color={offset > 0 ? C.textSecondary : C.borderLight} />
          </TouchableOpacity>
        </View>
      </View>

      {failed && <LoadFailed onRetry={onRetry} />}

      {loading ? (failed ? null : <HeroLoading />) : (
      <Animated.View key={`hero:${days}`} entering={FadeIn.duration(180)}>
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
              <Text style={[s.sideLabel, { color: C.textMuted }]} maxFontSizeMultiplier={1.2}>days logged</Text>
            </View>
          )}
          {!picked && (judged || (metric.rule === 'none' && loggedDays > 0)) && (
            <View style={s.heroRight}>
              <Text style={[s.side, { color: C.foreground }]} maxFontSizeMultiplier={1.2}>
                {judged ? summary.inRange : loggedDays}
                <Text style={{ color: C.textMuted }}>/{judged ? summary.logged : doneDays}</Text>
              </Text>
              <Text style={[s.sideLabel, { color: C.textMuted }]} maxFontSizeMultiplier={1.2}>{judged ? 'days on target' : 'days logged'}</Text>
            </View>
          )}
        </View>
        <Text style={[s.line, { color: C.textMuted }]}>{line}</Text>
      </Animated.View>
      )}

      <View style={s.periods}>
        <PeriodPicker options={PERIOD_OPTIONS} selected={days} onSelect={(d) => { setPickedIso(null); onDays(d); }} />
      </View>

      {loading && !failed && (
        <View style={s.plot}>
          <CalorieBarsLoading count={weekly ? WEEKS : days} width={chartWidth} height={CHART_H} />
          {/* The legend's row, so the tiles below keep their place. */}
          {metric.rule !== 'none' && <View style={s.legendRoom} />}
        </View>
      )}
      {loggedAny && (
        <Animated.View key={`plot:${days}`} entering={FadeIn.duration(220)} style={s.plot}>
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
              <Key color={colors.bar} label="On target" C={C} />
              <Key color={colors.under} label="Under" C={C} />
              {metric.rule === 'range' && <Key color={colors.over} label="Over" C={C} />}
            </View>
          )}
        </Animated.View>
      )}

      <View style={[s.tiles, { borderTopColor: C.borderSubtle }]}>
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
              accessibilityLabel={`${m.label}: ${loading && !failed ? 'loading' : value == null ? 'nothing logged' : `${num(value)} ${m.unit} a day`}${goal > 0 ? `, goal ${num(goal)}` : ''}. Show in the chart`}
            >
              <Text style={[s.tileLabel, { color: on ? C.foreground : C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>{m.label}</Text>
              {loading && !failed ? <View style={s.tileLoading}><Skeleton color={loadingFill(C)} width={44} height={15} radius={4} /></View> : (
              <Text style={[s.tileValue, { color: C.foreground }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {value == null ? '–' : `${num(value)}${m.short}`}
              </Text>
              )}
              <View style={[s.track, { backgroundColor: colorWithAlpha(C.macro[m.key], 0.2) }]}>
                <View style={[s.fill, { backgroundColor: C.macro[m.key], width: `${goal > 0 && value != null ? Math.min(100, (value / goal) * 100) : 0}%` }]} />
              </View>
              <Text style={[s.tileGoal, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {goal > 0 ? `of ${num(goal)}${m.short}` : 'no goal'}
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
  failed: { fontSize: FontSize.sm, marginTop: Spacing.sm },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
  title: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  range: { fontSize: FontSize.sm, fontVariant: ['tabular-nums'] },
  // As tall as the right side's two lines, so the card keeps its height with
  // or without them: while it loads, and when a bar is touched.
  hero: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: Spacing.sm, minHeight: 50 },
  heroLeft: { flexShrink: 1 },
  big: { fontSize: 34, lineHeight: 42, fontWeight: FontWeight.semibold, letterSpacing: -0.8 },
  bigUnit: { fontSize: FontSize.base, fontWeight: FontWeight.medium, letterSpacing: 0 },
  heroRight: { alignItems: 'flex-end', paddingBottom: 5 },
  side: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold },
  sideLabel: { fontSize: 11, marginTop: 1 },
  line: { fontSize: FontSize.sm, lineHeight: 17 },
  heroLoading: { alignItems: 'flex-end', paddingBottom: 7, justifyContent: 'flex-start' },
  lineLoading: { height: 17, justifyContent: 'center' },
  periods: { marginTop: Spacing.lg },
  plot: { marginTop: Spacing.lg },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.lg, rowGap: 4, marginTop: Spacing.md },
  legendRoom: { height: 14, marginTop: Spacing.md },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 8, height: 8, borderRadius: 2 },
  keyText: { fontSize: 11 },
  // The tiles run a little past the card's padding, so the picked one's fill
  // lines its text up with the rest of the card.
  tiles: { flexDirection: 'row', gap: 2, marginTop: Spacing.lg, paddingTop: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth, marginHorizontal: -Spacing.sm, marginBottom: -4 },
  tile: { flex: 1, paddingHorizontal: Spacing.sm, paddingVertical: Spacing.sm, borderRadius: Radius.md },
  tileLabel: { fontSize: 11, fontWeight: FontWeight.medium },
  tileValue: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold, marginTop: 2 },
  // A tile's number is one line of FontSize.lg.
  tileLoading: { height: Math.round(FontSize.lg * 1.21), justifyContent: 'center', marginTop: 2 },
  tilesLoading: { marginTop: Spacing.lg + 28 },
  tileGoal: { fontSize: 11, marginTop: 5 },
  track: { height: 4, borderRadius: 2, marginTop: 6, overflow: 'hidden' },
  fill: { height: 4, borderRadius: 2 },
});
