/**
 * The Analytics Weight Trend chart (numbers from lib/weightTrend.ts).
 *
 *   - x is the calendar: each weigh-in sits on its own day, so gaps show.
 *   - the 7-day average is the line (with a soft fill); the day's weigh-ins
 *     are faint dots around it, so a salty day reads as a dot, not a spike.
 *   - the goal is a dashed line when it is near the readings; when it is far,
 *     a small "Goal 75 kg ↓" note sits at that edge instead, so the readings
 *     are not squashed into a flat line.
 *   - the y range is at least MIN_SPAN_KG tall, so 0.3 kg does not fill the
 *     chart, and three small value labels on the right give the scale.
 * Tap anywhere: the nearest day shows its date, weigh-in and average.
 */
import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Pressable, type GestureResponderEvent } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop, Text as SvgText } from 'react-native-svg';
import { FontWeight } from '@/constants/theme';
import { monotonePath } from '@/components/ui/MiniAreaChart';
import { dayLabel, type TrendPoint, type WeightUnit } from '@/lib/weightTrend';
import { KG_PER_LB } from '@/lib/bodyLog';

const MIN_SPAN_KG = 2;
const PAD_TOP = 14;
const PAD_BOTTOM = 18; // room for the two date labels
const Y_LABEL_W = 30;
const PAD_LEFT = 4;

interface Props {
  points: TrendPoint[];
  width: number;
  height?: number;
  unit: WeightUnit;
  goal?: number | null;
  color: string;
  goalColor: string;
  gridColor: string;
  labelColor: string;
  tooltipBg: string;
  tooltipText: string;
  /** Run the x axis on to this day (today), so a stretch with no weigh-ins shows as empty space. */
  endDay?: number;
}

const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
const shortDate = dayLabel;

export function WeightTrendChart({
  points, width, height = 150, unit, goal, color, goalColor, gridColor, labelColor, tooltipBg, tooltipText, endDay,
}: Props) {
  // The picked calendar day, not a list index: a new period keeps the same reading or none.
  const [activeDay, setActiveDay] = useState<number | null>(null);

  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const x0 = PAD_LEFT;
    const x1 = width - Y_LABEL_W;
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
    const pad = (hi - lo) * 0.12;
    lo -= pad; hi += pad;
    const plotH = height - PAD_TOP - PAD_BOTTOM;
    const Y = (v: number) => PAD_TOP + ((hi - v) / (hi - lo)) * plotH;

    const avgPts = points.map((p) => ({ x: X(p.day), y: Y(p.avg) }));
    const line = monotonePath(avgPts);
    const bottom = PAD_TOP + plotH;
    const area = `${line} L ${avgPts[avgPts.length - 1].x},${bottom} L ${avgPts[0].x},${bottom} Z`;
    const ticks = [hi - pad, (hi + lo) / 2, lo + pad];
    const goalOff: 'above' | 'below' | null = goal != null && goal > 0 && !goalOn ? (goal > hi ? 'above' : 'below') : null;
    return { X, Y, avgPts, line, area, ticks, goalOn, goalOff, bottom, x1 };
  }, [points, width, height, unit, goal, endDay]);

  if (!geo) return null;
  const { X, Y, avgPts, line, area, ticks, goalOn, goalOff, bottom, x1 } = geo;

  // The Svg and the tip take no touches (pointerEvents none), so locationX is
  // always measured from the Pressable's own left edge.
  const onPress = (e: GestureResponderEvent) => {
    const tx = e.nativeEvent.locationX;
    let best = 0;
    let dist = Infinity;
    avgPts.forEach((p, i) => { const dd = Math.abs(p.x - tx); if (dd < dist) { dist = dd; best = i; } });
    const day = points[best].day;
    setActiveDay(activeDay === day ? null : day);
  };

  const a = activeDay != null ? points.find((p) => p.day === activeDay) ?? null : null;
  const ax = a ? X(a.day) : 0;
  const last = avgPts[avgPts.length - 1];

  return (
    <Pressable
      onPress={onPress}
      style={{ width, height }}
      accessibilityLabel={`Weight chart, ${points.length} days. 7-day average now ${fmt(points[points.length - 1].avg)} ${unit}.`}
    >
      <Svg width={width} height={height} pointerEvents="none">
        <Defs>
          <LinearGradient id="weightTrendFill" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={color} stopOpacity={0.28} />
            <Stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </LinearGradient>
        </Defs>

        {/* Scale: three faint lines with their values on the right. */}
        {ticks.map((v, i) => (
          <React.Fragment key={`t${i}`}>
            <Line x1={PAD_LEFT} y1={Y(v)} x2={x1} y2={Y(v)} stroke={gridColor} strokeWidth={1} opacity={0.6} />
            <SvgText x={width - 2} y={Y(v) + 3} fontSize={9} fill={labelColor} textAnchor="end">{fmt(v)}</SvgText>
          </React.Fragment>
        ))}

        <Path d={area} fill="url(#weightTrendFill)" />

        {/* The day's weigh-ins, faint. */}
        {points.map((p, i) => (
          <Circle key={`d${i}`} cx={X(p.day)} cy={Y(p.value)} r={2.2} fill={color} opacity={0.35} />
        ))}

        {/* The 7-day average. */}
        <Path d={line} fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
        <Circle cx={last.x} cy={last.y} r={3.5} fill={color} />

        {goalOn && goal != null && (
          <>
            <Line x1={PAD_LEFT} y1={Y(goal)} x2={x1} y2={Y(goal)} stroke={goalColor} strokeWidth={1.2} strokeDasharray="4,4" />
            <SvgText x={PAD_LEFT + 2} y={Y(goal) - 4} fontSize={9} fontWeight="700" fill={goalColor}>
              {`Goal ${fmt(goal)}`}
            </SvgText>
          </>
        )}
        {goalOff && goal != null && (
          <SvgText x={PAD_LEFT + 2} y={goalOff === 'above' ? PAD_TOP - 4 : bottom - 4} fontSize={9} fontWeight="700" fill={goalColor}>
            {`Goal ${fmt(goal)} ${unit} ${goalOff === 'above' ? '↑' : '↓'}`}
          </SvgText>
        )}

        {/* Dates under the first and last day. */}
        <SvgText x={PAD_LEFT} y={height - 4} fontSize={9} fill={labelColor}>{shortDate(points[0].date)}</SvgText>
        <SvgText x={x1} y={height - 4} fontSize={9} fill={labelColor} textAnchor="end">{endDay != null && endDay > points[points.length - 1].day ? 'Today' : shortDate(points[points.length - 1].date)}</SvgText>

        {a && (
          <>
            <Line x1={ax} y1={PAD_TOP} x2={ax} y2={bottom} stroke={color} strokeWidth={1} strokeDasharray="3,3" opacity={0.5} />
            <Circle cx={ax} cy={Y(a.value)} r={4} fill={color} opacity={0.5} />
            <Circle cx={ax} cy={Y(a.avg)} r={3.5} fill={color} />
          </>
        )}
      </Svg>

      {a && (
        <View pointerEvents="none" style={[styles.tip, { backgroundColor: tooltipBg, left: Math.max(0, Math.min(ax - 90, width - 180)) }]}>
          <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tipText, { color: tooltipText }]}>
            <Text style={{ opacity: 0.6 }}>{shortDate(a.date)}  </Text>
            {fmt(a.value)} {unit}
            <Text style={{ opacity: 0.6 }}>  avg {fmt(a.avg)}</Text>
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tip: { position: 'absolute', top: -6, width: 180, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, alignItems: 'center' },
  tipText: { fontSize: 10, fontWeight: FontWeight.bold },
});
