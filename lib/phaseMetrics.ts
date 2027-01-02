// Shared with the edge functions; see the file for the rules. The server and
// Drona read its words in English. The words a person reads are said again
// here in the app's language, and English is always the shared file's own.
import * as shared from '../supabase/functions/_shared/phaseMetrics';
import type { MetricDirection, MetricKind, MetricRef, MetricStatus } from '../supabase/functions/_shared/phaseMetrics';
import { dec, language, locale, tr, trMuscle } from './i18n.ts';

export * from '../supabase/functions/_shared/phaseMetrics';

const english = () => language() === 'en';
type Named = { kind: MetricKind; ref?: MetricRef | null };

/** A metric's number as it is shown: "70,4" in German. Not for a box a person types in: that is `typedMetricValue`. */
export function formatMetricValue(kind: MetricKind, v: number, unit?: string): string {
  if (kind === 'steps' && Number.isFinite(v)) return Math.round(v).toLocaleString(locale('en-US'));
  return dec(shared.formatMetricValue(kind, v, unit));
}
/** The same number with a point, for a text box. */
export const typedMetricValue = shared.formatMetricValue;

export function metricLabel(m: Named): string {
  if (english()) return shared.metricLabel(m);
  const name = m.ref?.exercise_name;
  switch (m.kind) {
    case 'bodyweight': return tr('Bodyweight');
    case 'lift_e1rm': return `${name ?? tr('Exercise')} e1RM`;
    case 'sets_per_muscle': return tr('{muscle} sets', { muscle: trMuscle(m.ref?.muscle ?? 'Muscle') });
    case 'steps': return tr('Steps a day');
    case 'sessions_per_week': return tr('Sessions a week');
    case 'cardio_sessions': return tr('Cardio a week');
    case 'sleep_hours': return tr('Sleep');
    case 'protein_days': return tr('Protein days');
    case 'distance': return name ? `${name}: ${tr('Distance')}` : tr('Distance');
    case 'duration': return name ? `${name}: ${tr('Duration')}` : tr('Duration');
    case 'custom': return m.ref?.name ?? tr('Your metric');
  }
}

/** The small caps label over the hero number. */
export function heroCapsLabel(m: Named): string {
  if (english()) return shared.heroCapsLabel(m);
  const label = m.kind === 'bodyweight' ? tr('Current weight')
    : m.kind === 'sessions_per_week' ? tr('Sessions last week')
    : m.kind === 'cardio_sessions' ? tr('Cardio last week')
    : m.kind === 'sleep_hours' ? tr('Sleep a night')
    : metricLabel(m);
  return label.toLocaleUpperCase(locale());
}

const STATUS: Record<MetricStatus, string> = {
  set: 'Set||status', on_track: 'On track||status', close: 'Close||status', slipping: 'Slipping||status',
  behind: 'Behind||status', due: 'Due||status', done: 'Done||status',
};
/** The language is set before any screen loads (lib/i18nStart.ts), so the words are read once. */
export const STATUS_LABEL = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, tr(v)])) as Record<MetricStatus, string>;

/** The sentence under the chart, from the hero's status. */
export const heroStatusLine = (status: MetricStatus): string => tr(shared.heroStatusLine(status));

/** The phase's job in one line when the coach gave none. */
export function defaultJobText(m: Named & { direction: MetricDirection; unit: string; start_value?: number | null; target_value: number }): string {
  if (english()) return shared.defaultJobText(m);
  const t = formatMetricValue(m.kind, m.target_value, m.unit);
  const to = m.unit ? `${t} ${m.unit}` : t;
  const from = m.start_value != null && Number.isFinite(m.start_value) ? formatMetricValue(m.kind, m.start_value, m.unit) : null;
  const weight = m.kind === 'bodyweight';
  const name = weight ? tr('Bodyweight') : metricLabel(m);
  switch (m.kind) {
    case 'steps': return tr('Walk {t} steps a day', { t });
    case 'sessions_per_week': return tr('Train {t} times a week', { t });
    case 'cardio_sessions': return m.target_value === 1 ? tr('1 cardio session a week') : tr('{t} cardio sessions a week', { t });
    case 'sleep_hours': return tr('Sleep {t} hours a night', { t });
    case 'protein_days': return tr('Hit protein {t} days a week', { t });
    case 'sets_per_muscle': return tr('{t} sets a week: {muscle}', { t, muscle: trMuscle(m.ref?.muscle ?? 'Muscle') });
  }
  if (m.direction === 'hold') return tr('{name}: hold at {to}', { name, to });
  return from != null ? tr('{name}: from {from} to {to}', { name, from, to }) : tr('{name}: to {to}', { name, to });
}

/** What one supporting target asks for this week, as a sentence of its own. */
function focusAsk(m: Named & { target_value: number; unit: string }): string {
  const t = formatMetricValue(m.kind, m.target_value, m.unit);
  const to = m.unit ? `${t} ${m.unit}` : t;
  switch (m.kind) {
    case 'protein_days': return tr('Hit your protein target.');
    case 'sessions_per_week': return tr('Get every session in.');
    case 'cardio_sessions': return tr('Get your cardio in.');
    case 'steps': return tr('Get your steps to {t}.', { t });
    case 'sleep_hours': return tr('Sleep {t} hours.', { t });
    case 'bodyweight': return tr('Keep the scale moving.');
    case 'custom': return tr('Log {name}.', { name: metricLabel(m) });
    default: return tr('{name}: get to {to}.', { name: metricLabel(m), to });
  }
}

const WORST_FIRST: readonly MetricStatus[] = ['behind', 'slipping', 'due', 'close'];

/** "This week's focus" when Drona has not written a line: one or two targets most behind. */
export function focusLine(metrics: Parameters<typeof shared.focusLine>[0], limit = 2): string {
  if (english()) return shared.focusLine(metrics, limit);
  return metrics
    .filter((m) => !m.is_hero && WORST_FIRST.includes(m.status))
    .sort((a, b) => WORST_FIRST.indexOf(a.status) - WORST_FIRST.indexOf(b.status))
    .slice(0, limit).map(focusAsk).join(' ');
}
