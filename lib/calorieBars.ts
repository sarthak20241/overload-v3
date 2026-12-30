/**
 * The Analytics calorie bars: one bar per day against that day's own goal.
 *
 * Users found the old line chart unhelpful: it scaled to the period's own
 * lowest and highest day, so a 150 kcal dip read like a cliff, and it never
 * showed the goal. Bars against a range answer the question they actually ask
 * ("did I land where I meant to?"), the way MyFitnessPal's weekly view does.
 *
 * Pure (no React, no Supabase) so it is tested with Deno.
 */

/** The range around a day's goal that counts as on target: goal ±10%. */
export const RANGE_PCT = 0.1;

export type BarStatus = 'none' | 'under' | 'in' | 'over';

export interface CalorieBar {
  dayIso: string;
  kcal: number;
  goal: number;
  lo: number;
  hi: number;
  /** none: nothing logged that day. */
  status: BarStatus;
  /** Today is still going: drawn lighter, and left out of the summary. */
  today: boolean;
}

export interface CalorieBarSummary {
  /** Finished days with food logged and a goal to judge them by (today is
   *  not finished; a day with no goal has no range to land in). */
  logged: number;
  /** Of those, the days that landed inside their range. */
  inRange: number;
  /** Mean kcal over every finished logged day, goal or not. Null when none. */
  avgKcal: number | null;
}

export function rangeFor(goal: number): { lo: number; hi: number } {
  const g = Number.isFinite(goal) && goal > 0 ? goal : 0;
  return { lo: Math.round(g * (1 - RANGE_PCT)), hi: Math.round(g * (1 + RANGE_PCT)) };
}

/**
 * How a day is judged. Calories: within the range. Protein: a minimum, so more
 * is never a miss. Carbs and fat: shown against the goal, not judged (they
 * trade places from day to day, and that is fine).
 */
export type BarRule = 'range' | 'atLeast' | 'none';

export function statusFor(kcal: number, goal: number, rule: BarRule = 'range'): BarStatus {
  const k = Math.round(kcal);
  if (!(k > 0)) return 'none';
  const { lo, hi } = rangeFor(goal);
  // No goal to judge against: the day is logged, and nothing more can be said.
  if (hi <= 0 || rule === 'none') return 'in';
  if (rule === 'atLeast') return k < lo ? 'under' : 'in';
  if (k < lo) return 'under';
  if (k > hi) return 'over';
  return 'in';
}

/**
 * One bar per day, oldest first, each judged against `goalFor(dayIso)` (the
 * goal as it stood that day: fuel days, one-day goals and past changes all
 * differ). Today is drawn but not counted: half a day under its goal is not a
 * miss.
 */
export function calorieBars(
  days: Array<{ dayIso: string; kcal: number }>,
  goalFor: (dayIso: string) => number,
  todayIso: string,
  rule: BarRule = 'range',
): { bars: CalorieBar[]; summary: CalorieBarSummary } {
  const bars = days.map((d) => {
    const goal = Math.round(goalFor(d.dayIso));
    const kcal = Math.round(d.kcal);
    return { dayIso: d.dayIso, kcal, goal, ...rangeFor(goal), status: statusFor(kcal, goal, rule), today: d.dayIso === todayIso };
  });
  const done = bars.filter((b) => !b.today && b.status !== 'none');
  const judged = done.filter((b) => b.hi > 0);
  return {
    bars,
    summary: {
      logged: judged.length,
      inRange: judged.filter((b) => b.status === 'in').length,
      avgKcal: done.length ? Math.round(done.reduce((a, b) => a + b.kcal, 0) / done.length) : null,
    },
  };
}

/**
 * The average day against the average goal, over the same finished logged days
 * (a fuel day's higher goal counts for its own day only). Null with no such day.
 */
export function versusGoal(bars: CalorieBar[]): { avgGoal: number; diff: number } | null {
  const days = bars.filter((b) => !b.today && b.status !== 'none' && b.goal > 0);
  if (!days.length) return null;
  const mean = (sel: (b: CalorieBar) => number) => days.reduce((a, b) => a + sel(b), 0) / days.length;
  const avgGoal = Math.round(mean((b) => b.goal));
  return { avgGoal, diff: Math.round(mean((b) => b.kcal)) - avgGoal };
}

