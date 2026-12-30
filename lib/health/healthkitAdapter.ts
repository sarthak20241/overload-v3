/**
 * iOS HealthKit adapter for the holistic healthSync pipeline. It reads daily
 * metrics and workouts, and writes finished lifting workouts (lib/healthExport).
 * Both are asked for in the one sheet shown on connect.
 *
 * APIs verified against @kingstinct/react-native-healthkit v14.0.2 installed
 * types. Cumulative metrics (steps, active energy) use statistics collection
 * (which de-dupes overlapping iPhone/Watch samples); discrete metrics use the
 * daily average or latest. Sleep is a category type summed from asleep stages.
 *
 * iOS never reports whether READ access was granted, so we always query and
 * treat empty results as "no data" (see plan section 4, the read-denial quirk).
 * Plan: .planning/holistic-tracking-plan.md.
 */
import * as Application from 'expo-application';
import {
  isHealthDataAvailableAsync,
  requestAuthorization,
  getRequestStatusForAuthorization,
  AuthorizationRequestStatus,
  AuthorizationStatus,
  authorizationStatusFor,
  saveWorkoutSample,
  queryStatisticsCollectionForQuantity,
  queryCategorySamples,
  queryWorkoutSamples,
  CategoryValueSleepAnalysis,
} from '@kingstinct/react-native-healthkit';
import type { DailyReading, HealthAdapter, ReadableMetric } from '../healthSync';
import type { HubWorkout } from '../healthCardio';
import { healthExportAllowed } from '../healthExport';

// Workouts feed the cardio import (lib/healthCardioSync), not daily_metrics.
// Asking for the list again only shows the sheet for types not yet asked
// about, so a user who connected before workouts were added sees one switch.
const READ_TYPES = [
  'HKQuantityTypeIdentifierStepCount',
  'HKQuantityTypeIdentifierActiveEnergyBurned',
  'HKQuantityTypeIdentifierRestingHeartRate',
  'HKQuantityTypeIdentifierHeartRateVariabilitySDNN',
  'HKQuantityTypeIdentifierBodyMass',
  'HKCategoryTypeIdentifierSleepAnalysis',
  'HKWorkoutTypeIdentifier',
] as const;

// Saving workouts is part of the same ask, on builds whose Info.plist says so.
const MAY_WRITE = healthExportAllowed({ os: 'ios', version: Application.nativeApplicationVersion, dev: __DEV__ });
const ACCESS = {
  toRead: READ_TYPES as unknown as never,
  ...(MAY_WRITE ? { toShare: ['HKWorkoutTypeIdentifier'] as const } : {}),
};

type Stat = 'cumulativeSum' | 'discreteAverage' | 'mostRecent';
type StatField = 'sumQuantity' | 'averageQuantity' | 'mostRecentQuantity';

interface QuantitySpec {
  metric: Exclude<ReadableMetric, 'sleep_minutes'>;
  identifier: string;
  unit: string;
  stat: Stat;
  field: StatField;
  round: boolean;
}

