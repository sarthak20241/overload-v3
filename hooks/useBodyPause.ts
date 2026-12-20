/**
 * A drawer calls `useBodyPause(open)`: the dashboard's spinning body stands
 * still while it is up (lib/bodyPause says why). Put it in every drawer that
 * can open over the dashboard.
 */
import { useEffect } from 'react';
import { makeMutable } from 'react-native-reanimated';
import { createPauseCount } from '@/lib/bodyPause';

/** True while a drawer is up. Read on the UI thread by BodyHologram. */
export const bodyPaused = makeMutable(false);

const count = createPauseCount((paused) => { bodyPaused.value = paused; });

export function useBodyPause(open: boolean) {
  useEffect(() => (open ? count.up() : undefined), [open]);
}
