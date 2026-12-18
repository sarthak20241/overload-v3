import AsyncStorage from '@react-native-async-storage/async-storage';
import { CM_PER_IN, stampLegacyUnits, type WeightUnit } from '@/lib/bodyLog';

export interface WeightEntry {
  date: string;
  /** As typed, in `unit`. Show it with weightLogInUnit (lib/weightUnit.ts). */
  weight: number;
  /** Missing only on entries saved before units were recorded; loadWeightLog fills it. */
  unit?: WeightUnit;
}

export interface BodyFatEntry {
  date: string;
  bodyFat: number;
}

export interface MeasurementEntry {
  id: string;
  date: string;
  chest?: number;
  shoulders?: number;
  neck?: number;
  bicepL?: number;
  bicepR?: number;
  forearmL?: number;
  forearmR?: number;
  waist?: number;
  hips?: number;
  thighL?: number;
  thighR?: number;
  calfL?: number;
  calfR?: number;
}

export interface MeasurementsData {
  entries: MeasurementEntry[];
  unit: 'cm' | 'in';
}

const WEIGHT_KEY = 'overload_weight_log';
const BF_KEY = 'overload_bodyfat_log';
const MEASUREMENTS_KEY = 'overload_measurements';
const BASIC_KEY = 'overload_basic_info';

export async function loadWeightLog(): Promise<WeightEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(WEIGHT_KEY);
    if (!raw) return [];
    // Old entries carry no unit. Give them the saved unit once and write that
    // back, so a later kg/lbs switch converts them instead of relabeling them.
    const info = await loadBasicInfo();
    const { log, changed } = stampLegacyUnits<WeightEntry>(JSON.parse(raw), info.weightUnit === 'lbs' ? 'lbs' : 'kg');
    if (changed) await AsyncStorage.setItem(WEIGHT_KEY, JSON.stringify(log)).catch(() => {});
    return log;
  } catch {
    return [];
  }
}

// The device logs below are for guests. A signed-in user's weight, body fat
// and measurements live on the server (lib/bodyLogSync.ts); these logs are
// uploaded to the account once and then cleared.
export async function saveWeightLog(log: WeightEntry[]): Promise<void> {
  await AsyncStorage.setItem(WEIGHT_KEY, JSON.stringify(log));
}

export async function clearWeightLog(): Promise<void> {
  await AsyncStorage.removeItem(WEIGHT_KEY);
}

export async function loadBodyFatLog(): Promise<BodyFatEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(BF_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function saveBodyFatLog(log: BodyFatEntry[]): Promise<void> {
  await AsyncStorage.setItem(BF_KEY, JSON.stringify(log));
}

export async function clearBodyFatLog(): Promise<void> {
  await AsyncStorage.removeItem(BF_KEY);
}

export async function loadMeasurements(): Promise<MeasurementsData> {
  try {
    const raw = await AsyncStorage.getItem(MEASUREMENTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.entries)) return parsed;
    }
  } catch {}
  return { entries: [], unit: 'cm' };
}

export async function saveMeasurements(d: MeasurementsData): Promise<void> {
  await AsyncStorage.setItem(MEASUREMENTS_KEY, JSON.stringify(d));
}

/** Drop the device's measurement entries once uploaded, keeping the cm/in choice. */
export async function clearMeasurementEntries(): Promise<void> {
  const { unit } = await loadMeasurements();
  await saveMeasurements({ entries: [], unit });
}

/**
 * The device's entries read in `unit`. They stay stored in the unit they were
 * typed in, so switching back and forth never rounds them away.
 */
export async function loadMeasurementsIn(unit: 'cm' | 'in'): Promise<MeasurementEntry[]> {
  const { entries, unit: stored } = await loadMeasurements();
  return entries.map((e) => measurementIn(e, stored === 'in' ? 'in' : 'cm', unit));
}

/** One entry's numbers from one unit to the other. */
export function measurementIn(e: MeasurementEntry, from: 'cm' | 'in', to: 'cm' | 'in'): MeasurementEntry {
  if (from === to) return e;
  const convert = (v: number) => Math.round((to === 'in' ? v / CM_PER_IN : v * CM_PER_IN) * 10) / 10;
  return Object.fromEntries(
    Object.entries(e).map(([k, v]) => [k, typeof v === 'number' ? convert(v) : v]),
  ) as unknown as MeasurementEntry;
}

export async function loadBasicInfo(): Promise<{ goalWeight?: number | null; weightUnit?: string }> {
  try {
    const raw = await AsyncStorage.getItem(BASIC_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

// One write at a time: each one reads the saved object first, so two at once
// (onboarding saves the unit and the goal weight together) would lose one.
let basicWrite: Promise<void> = Promise.resolve();

export function saveBasicInfo(info: { goalWeight?: number | null; weightUnit?: string }): Promise<void> {
  basicWrite = basicWrite.then(async () => {
    try {
      const existing = await loadBasicInfo();
      await AsyncStorage.setItem(BASIC_KEY, JSON.stringify({ ...existing, ...info }));
    } catch {}
  });
  return basicWrite;
}
