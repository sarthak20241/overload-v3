/**
 * One bar a day (or a week) against its own goal (lib/calorieBars.ts), for
 * calories or one macro.
 *
 *   - the goal is one dashed line with its number at the right end; it steps
 *     where the goal changed (a fuel day, a new phase);
 *   - the metric's colour, full, only on a day that landed; faded on a day
 *     under. A day over is in the text colour: faded up to the goal line, full
 *     above it, so the size of the miss still reads;
 *   - today, or this week, is an open bar: it is still going;
 *   - the y axis starts at zero, so a bar's height is the real amount.
 * The picked day is shown by the card, in its big number, not in a tooltip here.
 */
import { View, Text, StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { G, Rect, Path } from 'react-native-svg';
import { FontWeight, colorWithAlpha } from '@/constants/theme';
import { ChartTouch } from '@/components/ui/ChartParts';
import { usePulse } from '@/components/diet/DayLoading';
import { useTheme } from '@/hooks/useTheme';
import { labelEvery, type CalorieBar } from '@/lib/calorieBars';

const LABEL_H = 20;
const LABEL_W = 28;
/** A week's label is a date with its month ("Sep 28"). */
const WEEK_LABEL_W = 48;
/** Fixed rows, so big system text may grow only this far before it would clip. */
const MAX_FONT_SCALE = 1.3;
const TOP_PAD = 10;
/** Room on the right for the goal's number. */
const GUTTER = 40;
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface CalorieBarColors {
  /** The metric's own colour. */
  bar: string;
  /** The same colour, faded: a day under its goal. */
  under: string;
  over: string;
  /** The over colour, faded: the part of a day over that is up to its goal. */
  overBase: string;
  line: string;
  base: string;
  label: string;
  labelStrong: string;
}

const dateOf = (iso: string) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };

const barWidth = (colW: number) => Math.max(4, Math.min(22, colW * 0.62));

/** A bar with round top corners and a flat foot. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

export function CalorieBarChart({ bars, weekly, width, height, colors, label, active, onActive, valueText }: {
  bars: CalorieBar[];
  /** Each bar is a week: the labels are months, at the first week that starts in one. */
  weekly?: boolean;
  width: number;
  height: number;
  colors: CalorieBarColors;
  /** What the chart is, for screen readers. */
  label: string;
  active?: number | null;
  /** Leave out for a drawing that takes no touch (the example). */
  onActive?: (index: number | null) => void;
  valueText?: string;
}) {
  if (bars.length === 0) return null;
  const plotW = width - GUTTER;
  const plotH = height - LABEL_H - TOP_PAD;
  const foot = TOP_PAD + plotH;
  const top = Math.max(...bars.map((b) => Math.max(b.kcal, b.goal)), 1) * 1.05;
  const yFor = (v: number) => foot - (v / top) * plotH;
  const colW = plotW / bars.length;
  const barW = barWidth(colW);

  // The goal as one stepped line. Days with nothing logged keep it whole.
  let goalPath = '';
  let prev: number | null = null;
  bars.forEach((b, i) => {
    if (b.goal <= 0) { prev = null; return; }
    const y = yFor(b.goal);
    goalPath += prev == null ? `M${colW * i},${y}` : prev !== y ? ` V${y}` : '';
    goalPath += ` H${colW * (i + 1)}`;
    prev = y;
  });
  const goalNow = [...bars].reverse().find((b) => b.goal > 0)?.goal ?? 0;
  const every = labelEvery(bars.length);
  const picked = active != null ? active : null;
  const labelW = weekly ? WEEK_LABEL_W : LABEL_W;
  const isLabelled = (i: number) => {
    if (picked != null) return i === picked;
    // The month's first Monday is always one of its first seven days.
    return weekly ? dateOf(bars[i].dayIso).getDate() <= 7 : (bars.length - 1 - i) % every === 0;
  };
  const labelOf = (b: CalorieBar, i: number) => {
    const d = dateOf(b.dayIso);
    if (weekly) return i === picked ? `${MONTH[d.getMonth()]} ${d.getDate()}` : MONTH[d.getMonth()];
    return bars.length <= 7 ? WEEKDAY[d.getDay()] : String(d.getDate());
  };

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} pointerEvents="none">
        <Rect x={0} y={foot} width={plotW} height={1} fill={colors.base} />
        {bars.map((b, i) => {
          if (b.status === 'none') return null;
          const x = colW * i + (colW - barW) / 2;
          const y = yFor(b.kcal);
          const h = Math.max(3, foot - y);
          const over = b.status === 'over' && b.goal > 0;
          const goalY = yFor(b.goal);
          return (
            <G key={b.dayIso} opacity={picked == null || picked === i ? 1 : 0.35}>
              {b.today && !over ? (
                <Path
                  d={barPath(x + 0.75, foot - h + 0.75, barW - 1.5, h - 0.75)}
                  fill={colors.under}
                  fillOpacity={0.5}
                  stroke={colors.bar}
                  strokeWidth={1.5}
                />
              ) : over ? (
                <>
                  <Rect x={x} y={goalY + 1} width={barW} height={foot - goalY - 1} fill={colors.overBase} />
                  <Path d={barPath(x, y, barW, Math.max(2, goalY - 1 - y))} fill={colors.over} />
                </>
              ) : (
                <Path d={barPath(x, foot - h, barW, h)} fill={b.status === 'under' ? colors.under : colors.bar} />
              )}
            </G>
          );
        })}
        {!!goalPath && <Path d={goalPath} fill="none" stroke={colors.line} strokeWidth={1.5} strokeDasharray="5,4" />}
      </Svg>

      {goalNow > 0 && (
        <View pointerEvents="none" style={[s.goal, { left: plotW + 6, top: yFor(goalNow) - 14 }]}>
          <Text style={[s.goalText, { color: colors.label }]} numberOfLines={1} maxFontSizeMultiplier={1.1}>Goal</Text>
          <Text style={[s.goalText, { color: colors.labelStrong }]} numberOfLines={1} maxFontSizeMultiplier={1.1}>{goalNow.toLocaleString('en-US')}</Text>
        </View>
      )}

      <View style={[s.labels, { top: foot + 5 }]} pointerEvents="none">
        {/* Seven days read by weekday, 14 or 30 by date, weeks by month. About
            seven labels at most, the newest day always labelled, each centred
            on its bar in a box wider than its column. */}
        {bars.map((b, i) => isLabelled(i) && (
          <Text
            key={b.dayIso}
            numberOfLines={1}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[
              s.label,
              { width: labelW, left: Math.max(weekly ? -12 : -4, colW * i + colW / 2 - labelW / 2), color: (b.today && !weekly) || i === picked ? colors.labelStrong : colors.label },
              ((b.today && !weekly) || i === picked) && { fontWeight: FontWeight.semibold },
            ]}
          >
            {labelOf(b, i)}
          </Text>
        ))}
      </View>

      {onActive && (
        <ChartTouch
          indexAt={(x) => Math.min(bars.length - 1, Math.max(0, Math.floor(x / colW)))}
          active={picked}
          onChange={onActive}
          count={bars.length}
          label={label}
          valueText={valueText}
        />
      )}
    </View>
  );
}

