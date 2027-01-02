/**
 * The Analytics weight chart (numbers from lib/weightTrend.ts).
 *
 *   - x is the calendar: each weigh-in sits on its own day, so gaps show.
 *   - the 7-day average is the line; the weigh-ins are small dots around it, so
 *     a salty day reads as a dot, not a spike.
 *   - the goal is a dashed line with its number at the right end, when it is
 *     near the readings. When it is far, the card's own "to goal" number says
 *     it, and the readings are not squashed into a flat line.
 *   - the y range is at least MIN_SPAN_KG tall, so 0.3 kg does not fill the
 *     chart; round values on the right and dates below give the scale.
 * The touched day is shown by the card, in its big number.
 */
import { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { FontWeight } from '@/constants/theme';
import { monotonePath } from '@/components/ui/MiniAreaChart';
import { ChartTouch } from '@/components/ui/ChartParts';
import { dateTicks, valueTicks, type TrendPoint, type WeightUnit } from '@/lib/weightTrend';
import { KG_PER_LB } from '@/lib/bodyLog';
import { tr } from '@/lib/i18n';

const MIN_SPAN_KG = 2;
const PAD_TOP = 10;
const LABEL_H = 20;
const GUTTER = 40; // the scale's numbers
const DATE_W = 48;
/** Over this many weigh-ins the dots touch and hide the line. */
const MAX_DOTS = 100;

interface Props {
  points: TrendPoint[];
  width: number;
  height?: number;
  unit: WeightUnit;
  goal?: number | null;
  color: string;
  /** The card behind the chart: the ring around a dot that sits on the line. */
  surface: string;
  gridColor: string;
  goalColor: string;
  labelColor: string;
  labelStrong: string;
  /** Run the x axis on to this day (today), so a stretch with no weigh-ins shows as empty space. */
  endDay?: number;
  /** The touched point, by its place in `points`. */
  active: number | null;
  onActive: (index: number | null) => void;
  valueText?: string;
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toString();

export function WeightTrendChart({
  points, width, height = 190, unit, goal, color, surface, gridColor, goalColor, labelColor, labelStrong,
  endDay, active, onActive, valueText,
}: Props) {
  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const x0 = 5; // half a dot, so the first one is whole
    const x1 = width - GUTTER - 6;
    const dFirst = points[0].day;
    const dLast = Math.max(points[points.length - 1].day, endDay ?? -Infinity);
    const X = (day: number) => x0 + ((day - dFirst) / Math.max(1, dLast - dFirst)) * (x1 - x0);

    const vals = points.flatMap((p) => [p.value, p.avg]);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const minSpan = MIN_SPAN_KG * (unit === 'lbs' ? 1 / KG_PER_LB : 1);
    // Bring the goal in only when it is near: within one more span of the readings.
    const span0 = Math.max(hi - lo, minSpan);
    const goalOn = goal != null && goal > 0 && goal >= lo - span0 && goal <= hi + span0;
    if (goalOn) { lo = Math.min(lo, goal!); hi = Math.max(hi, goal!); }
    if (hi - lo < minSpan) { const mid = (hi + lo) / 2; lo = mid - minSpan / 2; hi = mid + minSpan / 2; }
    const pad = (hi - lo) * 0.1;
    lo -= pad; hi += pad;
    const plotH = height - PAD_TOP - LABEL_H;
    const bottom = PAD_TOP + plotH;
    const Y = (v: number) => PAD_TOP + ((hi - v) / (hi - lo)) * plotH;

    const avgPts = points.map((p) => ({ x: X(p.day), y: Y(p.avg) }));
    const line = monotonePath(avgPts);
    const area = `${line} L ${avgPts[avgPts.length - 1].x},${bottom} L ${avgPts[0].x},${bottom} Z`;
    // A scale value that would sit under the goal's own label steps aside.
    const ticks = valueTicks(lo, hi).filter((v) => !goalOn || Math.abs(Y(v) - Y(goal!)) > 16);
    // Dates keep clear of each other whatever the period.
    let lastRight = -Infinity;
    const dates = dateTicks(dFirst, dLast)
      .map((t) => ({ ...t, left: Math.max(0, Math.min(X(t.day) - DATE_W / 2, width - GUTTER - DATE_W + 6)) }))
      .filter((t) => { if (t.left < lastRight) return false; lastRight = t.left + DATE_W - 8; return true; });
    return { X, Y, avgPts, line, area, ticks, dates, goalOn, bottom, x1 };
  }, [points, width, height, unit, goal, endDay]);

  if (!geo) return null;
  const { X, Y, avgPts, line, area, ticks, dates, goalOn, bottom, x1 } = geo;
  const a = active != null ? points[active] ?? null : null;
  const lastIndex = points.length - 1;
  const mark = a ? { x: X(a.day), y: Y(a.avg) } : avgPts[lastIndex];

  return (
    <View style={{ width, height }}>
      <Svg width={width} height={height} pointerEvents="none">
        <Defs>
          <LinearGradient id="weightTrendFill" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={color} stopOpacity={0.14} />
            <Stop offset="100%" stopColor={color} stopOpacity={0} />
          </LinearGradient>
        </Defs>

        {ticks.map((v) => <Line key={v} x1={0} y1={Y(v)} x2={x1} y2={Y(v)} stroke={gridColor} strokeWidth={1} />)}
        <Path d={area} fill="url(#weightTrendFill)" />
        {goalOn && (
          <Line x1={0} y1={Y(goal!)} x2={x1} y2={Y(goal!)} stroke={goalColor} strokeWidth={1.5} strokeDasharray="5,4" />
        )}

        {points.length <= MAX_DOTS && points.map((p) => (
          <Circle key={p.day} cx={X(p.day)} cy={Y(p.value)} r={2} fill={color} opacity={0.35} />
        ))}
        <Path d={line} fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />

        {a && (
          <>
            <Line x1={mark.x} y1={PAD_TOP} x2={mark.x} y2={bottom} stroke={labelColor} strokeWidth={1} />
            <Circle cx={mark.x} cy={Y(a.value)} r={3} fill={color} opacity={0.7} />
          </>
        )}
        <Circle cx={mark.x} cy={mark.y} r={5} fill={color} stroke={surface} strokeWidth={2} />
      </Svg>

      {ticks.map((v) => (
        <Text key={v} pointerEvents="none" numberOfLines={1} maxFontSizeMultiplier={1.1} style={[s.label, s.value, { top: Y(v) - 7, color: labelColor }]}>{fmt(v)}</Text>
      ))}
      {goalOn && (
        <View pointerEvents="none" style={[s.value, { top: Y(goal!) - 14 }]}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[s.label, { color: labelColor }]}>{tr('Goal')}</Text>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[s.label, { color: labelStrong }]}>{fmt(goal!)}</Text>
        </View>
      )}
      {dates.map((t) => (
        <Text key={t.day} pointerEvents="none" numberOfLines={1} maxFontSizeMultiplier={1.2} style={[s.label, s.date, { top: bottom + 6, left: t.left, color: labelColor }]}>{t.label}</Text>
      ))}

      <ChartTouch
        indexAt={(x) => {
          let best = 0;
          avgPts.forEach((p, i) => { if (Math.abs(p.x - x) < Math.abs(avgPts[best].x - x)) best = i; });
          return best;
        }}
        active={active}
        onChange={onActive}
        count={points.length}
        label={tr('Weight chart, {n} days with a weigh-in. 7-day average now {avg} {unit}.', { n: points.length, avg: fmt(points[lastIndex].avg), unit })}
        valueText={valueText}
      />
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 10, lineHeight: 14, fontWeight: FontWeight.medium, fontVariant: ['tabular-nums'] },
  value: { position: 'absolute', right: 0, width: GUTTER - 6 },
  date: { position: 'absolute', width: DATE_W, textAlign: 'center' },
});
