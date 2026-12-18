/**
 * Who does a press on a widget or on the live card, on Android. With the app's screens
 * alive it is the part at the root (WorkoutGlance, FoodGlance), which signs up here.
 * Else lib/glanceTask.ts does it alone.
 */
type Kind = 'workout' | 'food';
const hosts: Partial<Record<Kind, () => Promise<void>>> = {};

export function hostGlance(kind: Kind, run: () => Promise<void>): () => void {
  hosts[kind] = run;
  return () => { if (hosts[kind] === run) delete hosts[kind]; };
}

export const glanceHost = (kind: Kind) => hosts[kind];
