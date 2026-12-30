/**
 * The device side of lib/healthExport. There is no switch of our own: the user
 * allows it in Apple's sheet on connect, and turns it off in Apple Health.
 */
import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { getHealthAdapter, getHealthConnectionStatus } from './healthSync';
import { healthExportAllowed, healthWorkoutFor, type FinishedWorkout } from './healthExport';
import { track } from './analytics';

/** Does connecting also ask to save workouts on this build? */
export const healthExportAvailable = () =>
  healthExportAllowed({ os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__ });

/** Write one finished workout. Never throws: Apple Health must not stop a save. */
export async function exportWorkoutToHealth(userId: string, workout: FinishedWorkout): Promise<void> {
  try {
    if (!healthExportAvailable()) return;
    // The permission belongs to the phone; a second account on it has not connected.
    if ((await getHealthConnectionStatus(userId)) !== 'granted') return;
    const adapter = getHealthAdapter();
    if (!adapter?.writeWorkout || !adapter.canWriteWorkouts?.()) return;
    const h = healthWorkoutFor(workout, Date.now());
    if (!h) return;
    await adapter.writeWorkout(h);
    track('health_export_saved', {});
  } catch (e) {
    console.warn('[health-export] not saved', e);
    track('health_export_failed', {});
  }
}
