/**
 * One number per metric, everywhere. The plan rows on the Goal and phase
 * screens and the hero on each pillar screen all read a metric through
 * `metricHeadline`, so they can never disagree:
 *
 * - With a job reading (the weekly check's last whole week): that value,
 *   labelled "last week", with the job's status word.
 * - Without one: the same live number on every screen ("so far this week"
 *   for sessions; the sleep average over the nights that exist, saying how
 *   many when fewer than four), and no status word, because the job has
 *   not judged it yet. "Due" shows only where a reading is owed and no live
 *   source stands in.
 *
 * Live, this-week progress beyond that lives only in the week visuals
 * (the day circles, the sleep bars), which carry it already.
 *
 * Pure, so `lib/phaseMetricHeadline.test.ts` covers it under deno.
 */
import { focusLine, formatMetricValue, type MetricStatus, type PhaseMetricRow } from './phaseMetrics';
import { lc, locale, tr, trMuscle } from './i18n.ts';

/** The live values a screen can read without the weekly job. */
export interface LiveReadings {
  /** Finished workouts since Monday, local. */
  sessionsThisWeek: number;
  /** Mean hours over the last seven nights that have a value, one decimal; null with none. */
  sleepAvg: number | null;
  /** How many of those nights have a value. */
  sleepNights: number;
}

export interface MetricHeadline {
  /** The number, or '' when there is none to show. */
  num: string;
  /** What the number is of, so `${num} ${rest}` reads as one line. */
  rest: string;
  /** A shorter `rest` for a one-line row subtitle, when the full one runs long. */
  restShort?: string;
  /** The status word to show, or null when the number is live and the job has not judged it. */
  status: MetricStatus | null;
}

/** The headline as one line: "3 of 4 sessions last week". */
export function headlineText(h: MetricHeadline, short = false): string {
  const rest = short && h.restShort ? h.restShort : h.rest;
  return h.num ? `${h.num} ${rest}` : rest;
}

export function metricHeadline(m: PhaseMetricRow, live: LiveReadings | null): MetricHeadline {
  const t = formatMetricValue(m.kind, m.target_value, m.unit);
  const unit = m.unit ? ` ${m.unit}` : '';
  const cur = m.current_value;
  if (cur != null) {
    const v = formatMetricValue(m.kind, cur, m.unit);
    const status = m.status;
    switch (m.kind) {
      case 'sessions_per_week': return { num: v, rest: tr('of {t} sessions last week', { t }), status };
      case 'cardio_sessions': return { num: v, rest: tr('of {t} cardio last week', { t }), status };
      case 'protein_days': return { num: v, rest: tr('of 7 protein days last week'), restShort: tr('of 7 last week'), status };
      case 'sleep_hours': return { num: v, rest: tr('h a night last week'), status };
      case 'steps': return { num: v, rest: tr('steps a day last week'), restShort: tr('steps/day last week'), status };
      case 'sets_per_muscle': return { num: v, rest: tr('of {t} sets last week', { t }), status };
      default: return { num: `${v}${unit}`, rest: m.direction === 'hold' ? tr('now') : tr('of {t}{unit}', { t, unit }), status };
    }
  }
  // No job reading yet.
  if (m.kind === 'sessions_per_week' && live) {
    return { num: String(live.sessionsThisWeek), rest: tr('of {t} sessions so far this week', { t }), status: null };
  }
  if (m.kind === 'sleep_hours' && live?.sleepAvg != null) {
    const n = live.sleepNights;
    const rest = n < 4 ? (n === 1 ? tr('h a night from {n} night', { n }) : tr('h a night from {n} nights', { n })) : tr('h a night, last 7 nights');
    return { num: formatMetricValue('sleep_hours', live.sleepAvg), rest, status: null };
  }
  const due = m.status === 'due';
  if (m.kind === 'custom') return { num: '', rest: tr('Not logged yet'), status: null };
  if ((m.kind === 'steps' || m.kind === 'sleep_hours') && due) return { num: '', rest: tr('Needs Health sync'), status: null };
  if (m.kind === 'lift_e1rm' && m.status === 'set') return { num: '', rest: tr('Log the lift to start'), status: null };
  return { num: '', rest: tr('No reading yet'), status: due ? 'due' : null };
}

/** The live readings from what a screen already loaded (either part may be missing). */
export function liveFrom(week: { count: number } | null, nights: { hours: number | null }[]): LiveReadings {
  const slept = nights.filter((n) => n.hours != null);
  const sum = slept.reduce((a, n) => a + (n.hours ?? 0), 0);
  return {
    sessionsThisWeek: week?.count ?? 0,
    sleepAvg: slept.length > 0 ? Math.round((sum / slept.length) * 10) / 10 : null,
    sleepNights: slept.length,
  };
}

/**
 * The focus sentence from Drona's line: the first sentence that asks for
 * something. A first sentence that only restates the status ("Behind the
 * line this week.") gives way to the next one, which carries the action.
 */
export function focusFromCoachLine(line: string): string {
  // A sentence ends at . ! or ? followed by a space or the end, never inside
  // a number: "71.8 kg" and "7.5 h" stay whole.
  const sentences = line.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length <= 1) return sentences[0] ?? line;
  const restates = /^(on track|on pace|behind|a little behind|close|slipping|ahead|right on|good week|steady)\b/i;
  const first = sentences[0];
  return firstClause(restates.test(first) && first.length < 48 ? sentences[1] : first);
}

/** Over this many characters, the focus keeps only the clause before a semicolon: two lines, whole. */
const FOCUS_MAX = 70;

