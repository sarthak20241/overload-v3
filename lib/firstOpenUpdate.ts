/**
 * First open from the store: get the newest update before the user sees
 * anything.
 *
 * A fresh install runs the JS built into the binary. expo-updates downloads
 * any newer update in the background and only runs it from the NEXT open, so
 * someone who signs up on their first open goes through whatever sign-up the
 * binary shipped with, however old. On 2026-11-02 a fresh Play install of
 * 1.0.3 signed up through the Oct 27 flow and never got phase 1 built.
 *
 * So while the app runs its built-in code, and only for its first few opens,
 * components/FirstOpenUpdateGate.tsx keeps the splash up, asks for an update,
 * and reloads into it. It waits at most FIRST_OPEN_CAP_MS. Past the cap it
 * opens the built-in code. Offline, the check fails fast and the app opens at
 * once.
 *
 * Five seconds is too short for many phones: in the 30 days to 2026-12-12 the
 * old code opened for 89 of 185 new people. So the download goes on, and if
 * it lands while the welcome screen still waits for its first tap, the app
 * reloads there (createLateReload). After the first tap it never reloads
 * under the user: the update runs on the next open, as before. Half of the
 * people who hit the cap stayed 8 seconds or more on that screen.
 *
 * Pure: no React Native imports, so the rules run under Deno
 * (lib/firstOpenUpdate.test.ts).
 */

/** Longest the splash waits for an update on a first open. */
export const FIRST_OPEN_CAP_MS = 5000;

/** Opens that may wait before we stop trying (offline or slow each time). */
export const FIRST_OPEN_MAX_TRIES = 3;

export type FirstOpenState = { done: boolean; tries: number };

export const FRESH_STATE: FirstOpenState = { done: false, tries: 0 };

export type FirstOpenOutcome =
  | 'reloading' // a newer update is downloaded and the app is reloading into it
  | 'up_to_date' // the server has nothing newer than the built-in code
  | 'timed_out' // no answer inside the cap: opened the built-in code
  | 'failed'; // the check, download or reload threw: opened the built-in code

export type UpdatesEnv = {
  /** Updates.isEnabled: false in Expo Go and dev clients without updates. */
  isEnabled: boolean;
  /** Updates.isEmbeddedLaunch: true while running the binary's own JS. */
  isEmbeddedLaunch: boolean;
  /** __DEV__: a Metro bundle, nothing to update. */
  isDev: boolean;
};

/** Wait for an update on this open? Only on the binary's own code, and only
 *  until one check has come back or the tries are used up. */
export function shouldCheckOnOpen(env: UpdatesEnv, state: FirstOpenState): boolean {
  if (env.isDev || !env.isEnabled || !env.isEmbeddedLaunch) return false;
  return !state.done && state.tries < FIRST_OPEN_MAX_TRIES;
}

/** What to store after this open. A real answer ends it for good; a timeout
 *  or failure spends a try, so the next open may wait again. */
export function nextState(state: FirstOpenState, outcome: FirstOpenOutcome): FirstOpenState {
  if (outcome === 'reloading' || outcome === 'up_to_date') return { done: true, tries: state.tries + 1 };
  return { done: false, tries: state.tries + 1 };
}

/** Stored state, read defensively: anything unreadable counts as fresh. */
export function parseState(raw: string | null): FirstOpenState {
  if (!raw) return FRESH_STATE;
  try {
    const v = JSON.parse(raw) as Partial<FirstOpenState>;
    return {
      done: v.done === true,
      tries: typeof v.tries === 'number' && Number.isFinite(v.tries) ? Math.max(0, Math.floor(v.tries)) : 0,
    };
  } catch {
    return FRESH_STATE;
  }
}

export type FirstOpenSteps = {
  /** Updates.checkForUpdateAsync */
  check: () => Promise<{ isAvailable: boolean }>;
  /** Updates.fetchUpdateAsync. A failed download comes back as isNew false
   *  WITHOUT isRollBackToEmbedded, not as a throw. */
  fetch: () => Promise<{ isNew: boolean; isRollBackToEmbedded?: boolean }>;
  /** Saves the state before a reload, so the new code never waits again. */
  beforeReload: () => Promise<void>;
  /** Updates.reloadAsync */
  reload: () => Promise<void>;
  /** True once the app has opened some other way (the gate's backstop).
   *  Nothing reloads here after that. With onLate the download goes on, and
   *  onLate decides. */
  isCancelled?: () => boolean;
  /** The newer update finished downloading after the cap, with the app open. */
  onLate?: () => void;
  capMs?: number;
};

