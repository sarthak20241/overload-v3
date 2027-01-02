/**
 * The Analytics Weight Trend card's numbers, pure so
 * `deno test --allow-all --unstable-sloppy-imports lib/weightTrend.test.ts` covers them.
 *
 * A daily weigh-in moves 1-2 kg with water and salt, so the raw line reads as
 * noise. The card shows:
 *   - one reading per local day (the last one that day), placed on its real
 *     day, so a gap of two weeks looks like two weeks;
 *   - a 7-day average under each reading (the readings in that day and the 6
 *     days before it), which is the line people should read;
 *   - the weekly pace: the straight-line slope of the readings in the last 28
 *     days, once they cover at least a week;
 *   - which way the goal is (lose / gain / hold), so a gain is green for
 *     someone who wants to gain.
 * Values are in the unit the card shows (kg or lbs); `unit` only scales the
 * "near enough" thresholds.
 */

import { KG_PER_LB, legacyDayOf, type WeightUnit } from './bodyLog';
import { shortDate, tr } from './i18n.ts';

export type { WeightUnit };
export type GoalDirection = 'lose' | 'gain' | 'hold';
export type PaceTone = 'good' | 'bad' | 'neutral';

export interface TrendPoint {
  /** Calendar day number (local day; see dayIndex). */
  day: number;
  /** The entry's own date string, for labels and delete. */
  date: string;
  /** The weigh-in as logged. */
  value: number;
  /** The 7-day average ending on this day. */
  avg: number;
}

export interface WeightTrend {
  points: TrendPoint[];
  latestAvg: number | null;
  /** Units per week; negative is losing. Null with under a week of readings. */
  weeklyRate: number | null;
}

const AVG_DAYS = 7;
const PACE_DAYS = 28;
const PACE_MIN_SPAN = 7;
const PACE_MIN_READINGS = 3;

/** kg thresholds; lbs get the same weight in lbs. */
const HOLD_BAND_KG = 0.5;      // goal this close to the average = hold
const TINY_PACE_KG = 0.05;     // a pace this small is no news either way
const HOLD_DRIFT_KG = 0.25;    // a hold that moves more than this a week is off

const scale = (unit: WeightUnit) => (unit === 'lbs' ? 1 / KG_PER_LB : 1);

/**
 * The calendar day of a date, as a whole number that steps by 1 a day (DST-safe).
 * The day is legacyDayOf's (lib/bodyLog.ts): a moment's local day, except a
 * date-only day stored as UTC midnight, which is that date in every zone.
 */