/** "158 under goal", "On goal" (within 2%), "12 over goal". */
export function versusText(diff: number, goal: number, unit = ''): string {
  if (!(goal > 0)) return '';
  if (Math.abs(diff) <= goal * 0.02) return 'On goal';
  return `${Math.abs(Math.round(diff)).toLocaleString('en-US')}${unit} ${diff < 0 ? 'under' : 'over'} goal`;
}

/** The periods the card can show, in days. */
export const PERIODS = [7, 14, 30] as const;
export type PeriodDays = (typeof PERIODS)[number];

/** The long period: this week and the 12 before it, one bar a week. */
export const WEEKS = 13;
export const WEEKS_DAYS = WEEKS * 7;

/** How far back the card can step: about a year. */
export const MAX_DAYS_BACK = 365;

/**
 * The days a period covers. offset 0 ends today; offset 1 is the period just
 * before it, and so on. Local calendar days, oldest first. The long period is
 * whole weeks from Monday, so a week keeps its days (and its bar) all week.
 */
export function periodFor(today: Date, days: number, offset: number): { start: Date; end: Date } {
  if (days === WEEKS_DAYS) {
    const sinceMonday = (today.getDay() + 6) % 7;
    const monday = today.getDate() - sinceMonday - (WEEKS - 1) * 7 - offset * WEEKS_DAYS;
    const start = new Date(today.getFullYear(), today.getMonth(), monday);
    const end = offset === 0
      ? new Date(today.getFullYear(), today.getMonth(), today.getDate())
      : new Date(today.getFullYear(), today.getMonth(), monday + WEEKS_DAYS - 1);
    return { start, end };
  }
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset * days);
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1));
  return { start, end };
}

/** How many days that is: fewer than WEEKS_DAYS when this week is still going. */
export function daysIn({ start, end }: { start: Date; end: Date }): number {
  // Rounded: a clock change makes one day 23 or 25 hours long.
  return Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
}

/**
 * `n` days from `startIso` out of the days already read, or null when any of
 * them is missing. The card reads its longest period once and cuts the others
 * from it, so a change of period waits for nothing.
 */
export function daysFrom<T extends { dayIso: string }>(held: T[] | null | undefined, startIso: string, n: number): T[] | null {
  if (!held) return null;
  const at = held.findIndex((d) => d.dayIso === startIso);
  return at >= 0 && at + n <= held.length ? held.slice(at, at + n) : null;
}

export interface WeekBar extends CalorieBar {
  /** Finished days with food logged. */
  logged: number;
  /** Finished days. */
  days: number;
}

/**
 * One bar a week from day bars that start on a Monday: the average finished
 * logged day, against the week's average goal. The goal is the mean of all 7
 * days, logged or not, so the goal line moves only when the goal does.
 * `today` marks the week that is still going; today itself is not in it yet.
 */
export function weekBars(days: CalorieBar[], goalFor: (dayIso: string) => number, rule: BarRule = 'range'): WeekBar[] {
  const weeks: WeekBar[] = [];
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7);
    const done = week.filter((b) => !b.today);
    const logged = done.filter((b) => b.status !== 'none');
    const [y, m, d] = week[0].dayIso.split('-').map(Number);
    let goals = 0;
    for (let k = 0; k < 7; k++) goals += goalFor(isoOf(new Date(y, m - 1, d + k)));
    const goal = Math.round(goals / 7);
    const kcal = logged.length ? Math.round(logged.reduce((a, b) => a + b.kcal, 0) / logged.length) : 0;
    weeks.push({
      dayIso: week[0].dayIso, kcal, goal, ...rangeFor(goal), status: statusFor(kcal, goal, rule),
      today: week.some((b) => b.today), logged: logged.length, days: done.length,
    });
  }
  return weeks;
}

const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Whether one more step back stays inside MAX_DAYS_BACK. */
export function canStepBack(days: number, offset: number): boolean {
  return (offset + 1) * days + days - 1 <= MAX_DAYS_BACK;
}

/** Show every nth day label so about seven fit: 7 days every day, 14 every
 *  other day, 30 every fifth. Counted back from the newest day, so it always
 *  has its label. */
export function labelEvery(n: number): number {
  return Math.max(1, Math.ceil(n / 7));
}
