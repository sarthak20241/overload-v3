/**
 * On a fresh store install, runs the newest update before the user sees
 * anything (rules and why: lib/firstOpenUpdate.ts).
 *
 * Renders nothing while it checks, so the native splash stays up: the app
 * looks the way it always does while launching, just up to a few seconds
 * longer on a first open. It sits outside everything else, so a reload
 * happens before Clerk, sync or onboarding have started.
 *
 * It can never keep the app closed: the check settles by FIRST_OPEN_CAP_MS,
 * and a backstop opens the app shortly after that even if storage or a
 * reload hangs.
 *
 * A download that lands after the cap reloads the welcome screen instead, as
 * long as nobody has tapped there yet: useLateUpdateWindow, used by
 * app/onboarding.tsx.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import {
  createLateReload,
  FIRST_OPEN_CAP_MS,
  type FirstOpenState,
  nextState,
  parseState,
  runFirstOpenUpdate,
  shouldCheckOnOpen,
} from '@/lib/firstOpenUpdate';
import { track } from '@/lib/analytics';
import { SPLASH_NAVY } from '@/constants/theme';

const STATE_KEY = 'first_open_update_v1';
const BACKSTOP_MS = FIRST_OPEN_CAP_MS + 2000;

const env = {
  isEnabled: Updates.isEnabled,
  isEmbeddedLaunch: Updates.isEmbeddedLaunch,
  isDev: __DEV__,
};

// Decided once at module load: a dev build or an update already running
// never renders the gate at all, not even for one frame.
const mayCheck = shouldCheckOnOpen(env, { done: false, tries: 0 });

async function saveState(state: FirstOpenState): Promise<void> {
  try {
    await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {}
}

// The launch screen's colour, so the reload looks like the app opening.
const RELOAD_SCREEN = { backgroundColor: SPLASH_NAVY, spinner: { enabled: false }, fade: true };

let gateStartedAt = 0;
let gateState: FirstOpenState = parseState(null);

const lateReload = createLateReload({
  // Not saveState: that one swallows a failed write, and this reload must not
  // happen without it.
  beforeReload: () => AsyncStorage.setItem(STATE_KEY, JSON.stringify(nextState(gateState, 'reloading'))),
  reload: () => Updates.reloadAsync({ reloadScreenOptions: RELOAD_SCREEN }),
  report: (outcome) => track('first_open_update_late', { outcome, ms: Date.now() - gateStartedAt }),
});

if (mayCheck) {
  lateReload.setActive(AppState.currentState !== 'background');
  AppState.addEventListener('change', (next) => lateReload.setActive(next === 'active'));
}

/**
 * The welcome screen calls this: `untouched` while it waits for its first
 * tap. A late update may reload the app only then. Returns the function to
 * call the moment a finger lands on a button, before the tap has done
 * anything.
 */
export function useLateUpdateWindow(untouched: boolean): () => void {
  useEffect(() => {
    if (!untouched) return;
    lateReload.openWindow();
    // Left the screen, by a tap or any other way.
    return lateReload.closeWindow;
  }, [untouched]);
  return lateReload.closeWindow;
}

export function FirstOpenUpdateGate({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(!mayCheck);

  useEffect(() => {
    if (open) return;
    let cancelled = false;
    const startedAt = Date.now();
    gateStartedAt = startedAt;
    // Flip `cancelled` here, not only in the cleanup: the cleanup runs after
    // React re-renders, and a step that lands in between must not go on.
    const backstop = setTimeout(() => {
      cancelled = true;
      setOpen(true);
    }, BACKSTOP_MS);
    (async () => {
      let state: FirstOpenState;
      try {
        state = parseState(await AsyncStorage.getItem(STATE_KEY));
      } catch {
        state = parseState(null);
      }
      // The backstop may have opened the app while storage was slow.
      if (cancelled) return;
      if (!shouldCheckOnOpen(env, state)) {
        setOpen(true);
        return;
      }
      gateState = state;
      const t0 = Date.now();
      const outcome = await runFirstOpenUpdate({
        check: () => Updates.checkForUpdateAsync(),
        fetch: () => Updates.fetchUpdateAsync(),
        // Saved before the reload, as nothing runs after one. If the reload
        // fails, the downloaded update still runs on the next cold start.
        beforeReload: () => saveState(nextState(state, 'reloading')),
        reload: () => Updates.reloadAsync(),
        isCancelled: () => cancelled,
        onLate: lateReload.landed,
        // The cap counts from the gate's start, storage read included, so a
        // reload always begins well before the backstop can open the app.
        capMs: Math.max(0, FIRST_OPEN_CAP_MS - (Date.now() - startedAt)),
      });
      track('first_open_update', { outcome, ms: Date.now() - t0, try: state.tries + 1 });
      // Reloading: stay closed, the new code takes over in a moment. If the
      // reload fails instead, the backstop opens the built-in code.
      if (outcome === 'reloading') return;
      await saveState(nextState(state, outcome));
      if (!cancelled) setOpen(true);
    })().catch(() => {
      if (!cancelled) setOpen(true);
    });
    return () => {
      cancelled = true;
      clearTimeout(backstop);
    };
  }, [open]);

  return open ? <>{children}</> : null;
}