/** The one grey of everything that is still loading on the card. */
export const loadingFill = (C: { foreground: string }) => colorWithAlpha(C.foreground, 0.16);

/** Rises and dips a little, like days do, and is plainly not a reading: no goal, no labels, one grey. */
const LOADING_SHAPE = [0.58, 0.72, 0.64, 0.8, 0.68, 0.52, 0.74];

/**
 * The chart before its days are read: as many bars as are coming, in the same
 * places, on the same baseline, so the real ones land where these stood.
 */
export function CalorieBarsLoading({ count, width, height }: { count: number; width: number; height: number }) {
  const { C } = useTheme();
  const pulse = usePulse();
  const fill = loadingFill(C);
  const plotW = width - GUTTER;
  const plotH = height - LABEL_H - TOP_PAD;
  const foot = TOP_PAD + plotH;
  const colW = plotW / count;
  const barW = barWidth(colW);
  return (
    <View style={{ width, height }} accessible accessibilityLabel="Loading the chart">
      <Animated.View style={[StyleSheet.absoluteFill, pulse]}>
        <Svg width={width} height={height} pointerEvents="none">
          {Array.from({ length: count }, (_, i) => {
            const h = plotH * LOADING_SHAPE[i % LOADING_SHAPE.length];
            return <Path key={i} d={barPath(colW * i + (colW - barW) / 2, foot - h, barW, h)} fill={fill} />;
          })}
        </Svg>
      </Animated.View>
      <View style={{ position: 'absolute', left: 0, top: foot, width: plotW, height: 1, backgroundColor: C.borderLight }} />
    </View>
  );
}

const s = StyleSheet.create({
  labels: { position: 'absolute', left: 0, right: 0, height: LABEL_H },
  label: { position: 'absolute', top: 0, fontSize: 10, textAlign: 'center', fontVariant: ['tabular-nums'] },
  goal: { position: 'absolute' },
  goalText: { fontSize: 10, lineHeight: 14, fontWeight: FontWeight.medium, fontVariant: ['tabular-nums'] },
});
