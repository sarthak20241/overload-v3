/**
 * The program's road: one row per phase (weeks, name, kcal and split), each
 * opening to its kcal and macro chips, the week strip, fuel days, activity
 * goals and the diet / training / recovery directives. Shared by onboarding's
 * plan reveal (app/onboarding.tsx) and the program draft Drona builds from the
 * goal questions (AICoachModal GenerateProgramScreen), so a plan reads the
 * same in both places, and the same as the Goal screen once it is saved.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, Circle, DashPathEffect, Group, LinearGradient as SkiaGradient, Path, Skia, vec } from '@shopify/react-native-skia';
import { Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type TextStyle } from 'react-native';
import Animated, { FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { textInUnits } from '@/lib/unitPrefs';
import { FontSize, FontWeight, LetterSpacing, Radius, Spacing } from '@/constants/theme';
import { REST, shortDayLabel, weekPatternFor } from '@/lib/weekPattern';
import { fuelDaysShown } from '@/lib/fuelDays';
import { activityShown } from '@/lib/activityGoals';
import { haptics } from '@/lib/haptics';
import type { GeneratedProgram } from '@/lib/programData';
import type { PlanChange, PlanPart } from '@/lib/planEdit';
import { lc, locale, tr } from '@/lib/i18n';

// The reveal screen sits on a soft sky: one cool hue at the top that fades
// into a quiet ground, so the lime button is the only warm thing on screen.
// These are the only colours on that screen that are not theme tokens, and
// they live here so the plan, the text box and the screen agree.
export const REVEAL_SKY = {
  // The same colours as the new app theme's full-screen wash (heroWash), so
  // this screen and the app are one sky.
  dark: ['#0c1018', '#161b28', '#3a3b41'],
  light: ['#c9d9f2', '#e8e6f3', '#f6e4d8'],
} as const;
/** A see-through surface over the sky: `card` for cards, `track` for wells. */
export function revealSurface(mode: 'dark' | 'light') {
  return mode === 'dark'
    ? { card: 'rgba(255,255,255,0.07)', track: 'rgba(255,255,255,0.06)', thumb: 'rgba(255,255,255,0.16)', line: 'rgba(255,255,255,0.10)', chip: 'rgba(255,255,255,0.10)' }
    : { card: 'rgba(255,255,255,0.62)', track: 'rgba(255,255,255,0.38)', thumb: '#FFFFFF', line: 'rgba(20,30,60,0.10)', chip: 'rgba(40,60,110,0.08)' };
}

// The reveal look's projection chart, in points.
const CHART_H = 120;
const CHART_TOP = 38;
const STOP_H = 56;
const STOP_GAP = 6;
const STOP_MIN = 72;

// The phone's own serif, for the reveal look's phase name.
const SERIF = Platform.select({ ios: 'ui-serif', android: 'serif', default: undefined });
// Some Android phones measure a short label a hair narrower than they draw it
// and drop its last letter ("Recove", "Protei"). The simple break strategy
// measures the way it draws, and a 2pt right pad absorbs what is left. Both do
// nothing on iPhone. Every short label on this screen takes FIT.
const FIT = { textBreakStrategy: 'simple' as const };
const FIT_PAD = Platform.OS === 'android' ? { paddingRight: 2 } : null;

/**
 * A part of the plan Drona just changed: lit for a moment, then plain again.
 * `at` is the change itself, so the same part lights up again the next time.
 * Opacity only, so it also serves people who asked for less motion.
 */
function Moved({ at, radius, color, outset = 0 }: { at: object | null; radius: number; color: string; outset?: number }) {
  const glow = useSharedValue(0);
  useEffect(() => {
    if (!at) return;
    glow.value = 1;
    glow.value = withDelay(1600, withTiming(0, { duration: 900 }));
  }, [at, glow]);
  const style = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', top: -outset, bottom: -outset, left: -outset, right: -outset, borderRadius: radius, borderWidth: 2, borderColor: color },
        style,
      ]}
    />
  );
}

type Directive = { icon: 'utensils' | 'flame' | 'dumbbell' | 'moon' | 'footprints'; label: string; text: string };