/** A long sentence's first clause (up to ";"), ended with a full stop; a short one as it is. */
function firstClause(s: string): string {
  if (s.length <= FOCUS_MAX) return s;
  const i = s.indexOf(';');
  return i > 12 ? `${s.slice(0, i).trimEnd()}.` : s;
}

/** "of 12 sets last week" -> "of 12 sets", in the app's language. */
function withoutWhen(rest: string): string {
  const when = [tr('last week'), tr('so far this week')].find((w) => rest.endsWith(` ${w}`));
  return when ? rest.slice(0, -when.length - 1) : rest;
}

/** What a metric is about, said first on a plan row where the words alone would not say it. */
function rowSubject(m: PhaseMetricRow): string | null {
  if (m.kind === 'protein_days') return tr('Protein');
  if (m.kind === 'sets_per_muscle') return trMuscle(m.ref?.muscle ?? 'Muscle');
  return null;
}

/**
 * A plan row's line (Train / Eat / Recover on the Goal and phase screens):
 * the same number and status as metricHeadline, worded so the row always
 * names what it measures. The row title is the pillar ("Eat"), so "5 of 7
 * last week" alone is a number with no subject. `short` is for a line that
 * would not fit; it is shorter but never drops the subject.
 */
export function rowLine(m: PhaseMetricRow, live: LiveReadings | null): { text: string; short: string; status: MetricStatus | null } {
  const h = metricHeadline(m, live);
  const subject = rowSubject(m);
  if (!h.num) {
    const text = m.kind === 'protein_days' ? tr('Protein days: {rest}', { rest: lc(h.rest) }) : subject ? `${subject}: ${lc(h.rest)}` : h.rest;
    return { text, short: text, status: h.status };
  }
  if (m.kind === 'protein_days') {
    const when = tr('last week');
    return { text: tr('Protein {num} of 7 days {when}', { num: h.num, when }), short: tr('{num} of 7 protein days {when}', { num: h.num, when }), status: h.status };
  }
  if (subject) {
    const full = `${subject} ${h.num} ${h.rest}`;
    return { text: full, short: `${subject} ${h.num} ${withoutWhen(h.rest)}`, status: h.status };
  }
  return { text: headlineText(h), short: headlineText(h, true), status: h.status };
}

/** The Goal screen's focus fits one line at its size: about this many characters. */
export const GOAL_FOCUS_MAX = 52;

/**
 * "This week's focus" on the Goal screen: one short line, never wrapped or
 * cut. Drona's action sentence when it fits; else a sentence built from the
 * two supporting targets most behind, or the single worst when two would not
 * fit; empty when nothing is behind (and the line is not shown).
 */
export function goalFocus(
  coachLine: string | null | undefined,
  metrics: readonly Parameters<typeof focusLine>[0][number][],
  max = GOAL_FOCUS_MAX,
): string {
  if (coachLine) {
    const action = focusFromCoachLine(coachLine);
    if (action.length <= max) return action;
  }
  const two = focusLine(metrics);
  if (two.length <= max) return two;
  const one = focusLine(metrics, 1);
  return one.length <= max ? one : '';
}

/** "Push/Pull/Legs" as the reference sets it: "Push / Pull / Legs". */
const spacedSlashes = (s: string) => s.replace(/\s*\/\s*/g, ' / ');

/**
 * A plan row's line on the Goal screen, in the reference's pattern: the plan
 * first, one short line, no "last week". Train: the split and its days. Eat:
 * the day's calories and protein. Recover: the sleep reading, with the job's
 * status word when it has judged one (the status shows in the row's muted
 * colour; the detail lives on the pillar screens).
 */
export function planRowLine(
  pillar: 'train' | 'eat' | 'recover',
  parts: { split?: string | null; days?: number | null; kcal?: number | null; proteinG?: number | null; sleep?: PhaseMetricRow | null },
  live: LiveReadings | null = null,
  readinessToday: number | null = null,
): { text: string; status: MetricStatus | null } {
  if (pillar === 'train') {
    const bits = [parts.split ? spacedSlashes(parts.split) : null, parts.days ? (parts.days === 1 ? tr('1 day') : tr('{days} days', { days: parts.days })) : null].filter(Boolean);
    return { text: bits.join(' · ') || tr('Training plan'), status: null };
  }
  if (pillar === 'eat') {
    const bits = [
      parts.kcal != null ? `${parts.kcal.toLocaleString(locale('en-US'))} kcal` : null,
      parts.proteinG != null ? tr('{n} g protein', { n: parts.proteinG }) : null,
    ].filter(Boolean);
    return { text: bits.join(' · ') || tr('Daily targets'), status: null };
  }
  if (parts.sleep) {
    const h = metricHeadline(parts.sleep, live);
    if (h.num) return { text: tr('{num} h sleep', { num: h.num }), status: h.status };
  }
  return { text: readinessToday != null ? tr('Readiness {round} today', { round: Math.round(readinessToday) }) : tr('Sleep and readiness'), status: null };
}


/**
 * A goal's number on the Goal screen: a whole number has no ".0" ("59 kg",
 * not "59.0 kg") and keeps its thousands separator ("10,000" steps, as the
 * current value beside it reads); otherwise it reads as formatMetricValue does.
 */
export function goalText(kind: Parameters<typeof formatMetricValue>[0], v: number, unit?: string): string {
  return Number.isInteger(v) ? v.toLocaleString(locale('en-US')) : formatMetricValue(kind, v, unit);
}
