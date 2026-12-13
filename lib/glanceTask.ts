/**
 * Android only: the presses on the widgets and the live card that still wait (modules/glance
 * JsRunner.kt). Runs for every press, also with the app open: while a task runs, Android
 * keeps the app's timers going behind other apps and on the lock screen.
 */
import { glanceTaskDone } from '@/lib/glance';
import { glanceHost } from '@/lib/glanceHosts';
import { runFoodAlone } from '@/lib/foodPresses';
import { runCardAlone } from '@/lib/workoutAlone';

export async function glanceTask({ run }: { run: string }): Promise<void> {
  const all = await Promise.allSettled([
    (glanceHost('workout') ?? runCardAlone)(),
    (glanceHost('food') ?? runFoodAlone)(),
  ]);
  for (const r of all) if (r.status === 'rejected') console.warn('[glance] press failed', r.reason);
  // React Native's own "done" has no module behind it in the new architecture (0.81).
  glanceTaskDone(run);
}
