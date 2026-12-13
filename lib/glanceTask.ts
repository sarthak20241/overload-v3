/**
 * Android only: the presses on the widgets and the live card that still wait (modules/glance
 * JsRunner.kt). Runs for every press, also with the app open: while a task runs, Android
 * keeps the app's timers going behind other apps and on the lock screen.
 */
import { glanceHost } from '@/lib/glanceHosts';
import { runFoodAlone } from '@/lib/foodPresses';
import { runCardAlone } from '@/lib/workoutAlone';

export async function glanceTask(): Promise<void> {
  const all = await Promise.allSettled([
    (glanceHost('workout') ?? runCardAlone)(),
    (glanceHost('food') ?? runFoodAlone)(),
  ]);
  for (const r of all) if (r.status === 'rejected') console.warn('[glance] press failed', r.reason);
}