export function dayIndex(iso: string): number {
  const day = legacyDayOf(iso);
  if (!day) return NaN;
  const [y, m, d] = day.split('-').map((n) => parseInt(n, 10));
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function weightTrend(entries: { date: string; value: number }[]): WeightTrend {
  // Last reading of each local day.
  const byDay = new Map<number, { date: string; value: number; t: number }>();
  for (const e of entries) {
    if (!Number.isFinite(e.value)) continue;
    const t = new Date(e.date).getTime();
    if (!Number.isFinite(t)) continue;
    const day = dayIndex(e.date);
    if (!Number.isFinite(day)) continue;
    const prev = byDay.get(day);
    if (!prev || t >= prev.t) byDay.set(day, { date: e.date, value: e.value, t });
  }
  const days = [...byDay.entries()].sort((a, b) => a[0] - b[0]);

  const points: TrendPoint[] = [];
  let lo = 0;
  let sum = 0;
  for (let i = 0; i < days.length; i++) {
    const [day, r] = days[i];
    sum += r.value;
    while (days[lo][0] <= day - AVG_DAYS) { sum -= days[lo][1].value; lo++; }
    points.push({ day, date: r.date, value: r.value, avg: sum / (i - lo + 1) });
  }

  return {
    points,
    latestAvg: points.length ? points[points.length - 1].avg : null,
    weeklyRate: pace(points),
  };
}

function pace(points: TrendPoint[]): number | null {
  if (points.length === 0) return null;
  const end = points[points.length - 1].day;
  const recent = points.filter((p) => p.day > end - PACE_DAYS);
  if (recent.length < PACE_MIN_READINGS) return null;
  if (end - recent[0].day < PACE_MIN_SPAN) return null;
  // Least-squares slope of value over day.
  const n = recent.length;
  const mx = recent.reduce((s, p) => s + p.day, 0) / n;
  const my = recent.reduce((s, p) => s + p.value, 0) / n;
  let num = 0;
  let den = 0;
  for (const p of recent) { num += (p.day - mx) * (p.value - my); den += (p.day - mx) ** 2; }
  if (den === 0) return null;
  const perWeek = (num / den) * 7;
  return Math.abs(perWeek) < 1e-12 ? 0 : perWeek;
}

/** Which way the goal is from the current 7-day average. Null with no goal or no readings. */
export function goalDirection(goal: number | null | undefined, avg: number | null, unit: WeightUnit): GoalDirection | null {
  if (goal == null || !(goal > 0) || avg == null) return null;
  const gap = goal - avg;
  if (Math.abs(gap) <= HOLD_BAND_KG * scale(unit)) return 'hold';
  return gap < 0 ? 'lose' : 'gain';
}

/**
 * Is this weekly pace good news for this goal? Never red without a goal.
 * `gap` (goal minus the average) lets a hold tell the last steps toward the
 * goal (good) from drifting away (bad when fast).
 */
export function paceTone(rate: number | null, dir: GoalDirection | null, unit: WeightUnit, gap?: number | null): PaceTone {
  if (rate == null || dir == null) return 'neutral';
  const s = scale(unit);
  if (dir === 'hold') {
    if (Math.abs(rate) <= HOLD_DRIFT_KG * s) return 'good';
    if (gap != null && gap !== 0 && Math.sign(rate) === Math.sign(gap)) return 'good';
    return 'bad';
  }
  if (Math.abs(rate) < TINY_PACE_KG * s) return 'neutral';
  return (dir === 'lose') === (rate < 0) ? 'good' : 'bad';
}

// ─── Period picker ────────────────────────────────────────────────────────────
// The card's 1M / 3M / 6M / 1Y / All chips. The window is counted back from
// today, not from the last weigh-in, so a person who stopped logging sees an
// empty month (and a nudge) instead of old readings that look current. The
// average keeps the days before the window, so it does not restart at its edge.

export type Period = '1M' | '3M' | '6M' | '1Y' | 'ALL';
export const PERIODS: Period[] = ['1M', '3M', '6M', '1Y', 'ALL'];
const PERIOD_DAYS: Record<Period, number> = { '1M': 30, '3M': 91, '6M': 182, '1Y': 365, ALL: Infinity };

export function inPeriod(points: TrendPoint[], period: Period, today: number): TrendPoint[] {
  const days = PERIOD_DAYS[period];
  return points.filter((p) => p.day > today - days);
}

/**
 * How much the 7-day average moved across the period. Null under 2 days.
 * Not the same math as the pace (a straight-line fit of raw weigh-ins over the
 * last 4 weeks), so on noisy data the two can differ. The first average can
 * hold days just before the period.
 */
export function periodChange(points: TrendPoint[]): number | null {
  if (points.length < 2) return null;
  return points[points.length - 1].avg - points[0].avg;
}

/** Milliseconds until the next local midnight, by the calendar (a DST day is 23 or 25 h). */
export function msToNextLocalDay(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}

// ─── Goal date, scale and dates for the chart ─────────────────────────────────

/** Further away than this, a date is a guess and not a plan. */
const ETA_MAX_DAYS = 365;

/**
 * The day the 7-day average reaches the goal at this weekly pace. Null when it
 * moves the other way, hardly moves, is already there, or needs over a year.
 */
export function goalDay(gap: number | null, rate: number | null, today: number, unit: WeightUnit): number | null {
  if (gap == null || rate == null) return null;
  const s = scale(unit);
  if (Math.abs(gap) <= HOLD_BAND_KG * s || Math.abs(rate) < TINY_PACE_KG * s) return null;
  if (Math.sign(gap) !== Math.sign(rate)) return null;
  const days = Math.ceil((gap / rate) * 7);
  return days <= ETA_MAX_DAYS ? today + days : null;
}

const MONTHS = [tr('Jan'), tr('Feb'), tr('Mar'), tr('Apr'), tr('May'), tr('Jun'), tr('Jul'), tr('Aug'), tr('Sep'), tr('Oct'), tr('Nov'), tr('Dec')];
const partsOf = (day: number) => {
  const d = new Date(day * 86_400_000); // a day number is that date at UTC midnight
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
};

/** "Feb 14" for a day number. */
export function dayNumberLabel(day: number): string {
  const p = partsOf(day);
  return shortDate(MONTHS[p.m], p.d);
}

/** Round values inside [lo, hi] for the scale: two to five, a round step apart. */
export function valueTicks(lo: number, hi: number): number[] {
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((x) => x >= raw * 0.999)!;
  const out: number[] = [];
  for (let i = Math.ceil(lo / step - 1e-9); i * step <= hi + step * 1e-9; i++) out.push(Math.round(i * step * 100) / 100);
  return out;
}

/**
 * The dates under the chart: month names on the 1st when the span is over two
 * months (five at most), else about four evenly spaced days, the last one included.
 */
export function dateTicks(first: number, last: number): { day: number; label: string }[] {
  const span = last - first;
  if (span <= 0) return [];
  if (span <= 62) {
    const step = Math.max(1, Math.ceil(span / 3));
    const out: { day: number; label: string }[] = [];
    for (let d = last; d >= first; d -= step) out.unshift({ day: d, label: dayNumberLabel(d) });
    return out;
  }
  const a = partsOf(first);
  const months: { day: number; y: number; m: number }[] = [];
  for (let i = 1; ; i++) {
    const day = Date.UTC(a.y, a.m + i, 1) / 86_400_000;
    if (day > last) break;
    const p = partsOf(day);
    months.push({ day, y: p.y, m: p.m });
  }
  const every = Math.ceil(months.length / 5);
  const withYear = span > 400;
  return months
    .filter((_, i) => (months.length - 1 - i) % every === 0)
    .map(({ day, y, m }) => ({ day, label: withYear ? `${MONTHS[m]} ’${String(y).slice(2)}` : MONTHS[m] }));
}