// Steps/energy are cumulative (sum, cross-source de-duped); RHR/HRV are discrete
// (daily average); bodyweight is latest-of-day. HRV SDNN's unit type is plain
// `string`, so the explicit unit is required.
const QUANTITY_SPECS: QuantitySpec[] = [
  { metric: 'steps', identifier: 'HKQuantityTypeIdentifierStepCount', unit: 'count', stat: 'cumulativeSum', field: 'sumQuantity', round: true },
  { metric: 'active_energy_kcal', identifier: 'HKQuantityTypeIdentifierActiveEnergyBurned', unit: 'kcal', stat: 'cumulativeSum', field: 'sumQuantity', round: true },
  { metric: 'resting_hr_bpm', identifier: 'HKQuantityTypeIdentifierRestingHeartRate', unit: 'count/min', stat: 'discreteAverage', field: 'averageQuantity', round: true },
  { metric: 'hrv_sdnn_ms', identifier: 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN', unit: 'ms', stat: 'discreteAverage', field: 'averageQuantity', round: true },
  { metric: 'bodyweight_kg', identifier: 'HKQuantityTypeIdentifierBodyMass', unit: 'kg', stat: 'mostRecent', field: 'mostRecentQuantity', round: false },
];

function localISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function localMidnight(iso: string): Date {
  const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export const healthkitAdapter: HealthAdapter = {
  hub: 'healthkit',

  async isAvailable() {
    try {
      return await isHealthDataAvailableAsync();
    } catch {
      return false;
    }
  },

  async requestAuthorization() {
    try {
      // v14 takes an object { toRead, toShare }.
      await requestAuthorization(ACCESS);
      return true;
    } catch {
      return false;
    }
  },

  // iOS deliberately hides whether READ access was granted (a privacy feature), so
  // there is nothing truthful to report. Return null; connection is inferred from
  // the presence of fresh data plus the local "we asked" flag instead.
  async getGrantedReadTypes() {
    return null;
  },

  // Whether the SHEET would show, not whether read was granted (iOS never says).
  async needsAuthorization() {
    try {
      const s = await getRequestStatusForAuthorization(ACCESS);
      if (s === AuthorizationRequestStatus.shouldRequest) return true;
      if (s === AuthorizationRequestStatus.unnecessary) return false;
      return null;
    } catch {
      return null;
    }
  },

  canWriteWorkouts() {
    return MAY_WRITE && authorizationStatusFor('HKWorkoutTypeIdentifier') === AuthorizationStatus.sharingAuthorized;
  },

  async writeWorkout(w) {
    await saveWorkoutSample(w.activityType, [], new Date(w.startMs), new Date(w.endMs), undefined, w.metadata);
  },

  async readWorkouts(sinceMs) {
    try {
      const samples = (await queryWorkoutSamples({
        limit: 0,
        ascending: true,
        filter: { date: { startDate: new Date(sinceMs), endDate: new Date() } },
      } as never)) as unknown as ReadonlyArray<{
        uuid: string;
        workoutActivityType: number;
        startDate: string | Date;
        endDate: string | Date;
        duration?: { quantity?: number };
        totalDistance?: { quantity?: number };
        metadata?: Record<string, unknown>;
      }>;
      const out: HubWorkout[] = [];
      for (const s of samples) {
        const indoor = s.metadata?.HKIndoorWorkout;
        out.push({
          hub: 'healthkit',
          externalId: s.uuid,
          activityType: Number(s.workoutActivityType),
          indoor: indoor === true || indoor === 1,
          startMs: new Date(s.startDate).getTime(),
          endMs: new Date(s.endDate).getTime(),
          // HKWorkout.duration is active time (pauses left out), in seconds.
          durationSeconds: s.duration?.quantity ?? null,
          distanceM: s.totalDistance?.quantity ?? null,
        });
      }
      return out;
    } catch {
      // Not authorized, or workouts unavailable: nothing to import this run.
      return [];
    }
  },

  async readDaily(sinceDate) {
    const startDate = localMidnight(sinceDate);
    const endDate = new Date();
    const anchorDate = localMidnight(sinceDate);
    const out: DailyReading[] = [];

    for (const spec of QUANTITY_SPECS) {
      try {
        const res = (await queryStatisticsCollectionForQuantity(
          spec.identifier as never,
          [spec.stat] as never,
          anchorDate,
          { day: 1 } as never,
          { unit: spec.unit, filter: { date: { startDate, endDate } } } as never,
        )) as unknown as ReadonlyArray<Record<string, unknown>>;

        for (const bucket of res) {
          const q = (bucket[spec.field] as { quantity?: number } | undefined)?.quantity;
          if (q == null || !Number.isFinite(q)) continue;
          out.push({
            type: spec.metric,
            date: localISO(new Date(bucket.startDate as string)),
            value: spec.round ? Math.round(q) : q,
            source: 'healthkit',
          });
        }
      } catch {
        // One metric failing (e.g. unsupported on this device) must not sink the rest.
      }
    }

    // Sleep: union asleep intervals per day, attributed to the wake-up (end) day.
    //
    // Steps/energy above lean on the cumulativeSum statistics query, which merges
    // iPhone + Watch for us. Sleep has no such query — queryCategorySamples returns
    // raw samples from EVERY source, so if two apps (a Watch sleep tracker and a
    // phone app) log the same night, summing their durations doubles it. Merge
    // overlapping asleep intervals (union) instead of summing: overlapping samples
    // from two sources collapse into one span, while genuinely separate naps stay
    // additive.
    try {
      const asleep = new Set<number>([
        CategoryValueSleepAnalysis.asleepUnspecified,
        CategoryValueSleepAnalysis.asleepCore,
        CategoryValueSleepAnalysis.asleepDeep,
        CategoryValueSleepAnalysis.asleepREM,
      ]);
      const samples = (await queryCategorySamples(
        'HKCategoryTypeIdentifierSleepAnalysis' as never,
        { limit: 0, ascending: true, filter: { date: { startDate, endDate } } } as never,
      )) as ReadonlyArray<{ value: number; startDate: string | Date; endDate: string | Date }>;

      const intervalsByDay = new Map<string, Array<[number, number]>>();
      for (const s of samples) {
        if (!asleep.has(s.value)) continue;
        const start = new Date(s.startDate).getTime();
        const end = new Date(s.endDate).getTime();
        if (!(end > start)) continue;
        const day = localISO(new Date(s.endDate));
        (intervalsByDay.get(day) ?? intervalsByDay.set(day, []).get(day)!).push([start, end]);
      }
      for (const [day, intervals] of intervalsByDay) {
        // Merge overlapping intervals, then sum the merged spans (union length).
        intervals.sort((a, b) => a[0] - b[0]);
        let ms = 0;
        let curStart = intervals[0][0];
        let curEnd = intervals[0][1];
        for (let i = 1; i < intervals.length; i++) {
          const [s0, e0] = intervals[i];
          if (s0 <= curEnd) {
            if (e0 > curEnd) curEnd = e0; // overlap: extend the current span
          } else {
            ms += curEnd - curStart; // gap: close the span, start a new one
            curStart = s0;
            curEnd = e0;
          }
        }
        ms += curEnd - curStart;
        if (ms <= 0) continue;
        out.push({ type: 'sleep_minutes', date: day, value: Math.round(ms / 60000), source: 'healthkit' });
      }
    } catch {
      // Sleep unavailable / denied: skip, leave the other metrics intact.
    }

    return out;
  },
};