export function ProgramRoad({
  program,
  delay = 90,
  openFirst = false,
  look = 'card',
  trajectory,
  busy = false,
  moved = null,
  onPhaseShown,
  onMovedAt,
}: {
  program: GeneratedProgram;
  /** Start with phase 1 open (the program draft and onboarding). */
  openFirst?: boolean;
  /** Entrance delay, so it can follow other cards in a stagger. */
  delay?: number;
  /**
   * How the road is drawn. 'card' is the flat card (the coach's program
   * draft). 'reveal' is onboarding's plan reveal: a switch picks the phase,
   * then its name in a serif, and one soft card each for eating, training and recovery.
   */
  look?: 'card' | 'reveal';
  /**
   * The reveal look's projection: where the person starts and where the plan
   * lands them. `direction` null is a strength goal (no weight to plot), so
   * the line rises and carries no number.
   */
  trajectory?: { direction: 'loss' | 'gain' | null; startLabel: string; endLabel: string };
  /** Reveal look: Drona is changing the plan, so it steps back a little. */
  busy?: boolean;
  /** Reveal look: what the last change moved (lib/planEdit planChange). */
  moved?: PlanChange | null;
  /** Reveal look: which phase is on screen. */
  onPhaseShown?: (index: number) => void;
  /** Reveal look: how far down the first moved part sits, to scroll to it. */
  onMovedAt?: (y: number) => void;
}) {
  const { C, mode } = useTheme();
  // The plan is written in kg, also inside its sentences.
  const units = useUnits();
  const roadRows = useMemo(() => {
    let offset = 0;
    return program.phases.map((ph, idx) => {
      const start = offset + 1;
      const end = offset + ph.duration_weeks;
      offset = end;
      const weeks = start === end ? tr('Wk {start}', { start }) : tr('Wk {start}-{end}', { start, end });
      const weeksLong = start === end ? tr('WEEK {start}', { start }) : tr('WEEKS {start} TO {end}', { start, end });
      // A closed row says only how you eat and train; the why is inside.
      const meta = [
        ph.diet.calories != null ? `${ph.diet.calories.toLocaleString(locale())} kcal` : null,
        // A phase without a named split still says how often you train.
        ph.training_block?.split_type ??
          (ph.training_block?.days_per_week
            ? `${ph.training_block.days_per_week} ${ph.training_block.days_per_week === 1 ? 'day' : 'days'} a week`
            : null),
      ]
        .filter(Boolean)
        .join(' · ');
      const macros = [
        ph.diet.protein_g != null ? { label: 'PROTEIN', value: `${ph.diet.protein_g}g` } : null,
        ph.diet.carb_g != null ? { label: 'CARBS', value: `${ph.diet.carb_g}g` } : null,
        ph.diet.fat_g != null ? { label: 'FAT', value: `${ph.diet.fat_g}g` } : null,
      ].filter(Boolean) as Array<{ label: string; value: string }>;
      // Same three icons the Goal screen uses, so a phase reads the same here
      // as it will there once it is saved. Fuel days and activity goals ride
      // along when the phase has them.
      const directives = [
        { icon: 'utensils' as const, label: 'DIET', text: ph.diet_directive ?? null },
        { icon: 'flame' as const, label: 'FUEL DAYS', text: ph.fuel_days && ph.fuel_days.length > 0 ? fuelDaysShown(ph.fuel_days) : null },
        { icon: 'dumbbell' as const, label: 'TRAINING', text: ph.training_directive ?? null },
        { icon: 'footprints' as const, label: 'MOVEMENT', text: ph.activity ? activityShown(ph.activity) : null },
        { icon: 'moon' as const, label: 'RECOVERY', text: ph.readiness_directive ?? null },
      ].filter((d) => !!d.text).map((d) => ({ ...d, text: textInUnits(d.text!, units, d.label === 'TRAINING' ? 'lift' : 'body') })) as Directive[];
      return {
        key: `${idx}-${ph.name}`,
        weeks,
        weeksLong,
        num: idx + 1,
        len: ph.duration_weeks,
        name: ph.name,
        meta,
        kcal: ph.diet.calories ?? null,
        grams: { protein: ph.diet.protein_g ?? 0, carbs: ph.diet.carb_g ?? 0, fat: ph.diet.fat_g ?? 0 },
        daysPerWeek: ph.training_block?.days_per_week ?? null,
        macros,
        week: weekPatternFor(ph.training_block),
        split: ph.training_block?.split_type ?? null,
        directives,
      };
    });
  }, [program, units]);

  // Which row is open, if any. One at a time: every open row is a long scroll.
  const [openPhase, setOpenPhase] = useState<string | null>(
    openFirst && program.phases[0] ? `0-${program.phases[0].name}` : null,
  );
  // Onboarding swaps its quick draft for the built plan (new row keys): keep
  // phase 1 open across that swap until the person taps a row themselves.
  const touched = useRef(false);
  useEffect(() => {
    if (!openFirst || touched.current || roadRows.length === 0) return;
    if (!roadRows.some((r) => r.key === openPhase)) setOpenPhase(roadRows[0].key);
  }, [openFirst, roadRows, openPhase]);

  // The reveal look shows one phase at a time; this is which one.
  const [sel, setSel] = useState(0);
  // The projection is drawn to the measured width of the path.
  const [pathW, setPathW] = useState(0);
  const pick = (i: number) => {
    if (i === sel) return;
    haptics.selection();
    setSel(i);
  };
  // A new plan can have fewer phases.
  useEffect(() => {
    if (sel > Math.max(0, roadRows.length - 1)) setSel(0);
  }, [sel, roadRows.length]);

  const onPhaseShownRef = useRef(onPhaseShown);
  onPhaseShownRef.current = onPhaseShown;
  useEffect(() => { onPhaseShownRef.current?.(sel); }, [sel]);

  // A change landed: show its phase, then say where its first part sits. The
  // wait is for the new phase's own layout.
  const tops = useRef<{ wrap: number; block: number } & Partial<Record<PlanPart, number>>>({ wrap: 0, block: 0 });
  const topOf = (part: PlanPart) => (e: LayoutChangeEvent) => { tops.current[part] = e.nativeEvent.layout.y; };
  const onMovedAtRef = useRef(onMovedAt);
  onMovedAtRef.current = onMovedAt;
  useEffect(() => {
    if (!moved) return;
    setSel(moved.phase);
    const t = setTimeout(() => {
      const part = moved.parts[0];
      const { wrap, block } = tops.current;
      const y = part ? tops.current[part] : undefined;
      if (part && y != null) onMovedAtRef.current?.(wrap + (part === 'path' ? 0 : block) + y);
    }, 150);
    return () => clearTimeout(t);
  }, [moved]);
  const lit = (part: PlanPart) => (moved?.parts.includes(part) ? moved : null);
  const dim = useSharedValue(1);
  useEffect(() => { dim.value = withTiming(busy ? 0.45 : 1, { duration: 220 }); }, [busy, dim]);
  const dimStyle = useAnimatedStyle(() => ({ opacity: dim.value }));

  type Row = (typeof roadRows)[number];
  // The training week as seven dots. `on` colours a training day; `ground`
  // is the surface under the strip, so a rest dot hides the rule behind it.
  const weekStrip = (row: Row, on: string, ground: string = C.background) =>
    row.week ? (
      <View style={{ marginTop: Spacing.md }}>
        <Text style={[st.roadDetailLabel, { color: C.textMuted }]}>
          {row.split ? tr('YOUR WEEK · {split}', { split: row.split }) : tr('YOUR WEEK')}
        </Text>
        <View style={st.roadWeekStrip}>
          <View style={[st.roadWeekRule, { backgroundColor: C.borderSubtle }]} />
          {row.week.map((label, i) => {
            const rest = label === REST;
            return (
              <View key={i} style={st.roadWeekCell}>
                <View
                  style={[
                    st.roadWeekDot,
                    rest
                      ? { backgroundColor: ground, borderColor: ground === C.background ? C.borderSubtle : C.textMuted }
                      : { backgroundColor: on, borderColor: on },
                  ]}
                />
                <Text style={[st.roadWeekDay, { color: C.textMuted }]}>D{i + 1}</Text>
                <Text
                  numberOfLines={1}
                  style={[
                    st.roadWeekLabel,
                    {
                      color: rest ? C.textMuted : C.foreground,
                      fontWeight: rest ? FontWeight.medium : FontWeight.semibold,
                    },
                  ]}
                >
                  {shortDayLabel(label)}
                </Text>
              </View>
            );
          })}
        </View>
      </View>
    ) : null;

  // The reveal look (onboarding's plan reveal). Top to bottom: the whole path
  // (every phase, as wide as it is long), then the picked phase: its name,
  // the two numbers that matter side by side, the week, the macros, the rest.
  // One ink, no hues: the lime button is the only colour on the screen.
  if (look === 'reveal') {
    const row = roadRows[Math.min(sel, roadRows.length - 1)];
    const sky = revealSurface(mode);
    const card = { backgroundColor: sky.card };
    const rule = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: sky.line };
    const words = (label: string) => row?.directives.find((d) => d.label === label)?.text ?? null;
    const diet = words('DIET');
    const training = words('TRAINING');
    const extras = row ? row.directives.filter((d) => d.label !== 'DIET' && d.label !== 'TRAINING') : [];
    const days = row ? (row.week ? row.week.filter((d) => d !== REST).length : row.daysPerWeek) : null;
    // One ink for the whole screen. The macros are three strengths of it:
    // their names sit right under the bar, so they need no hue.
    const ink = mode === 'dark' ? '255,255,255' : '24,26,34';
    const macros = row
      ? [
          { label: tr('Protein'), grams: row.grams.protein, kcal: row.grams.protein * 4, color: `rgba(${ink},0.92)` },
          { label: tr('Carbs'), grams: row.grams.carbs, kcal: row.grams.carbs * 4, color: `rgba(${ink},0.5)` },
          { label: tr('Fat'), grams: row.grams.fat, kcal: row.grams.fat * 9, color: `rgba(${ink},0.24)` },
        ].filter((m) => m.grams > 0)
      : [];
    const totalWeeks = roadRows.reduce((n, r) => n + r.len, 0);
    const title = (label: string) => {
      const said = tr(label);
      return label === 'RECOVERY' ? tr('Recover') : said[0] + said.slice(1).toLowerCase();
    };
    // A card's label with a filled icon in a quiet circle, so each card says
    // what it is before it is read. Filled glyphs (Ionicons): Feather has
    // outlines only, and an outline this small does not carry.
    const head = (icon: keyof typeof Ionicons.glyphMap, text: string) => (
      <View style={st.vLabelRow}>
        <View style={[st.vIcon, { backgroundColor: sky.chip }]}>
          <Ionicons name={icon} size={14} color={C.foreground} />
        </View>
        <Text {...FIT} style={[st.vCardLabel, FIT_PAD, { color: C.textSecondary }]}>{text}</Text>
      </View>
    );
    // The whole plan in four icons, before any detail.
    const first = roadRows[0];
    const firstDays = first ? (first.week ? first.week.filter((d) => d !== REST).length : first.daysPerWeek) : null;
    const sameKcal = roadRows.every((r) => r.kcal === first?.kcal);
    const summary = [
      { icon: 'calendar' as const, value: `${totalWeeks}`, label: totalWeeks === 1 ? 'week' : 'weeks' },
      { icon: 'layers' as const, value: `${roadRows.length}`, label: roadRows.length === 1 ? tr('phase') : tr('phases') },
      firstDays != null
        ? { icon: 'barbell' as const, value: `${firstDays}`, label: firstDays === 1 ? tr('day a week') : tr('days a week') }
        : null,
      first?.kcal != null
        ? { icon: 'flame' as const, value: first.kcal.toLocaleString(locale()), label: sameKcal ? tr('kcal a day') : tr('kcal to start') }
        : null,
    ].filter(Boolean) as Array<{ icon: keyof typeof Ionicons.glyphMap; value: string; label: string }>;
    // The projection: one line from today to the goal, cut where the phases
    // change. A stop is as wide as its phase is long (never narrower than a
    // short name), and the cuts sit between the stops, so the line and the
    // names read as one thing.
    const chart = (() => {
      const n = roadRows.length;
      if (pathW <= 0 || n === 0) return null;
      const free = pathW - STOP_GAP * (n - 1) - STOP_MIN * n;
      const widths = roadRows.map((r) =>
        free >= 0 ? STOP_MIN + (free * r.len) / Math.max(1, totalWeeks) : (pathW - STOP_GAP * (n - 1)) / n,
      );
      let x = 0;
      const spans = widths.map((wd, i) => {
        const a = i === 0 ? 0 : x - STOP_GAP / 2;
        x += wd + STOP_GAP;
        return { a, b: i === n - 1 ? pathW : x - STOP_GAP / 2 };
      });
      const sx = 6;
      const ex = pathW - 10;
      const down = trajectory?.direction === 'loss';
      const sy = down ? CHART_TOP : CHART_H - 14;
      const ey = down ? CHART_H - 14 : CHART_TOP;
      const mid = (sx + ex) / 2;
      const curve = Skia.Path.Make();
      curve.moveTo(sx, sy);
      curve.cubicTo(mid, sy, mid, ey, ex, ey);
      const fill = curve.copy();
      fill.lineTo(ex, CHART_H);
      fill.lineTo(sx, CHART_H);
      fill.close();
      const cuts = spans.slice(1).map((sp) => {
        const c = Skia.Path.Make();
        c.moveTo(sp.a, 8);
        c.lineTo(sp.a, CHART_H);
        return c;
      });
      const on = spans[Math.min(sel, n - 1)];
      const band = Skia.Path.Make();
      band.addRRect(Skia.RRectXY(Skia.XYWHRect(on.a + 2, 0, on.b - on.a - 4, CHART_H + STOP_H), 14, 14));
      return { widths, curve, fill, cuts, band, clip: Skia.XYWHRect(on.a, 0, on.b - on.a, CHART_H), sx, sy, ex, ey };
    })();
    const weekLine = [days ? (days === 1 ? tr('1 day') : tr('{days} days', { days })) : null, row?.split].filter(Boolean).join(' · ');
    const extraIcon: Record<string, keyof typeof Ionicons.glyphMap> = {
      'FUEL DAYS': 'flash',
      MOVEMENT: 'walk',
      RECOVERY: 'moon',
    };
    return (
      <Animated.View style={dimStyle} onLayout={(e) => { tops.current.wrap = e.nativeEvent.layout.y + Spacing.lg; }}>
      <Animated.View entering={FadeInDown.delay(delay).duration(400)} style={st.vWrap}>
        <View style={[st.vCard, st.vSum, card]}>
          {summary.map((m) => (
            <View key={m.label} style={st.vSumItem} accessible accessibilityLabel={`${m.value} ${m.label}`}>
              <View style={[st.vSumIcon, { backgroundColor: sky.chip }]}>
                <Ionicons name={m.icon} size={18} color={C.foreground} />
              </View>
              <Text {...FIT} style={[st.vSumValue, FIT_PAD, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit>{m.value}</Text>
              <Text {...FIT} style={[st.vSumLabel, FIT_PAD, { color: C.textMuted }]} numberOfLines={1} adjustsFontSizeToFit>{m.label}</Text>
            </View>
          ))}
        </View>

        <View style={st.vPathWrap} onLayout={topOf('path')}>
          <Moved at={lit('path')} radius={Radius.xl} color={C.foreground} outset={8} />
          <View style={st.vHead}>
            <Text {...FIT} style={[st.vCardLabel, FIT_PAD, { color: C.textSecondary }]}>{tr('Your projection')}</Text>
            {roadRows.length > 1 && (
              <Text {...FIT} style={[st.vCardLabel, FIT_PAD, { color: C.textMuted }]}>{tr('Tap a phase')}</Text>
            )}
          </View>
          <View style={st.vChart} onLayout={(e) => setPathW(e.nativeEvent.layout.width)}>
            {chart && (
              <>
                <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
                  {/* The picked phase: a soft band, and the line at full strength inside it. */}
                  {roadRows.length > 1 && (
                    <Path path={chart.band} color={sky.card} />
                  )}
                  <Path path={chart.fill}>
                    <SkiaGradient start={vec(0, CHART_TOP)} end={vec(0, CHART_H)} colors={[`rgba(${ink},0.16)`, `rgba(${ink},0)`]} />
                  </Path>
                  {chart.cuts.map((c, i) => (
                    <Path key={i} path={c} style="stroke" strokeWidth={1} color={sky.line}>
                      <DashPathEffect intervals={[3, 5]} />
                    </Path>
                  ))}
                  <Path path={chart.curve} style="stroke" strokeWidth={3} strokeCap="round" color={`rgba(${ink},0.28)`} />
                  <Group clip={chart.clip}>
                    <Path path={chart.curve} style="stroke" strokeWidth={3} strokeCap="round" color={C.foreground} />
                  </Group>
                  <Circle cx={chart.sx} cy={chart.sy} r={5} color={`rgba(${ink},0.45)`} />
                  <Circle cx={chart.ex} cy={chart.ey} r={9} color={`rgba(${ink},0.18)`} />
                  <Circle cx={chart.ex} cy={chart.ey} r={5} color={C.foreground} />
                </Canvas>
                {trajectory && (
                  <>
                    <Text {...FIT} style={[st.vChartLabel, FIT_PAD, { color: C.textSecondary, left: 0, top: chart.sy - 30 }]}>
                      {trajectory.startLabel}
                    </Text>
                    <Text {...FIT} style={[st.vChartLabel, st.vChartEnd, FIT_PAD, { color: C.foreground, right: 0, top: chart.ey - 30 }]}>
                      {trajectory.endLabel}
                    </Text>
                  </>
                )}
              </>
            )}
            <View style={st.vPath} accessibilityRole="tablist">
              {roadRows.map((r, i) => {
                const on = r.key === row?.key;
                return (
                  <Pressable
                    key={r.key}
                    onPress={() => pick(i)}
                    style={[st.vStop, chart ? { width: chart.widths[i] } : { flex: 1 }]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={tr('Phase {num}, {name}, {weeksLong}', { num: r.num, name: r.name, weeksLong: lc(r.weeksLong) })}
                  >
                    <Text {...FIT} numberOfLines={1} style={[st.vStopName, FIT_PAD, { color: on ? C.foreground : C.textSecondary }]}>
                      {r.name}
                    </Text>
                    <Text {...FIT} numberOfLines={1} style={[st.vStopWeeks, FIT_PAD, { color: C.textMuted }]}>
                      {r.len} {r.len === 1 ? tr('week') : tr('weeks')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>

        {row && (
          <Animated.View key={row.key} entering={FadeIn.duration(180)} onLayout={(e) => { tops.current.block = e.nativeEvent.layout.y; }}>
            <Text {...FIT} style={[st.vEyebrow, FIT_PAD, { color: C.textMuted }]}>
              {roadRows.length > 1 ? tr('PHASE {num} OF {n} · ', { num: row.num, n: roadRows.length }) : ''}{row.weeksLong}
            </Text>
            <Text style={[st.vName, { color: C.foreground }]} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.75}>
              {row.name}
            </Text>
            {training ? (
              <View onLayout={topOf('training')}>
                <Moved at={lit('training')} radius={Radius.md} color={C.foreground} outset={6} />
                <ClampedText text={training} lines={3} style={[st.vLead, { color: C.textSecondary }]} />
              </View>
            ) : null}

            {row.week && (
              <View style={[st.vCard, card]} onLayout={topOf('week')}>
                <Moved at={lit('week')} radius={Radius.xl} color={C.foreground} />
                <View style={st.vHead}>
                  {head('calendar', tr('Your week'))}
                  {weekLine ? <Text {...FIT} style={[st.vHeadValue, FIT_PAD, { color: C.foreground }]}>{weekLine}</Text> : null}
                </View>
                <View style={st.vWeek}>
                  {row.week.map((label, i) => {
                    const off = label === REST;
                    return (
                      <View key={i} style={st.vDay} accessible accessibilityLabel={tr('Day {i}, {label}', { i: i + 1, label })}>
                        <View style={[st.vDayRing, off ? { backgroundColor: sky.track } : { backgroundColor: C.foreground }]}>
                          <Text {...FIT} style={[st.vDayNum, { color: off ? C.textMuted : C.background }]}>{i + 1}</Text>
                        </View>
                        {/* What the day trains: "more upper body" is a change to these words.
                            Up to two lines at full size ("Full / Body"), never shrunk:
                            Android ignores minimumFontScale, so the words shrank
                            until they could not be read. */}
                        <Text
                          {...FIT}
                          numberOfLines={2}
                          maxFontSizeMultiplier={1.1}
                          style={[st.vDayLabel, { color: off ? C.textMuted : C.textSecondary }]}
                        >
                          {shortDayLabel(label)}
                        </Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            {(macros.length > 0 || row.kcal != null) && (
              <View style={[st.vCard, card]} onLayout={topOf('eat')}>
                <Moved at={lit('eat')} radius={Radius.xl} color={C.foreground} />
                <View style={st.vHead}>
                  {head('flame', tr('Eat'))}
                  {row.kcal != null && (
                    <Text {...FIT} style={[st.vHeadValue, FIT_PAD, { color: C.foreground }]}>
                      {row.kcal.toLocaleString(locale())}<Text style={{ color: C.textMuted, fontWeight: FontWeight.regular }}>{tr(' kcal a day')}</Text>
                    </Text>
                  )}
                </View>
                <View style={st.vStack}>
                  {macros.map((m) => (
                    <View key={m.label} style={[st.vStackPart, { flexGrow: m.kcal, backgroundColor: m.color }]} />
                  ))}
                </View>
                <View style={st.vMacros}>
                  {macros.map((m) => (
                    <View key={m.label} style={st.vMacro} accessible accessibilityLabel={tr('{label} {grams} grams', { label: m.label, grams: m.grams })}>
                      <View style={st.vMacroTop}>
                        <View style={[st.vDot, { backgroundColor: m.color }]} />
                        <Text {...FIT} style={[st.vMacroLabel, FIT_PAD, { color: C.textSecondary }]}>{m.label}</Text>
                      </View>
                      <Text {...FIT} style={[st.vMacroValue, FIT_PAD, { color: C.foreground }]}>
                        {m.grams}<Text style={[st.vMacroUnit, { color: C.textMuted }]}> g</Text>
                      </Text>
                    </View>
                  ))}
                </View>
                {diet ? <ClampedText text={diet} lines={2} style={[st.vNote, rule, { color: C.textSecondary }]} /> : null}
              </View>
            )}

            {extras.length > 0 && (
              <View style={[st.vCard, st.vList, card]} onLayout={topOf('more')}>
                <Moved at={lit('more')} radius={Radius.xl} color={C.foreground} />
                {extras.map((d, i) => (
                  <View key={d.label} style={[st.vListRow, i > 0 && rule]}>
                    {head(extraIcon[d.label] ?? 'ellipse', title(d.label))}
                    <ClampedText text={d.text} lines={3} style={[st.vCardText, { color: C.foreground }]} />
                  </View>
                ))}
              </View>
            )}
          </Animated.View>
        )}
      </Animated.View>
      </Animated.View>
    );
  }

  // The whole route to the goal, not just week one.
  const body = (
    <>
      <Text style={[st.eyebrow, { color: C.textMuted }]}>{tr('YOUR PLAN')}</Text>
      <Text style={[st.roadTitle, { color: C.foreground }]}>{textInUnits(program.title, units, 'body')}</Text>
      {program.objective ? (
        <ClampedText
          text={textInUnits(program.objective, units, 'body')}
          lines={2}
          style={[st.roadObjective, { color: C.textSecondary }]}
        />
      ) : null}
      <View style={st.roadList}>
        {roadRows.map((row) => {
          const open = openPhase === row.key;
          return (
            <View key={row.key}>
              <Pressable
                onPress={() => { touched.current = true; setOpenPhase(open ? null : row.key); }}
                style={st.roadRow}
                hitSlop={6}
              >
                <Text style={[st.roadWeeks, { color: C.accentText }]}>{row.weeks}</Text>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[st.roadName, { color: C.foreground }]} numberOfLines={open ? undefined : 1}>
                    {row.name}
                  </Text>
                  {row.meta && !open ? (
                    <Text style={[st.roadMeta, { color: C.textMuted }]} numberOfLines={1}>{row.meta}</Text>
                  ) : null}
                </View>
                <Icon
                  name={open ? 'chevron-up' : 'chevron-down'}
                  size={14}
                  color={C.textMuted}
                  style={{ marginTop: 2 }}
                />
              </Pressable>

              {open && (
                <Animated.View entering={FadeIn.duration(180)} style={st.roadDetail}>
                  {(row.kcal != null || row.macros.length > 0) && (
                    <View style={st.roadChipRow}>
                      {row.kcal != null && (
                        <View
                          style={[
                            st.roadChip,
                            { backgroundColor: C.primaryMuted, borderColor: C.primaryBorder },
                          ]}
                        >
                          <Text style={[st.roadChipValue, { color: C.accentText }]}>
                            {row.kcal.toLocaleString(locale())}
                          </Text>
                          <Text style={[st.roadChipLabel, { color: C.accentText }]}>{tr('KCAL / DAY')}</Text>
                        </View>
                      )}
                      {row.macros.map((m) => (
                        <View
                          key={m.label}
                          style={[st.roadChip, { backgroundColor: C.muted, borderColor: 'transparent' }]}
                        >
                          <Text style={[st.roadChipValue, { color: C.foreground }]}>{m.value}</Text>
                          <Text style={[st.roadChipLabel, { color: C.textMuted }]}>{tr(m.label)}</Text>
                        </View>
                      ))}
                    </View>
                  )}

                  {weekStrip(row, C.accentText)}

                  {row.directives.map((d) => (
                    <View key={d.label} style={st.roadDirectiveRow}>
                      <View style={[st.roadDirectiveIcon, { backgroundColor: C.primaryMuted }]}>
                        <Icon name={d.icon} size={12} color={C.accentText} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[st.roadDetailLabel, { color: C.textMuted }]}>{tr(d.label)}</Text>
                        <Text style={[st.roadDetailText, { color: C.textSecondary }]}>{d.text}</Text>
                      </View>
                    </View>
                  ))}
                </Animated.View>
              )}
            </View>
          );
        })}
      </View>
    </>
  );
  return (
    <Animated.View
      entering={FadeInDown.delay(delay).duration(400)}
      style={[st.roadCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
    >
      {body}
    </Animated.View>
  );
}

/** Two lines of text that open in full on a tap. */
export function ClampedText({ text, lines, style }: { text: string; lines: number; style: StyleProp<TextStyle> }) {
  const [open, setOpen] = useState(false);
  // New text starts closed again.
  useEffect(() => setOpen(false), [text]);
  return (
    <Text
      style={style}
      numberOfLines={open ? undefined : lines}
      onPress={() => setOpen((o) => !o)}
      suppressHighlighting
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityHint={open ? undefined : tr('Shows the rest')}
    >
      {text}
    </Text>
  );
}

const st = StyleSheet.create({
  // The reveal look.
  vWrap: { marginTop: Spacing.lg },
  // The projection: the line on top, the phase stops under it.
  vChart: { height: CHART_H + STOP_H, marginTop: 10 },
  vChartLabel: { position: 'absolute', fontSize: 12, lineHeight: 16 },
  vChartEnd: { fontWeight: FontWeight.medium },
  vPath: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, flexDirection: 'row', gap: STOP_GAP },
  // A stop is the whole column, chart included, so the line is tappable too.
  vStop: { minWidth: 0, justifyContent: 'flex-end', paddingHorizontal: 8, paddingBottom: 10 },
  vStopName: { fontSize: 15, lineHeight: 20, fontWeight: FontWeight.medium },
  vStopWeeks: { fontSize: 12, lineHeight: 16, marginTop: 1 },
  vEyebrow: { fontSize: 11, lineHeight: 14, fontWeight: FontWeight.medium, letterSpacing: 0.8, marginTop: Spacing.xxl },
  // The system serif (New York on iPhone). No fontWeight: Android reads the
  // weight from the family.
  vName: { fontFamily: SERIF, fontSize: 34, lineHeight: 40, marginTop: 6 },
  vLead: { fontSize: 15, lineHeight: 22, marginTop: 8 },
  vCard: { borderRadius: Radius.xl, borderCurve: 'continuous', padding: 18, marginTop: 12 },
  vCardLabel: { fontSize: 13, lineHeight: 18 },
  vLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  vIcon: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  vCardText: { fontSize: 15, lineHeight: 22, marginTop: 8 },
  // The summary: one column per fact, icon over number over word.
  vSum: { flexDirection: 'row', marginTop: 0, paddingHorizontal: 8, paddingVertical: 18 },
  vSumItem: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  vSumIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  vSumValue: { fontSize: 20, lineHeight: 26, fontWeight: FontWeight.medium, fontVariant: ['tabular-nums'], marginTop: 10 },
  vSumLabel: { fontSize: 12, lineHeight: 16, marginTop: 1 },
  vPathWrap: { marginTop: Spacing.xl },
  vHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  vHeadValue: { fontSize: 14, lineHeight: 18, fontWeight: FontWeight.medium, flexShrink: 1 },
  vWeek: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 },
  vDay: { flex: 1, alignItems: 'center' },
  // Wider than its column (about 40pt on a small phone), so a word like
  // "Intervals" fits whole. The text is centred, so only a long word reaches
  // past its column, and the days beside it are mostly short or Rest.
  vDayLabel: { width: 52, fontSize: 11, lineHeight: 14, marginTop: 5, textAlign: 'center' },
  vDayRing: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  vDayNum: { fontSize: 14, fontWeight: FontWeight.medium, fontVariant: ['tabular-nums'] },
  vStack: { flexDirection: 'row', gap: 3, height: 6, marginTop: 12 },
  vStackPart: { flexBasis: 0, borderRadius: 3 },
  vMacros: { flexDirection: 'row', marginTop: 14 },
  vMacro: { flex: 1, gap: 2 },
  vMacroTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  vDot: { width: 6, height: 6, borderRadius: 3 },
  vMacroLabel: { fontSize: 13, lineHeight: 18 },
  vMacroValue: { fontSize: 20, lineHeight: 26, fontWeight: FontWeight.regular, fontVariant: ['tabular-nums'] },
  vMacroUnit: { fontSize: 13 },
  vNote: { fontSize: 14, lineHeight: 20, marginTop: 16, paddingTop: 14 },
  vList: { paddingVertical: 4 },
  vListRow: { paddingVertical: 14 },
  roadCard: {
    borderRadius: Radius.xl,
    borderWidth: 1,
    padding: Spacing.lg,
    marginTop: Spacing.md,
  },
  roadTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.semibold, marginTop: Spacing.xs },
  roadObjective: { fontSize: FontSize.sm, lineHeight: 19, marginTop: 4 },
  roadList: { marginTop: Spacing.md, gap: Spacing.sm },
  roadRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  roadWeeks: {
    width: 64,
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    // Mixed case ("Wk 1-4"), so only a little tracking: the wide all-caps value split it into loose letters.
    letterSpacing: LetterSpacing.label,
    paddingTop: 2,
  },
  roadName: { fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  roadMeta: { fontSize: FontSize.xs, lineHeight: 16, marginTop: 1 },
  roadDetail: { marginTop: Spacing.sm },
  roadDirectiveRow: { flexDirection: 'row', gap: 10, marginTop: Spacing.md, alignItems: 'flex-start' },
  roadDirectiveIcon: { width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  roadChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  roadChip: {
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 6,
    alignItems: 'flex-start',
    gap: 1,
  },
  roadChipValue: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  roadChipLabel: { fontSize: 8, fontWeight: FontWeight.semibold, letterSpacing: 0.6 },
  roadDetailLabel: { fontSize: 9, fontWeight: FontWeight.semibold, letterSpacing: 0.6, marginBottom: 3 },
  roadDetailText: { fontSize: FontSize.sm, lineHeight: 19 },
  roadWeekStrip: { flexDirection: 'row', marginTop: 4 },
  roadWeekRule: { position: 'absolute', left: 12, right: 12, top: 4, height: StyleSheet.hairlineWidth },
  roadWeekCell: { flex: 1, alignItems: 'center', gap: 3 },
  roadWeekDot: { width: 9, height: 9, borderRadius: 5, borderWidth: 1 },
  roadWeekDay: { fontSize: 8, fontWeight: FontWeight.semibold, letterSpacing: 0.4 },
  roadWeekLabel: { fontSize: 9, textAlign: 'center' },
  eyebrow: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    letterSpacing: LetterSpacing.eyebrow,
  },
});