/**
 * Check, download, reload, all inside the cap. Resolves with the outcome as
 * soon as it is known, and by the cap at the latest. A download that lands
 * after the cap never reloads here: the app is open by then. It goes to
 * onLate, which knows if a reload is still safe.
 */
export function runFirstOpenUpdate(steps: FirstOpenSteps): Promise<FirstOpenOutcome> {
  const capMs = steps.capMs ?? FIRST_OPEN_CAP_MS;
  return new Promise((resolve) => {
    let settled = false;
    const settle = (outcome: FirstOpenOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const timer = setTimeout(() => settle('timed_out'), capMs);
    const stopped = () => {
      if (!settled && steps.isCancelled?.()) settle('timed_out');
      return settled;
    };

    (async () => {
      if (stopped()) return;
      const { isAvailable } = await steps.check();
      // Past the cap the download still runs when someone waits for it.
      if (stopped() && !steps.onLate) return;
      if (!isAvailable) return settle('up_to_date');
      const { isNew, isRollBackToEmbedded } = await steps.fetch();
      if (stopped()) {
        if (isNew) steps.onLate?.();
        return;
      }
      // A rollback to the built-in code is what is already running. Anything
      // else that is not new is a failed download: keep the retries.
      if (!isNew) return settle(isRollBackToEmbedded ? 'up_to_date' : 'failed');
      await steps.beforeReload();
      if (stopped()) return;
      // Settle first: reloadAsync tears the JS down and may never resolve.
      settle('reloading');
      await steps.reload();
    })().catch(() => {
      // A reload that throws leaves us on the built-in code, already open or
      // about to be. Report it only if nothing has settled yet.
      settle('failed');
    });
  });
}

export type LateOutcome =
  | 'reloading' // reloading into the update, on the untouched welcome screen
  | 'too_late' // the person had already tapped: the update waits for the next open
  | 'failed'; // the save threw, or the reload did (then it follows 'reloading'): the app stays as it is

export type LateReload = {
  /** The update is downloaded and ready to run. */
  landed: () => void;
  /** The welcome screen is up and nobody has tapped yet. */
  openWindow: () => void;
  /** The first tap. For good: after it there are answers to lose. */
  closeWindow: () => void;
  /** Is the app in the foreground? */
  setActive: (active: boolean) => void;
};

/**
 * Reloads into a late update at most once, and only while the welcome screen
 * is open, in the foreground and untouched. The state is saved before the
 * reload, and the window is checked again after the save: a tap that lands in
 * between wins.
 */
export function createLateReload(steps: {
  beforeReload: () => Promise<void>;
  reload: () => Promise<void>;
  report: (outcome: LateOutcome) => void;
}): LateReload {
  let ready = false;
  let tapped = false;
  let windowOpen = false;
  let active = true;
  let saving = false;
  let done = false;

  const finish = (outcome: LateOutcome) => {
    done = true;
    steps.report(outcome);
  };

  const tryReload = () => {
    if (!ready || done || saving) return;
    if (tapped) return finish('too_late');
    if (!windowOpen || !active) return;
    saving = true;
    (async () => {
      try {
        await steps.beforeReload();
      } catch {
        // Unsaved, a bad update could reload here on every open. Stay put.
        return finish('failed');
      } finally {
        saving = false;
      }
      if (tapped || !windowOpen || !active) return tryReload();
      finish('reloading');
      await steps.reload();
    })().catch(() => steps.report('failed'));
  };

  return {
    landed: () => {
      ready = true;
      tryReload();
    },
    openWindow: () => {
      windowOpen = true;
      tryReload();
    },
    closeWindow: () => {
      tapped = true;
      windowOpen = false;
      tryReload();
    },
    setActive: (a) => {
      active = a;
      tryReload();
    },
  };
}
