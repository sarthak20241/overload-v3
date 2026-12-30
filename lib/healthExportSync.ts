/**
 * The device side of lib/healthExport: the switch, the Apple Health prompt and
 * the save. Off until the user turns it on.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { getHealthAdapter } from './healthSync';
import { healthExportAllowed, healthWorkoutFor, type FinishedWorkout } from './healthExport';
import { track } from './analytics';

const KEY = (userId: string) => `health_export_v1::${userId}`;

export const healthExportAvailable = () =>
  healthExportAllowed({ os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__ });

/** The switch as shown: on only while Apple Health still lets us write. */
export async function getHealthExport(userId: string): Promise<boolean> {
  if (!healthExportAvailable()) return false;
  try {
    return (await AsyncStorage.getItem(KEY(userId))) === '1' && getHealthAdapter()?.canWriteWorkouts?.() === true;
  } catch {
    return false;
  }
}

/** Turn it on (asks Apple Health) or off. Resolves to what the switch is now. */
export async function setHealthExport(userId: string, on: boolean): Promise<boolean> {
  if (!on) {
    await AsyncStorage.removeItem(KEY(userId));
    track('health_export_toggled', { on: false });
    return false;
  }
  const adapter = getHealthAdapter();
  const granted = healthExportAvailable()
    && !!adapter?.requestWorkoutWrite
    && (await adapter.isAvailable())
    && (await adapter.requestWorkoutWrite());
  if (granted) await AsyncStorage.setItem(KEY(userId), '1');
  track('health_export_toggled', { on: granted, denied: !granted });
  return granted;
}

/** Write one finished workout. Never throws: Apple Health must not stop a save. */
export async function exportWorkoutToHealth(userId: string, workout: FinishedWorkout): Promise<void> {
  try {
    if (!(await getHealthExport(userId))) return;
    const h = healthWorkoutFor(workout, Date.now());
    if (!h) return;
    await getHealthAdapter()?.writeWorkout?.(h);
    track('health_export_saved', {});
  } catch (e) {
    console.warn('[health-export] not saved', e);
    track('health_export_failed', {});
  }
}
