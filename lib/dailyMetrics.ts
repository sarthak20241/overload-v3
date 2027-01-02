/**
 * Holistic tracking descriptor layer (integration-first). The analog of the
 * METRIC_TYPES table in lib/exercises.ts, but for daily HEALTH metrics that are
 * READ from Apple HealthKit / Android Health Connect (with a manual fallback)
 * and mirrored into the `daily_metrics` table (migration 0071).
 *
 * One closed vocabulary, one descriptor list, safe normalizers. The DB mirrors
 * this in the daily_metrics.metric_type check constraint. Plan:
 * .planning/holistic-tracking-plan.md.
 */
import type { IconName } from '@/components/ui/Icon';
import { abbreviateNumber, formatSleepMinutes, formatWeight } from './format';
import { tr } from './i18n.ts';

/** The stored scalar metrics. Mirrors the daily_metrics.metric_type check. */
export type DailyMetricType =
  | 'steps'
  | 'sleep_minutes'
  | 'sleep_quality'
  | 'bodyweight_kg'
  | 'body_fat_percent'
  | 'resting_hr_bpm'
  | 'hrv_sdnn_ms'
  | 'active_energy_kcal'
  | 'readiness_score';

/** Where a row came from. Mirrors the daily_metrics.source check. */
export type MetricSource = 'healthkit' | 'health_connect' | 'manual';

/**
 * How same-day samples collapse to the single stored daily value. The platform
 * read does the actual aggregation (HKStatisticsCollectionQuery /
 * aggregateGroupByPeriod); this is metadata for trend math + UI labels.
 *  - 'sum'  cumulative across the day (steps, active energy)
 *  - 'last' a daily point value (bodyweight, RHR, HRV, the night's sleep total,
 *           the derived readiness score)
 */
export type DailyAggregation = 'sum' | 'last';

export interface DailyMetricDef {
  type: DailyMetricType;
  /** TrendCard / card title. */
  label: string;
  /** Compact label for dense rows. */
  shortLabel: string;
  /** Unit shown to the user. */
  unit: string;
  /** Canonical stored unit; what daily_metrics.value holds for this type. */
  storedUnit: string;
  /** A name the app's Icon component draws (components/ui/Icon). */
  icon: IconName;
  /** Key to add to Colors.stat in constants/theme.ts in the UI phase (one color per metric). */
  colorKey: string;
  aggregation: DailyAggregation;
  /** Daily metrics never grant XP; engagement is via streaks (plan section 7). */
  grantsXp: false;
  /** True for app-computed values (readiness) rather than mirrored/manual ones. */
  derived: boolean;
  /** Format a stored value for display, unit included. */
  format: (value: number) => string;
}

const intUnit = (unit: string) => (v: number) => `${Math.round(v)} ${unit}`;

/** Authoritative descriptor list, drives the TrendCards and any metric pickers. */
export const DAILY_METRICS: DailyMetricDef[] = [
  {
    type: 'steps', label: tr('Steps'), shortLabel: tr('Steps'), unit: 'steps', storedUnit: 'count',
    icon: 'footprints', colorKey: 'steps', aggregation: 'sum', grantsXp: false, derived: false,
    format: (v) => tr('{v} steps', { v: abbreviateNumber(v) }),
  },
  {
    type: 'sleep_minutes', label: tr('Sleep'), shortLabel: tr('Sleep'), unit: 'h:m', storedUnit: 'minutes',
    icon: 'moon', colorKey: 'sleep', aggregation: 'last', grantsXp: false, derived: false,
    format: (v) => formatSleepMinutes(v),
  },
  {
    // Manual-only subjective 1-5 rating that rides alongside sleep_minutes. Never
    // a "Your signals" chart card (it is a modifier on the sleep component of
    // readiness), never read from a hub. Sits next to sleep so pickers group them.
    type: 'sleep_quality', label: tr('Sleep quality'), shortLabel: tr('Quality'), unit: '/5', storedUnit: 'score',
    icon: 'moon', colorKey: 'sleep', aggregation: 'last', grantsXp: false, derived: false,
    format: (v) => `${Math.round(v)}/5`,
  },
  {
    type: 'bodyweight_kg', label: tr('Bodyweight'), shortLabel: tr('Weight'), unit: 'kg', storedUnit: 'kg',
    icon: 'trending-up', colorKey: 'bodyweight', aggregation: 'last', grantsXp: false, derived: false,
    format: (v) => `${formatWeight(v)} kg`,
  },
  {
    // Manual for now (Profile and Analytics). HealthKit and Health Connect both
    // carry body fat, so a hub read can join later without a schema change.
    type: 'body_fat_percent', label: tr('Body fat'), shortLabel: tr('Body fat'), unit: '%', storedUnit: 'percent',
    icon: 'percent', colorKey: 'body_fat', aggregation: 'last', grantsXp: false, derived: false,
    format: (v) => `${Math.round(v * 10) / 10}%`,
  },
  {
    type: 'resting_hr_bpm', label: tr('Resting heart rate'), shortLabel: 'RHR', unit: 'bpm', storedUnit: 'bpm',
    icon: 'heart', colorKey: 'resting_hr', aggregation: 'last', grantsXp: false, derived: false,
    format: intUnit('bpm'),
  },
  {
    type: 'hrv_sdnn_ms', label: tr('Heart rate variability'), shortLabel: 'HRV', unit: 'ms', storedUnit: 'ms',
    icon: 'heart-pulse', colorKey: 'hrv', aggregation: 'last', grantsXp: false, derived: false,
    format: intUnit('ms'),
  },
  {
    type: 'active_energy_kcal', label: tr('Active energy'), shortLabel: tr('Energy'), unit: 'kcal', storedUnit: 'kcal',
    icon: 'flame', colorKey: 'active_energy', aggregation: 'sum', grantsXp: false, derived: false,
    format: (v) => `${abbreviateNumber(v)} kcal`,
  },
  {
    type: 'readiness_score', label: tr('Readiness'), shortLabel: tr('Readiness'), unit: '/100', storedUnit: 'score',
    icon: 'sun', colorKey: 'readiness', aggregation: 'last', grantsXp: false, derived: true,
    format: (v) => `${Math.round(v)}`,
  },
];

const BY_TYPE: Record<DailyMetricType, DailyMetricDef> = Object.fromEntries(
  DAILY_METRICS.map((m) => [m.type, m]),
) as Record<DailyMetricType, DailyMetricDef>;

/** Is this string a known daily metric type? */
export function isDailyMetricType(v: string | null | undefined): v is DailyMetricType {
  return !!v && Object.hasOwn(BY_TYPE, v);
}

/** Descriptor for a metric type, or undefined if unknown (callers decide the fallback). */
export function dailyMetricDef(type: string | null | undefined): DailyMetricDef | undefined {
  return type && Object.hasOwn(BY_TYPE, type) ? BY_TYPE[type as DailyMetricType] : undefined;
}

/** Format a stored value for a given metric type; empty string if the type/value is unusable. */
export function formatDailyMetric(
  type: string | null | undefined,
  value: number | null | undefined,
): string {
  const def = dailyMetricDef(type);
  if (!def || value == null || !Number.isFinite(value)) return '';
  return def.format(value);
}
