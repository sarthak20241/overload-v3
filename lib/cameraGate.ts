/**
 * May a photo be taken right now?
 *
 * On iPhone, asking for a photo while the camera is connected but not running
 * raises a native exception that JavaScript cannot catch, so the app closes.
 * That window opens each time a camera view is mounted (a second angle, for
 * example), comes back from the background, or changes lens. The gate follows
 * the camera's own events, and a tap in that window waits for it.
 *
 * One gate per screen; components/ui/GatedCamera feeds it.
 * No imports, so Deno can test it directly: deno test lib/cameraGate.test.ts
 */

/** How long a tap waits for the camera before it gives up. */
export const CAMERA_WAIT_MS = 4000;

export interface CameraGate {
  /** The camera view is asked to run, or to rest. */
  setActive(active: boolean): void;
  /** The view is gone: the next one starts from nothing. */
  reset(): void;
  /** Another lens: closed until it is connected. A running camera keeps running. */
  reconnecting(): void;
  configured(): void;
  started(): void;
  stopped(): void;
  interrupted(yes: boolean): void;
  isReady(): boolean;
  /** True once ready; false when it is not ready in time. */
  whenReady(ms?: number): Promise<boolean>;
}

/** `needsStart`: wait for the "started" event too. iPhone only: Android does
 *  not send it when the camera was still open from the view before, and there a
 *  photo asked for too early is an ordinary error. */
export function createCameraGate(needsStart: boolean): CameraGate {
  let active = false;
  let isConfigured = false;
  let isStarted = false;
  let isInterrupted = false;
  const waiting = new Set<() => void>();

  const isReady = () => active && isConfigured && (!needsStart || (isStarted && !isInterrupted));
  const settle = () => { if (isReady()) [...waiting].forEach((go) => go()); };

  return {
    setActive(next) {
      active = next;
      // The stop is on its way: only a new start counts from here.
      if (!next) isStarted = false;
      settle();
    },
    reset() {
      active = false;
      isConfigured = false;
      isStarted = false;
      isInterrupted = false;
    },
    reconnecting() { isConfigured = false; },
    configured() { isConfigured = true; settle(); },
    // A camera that starts is not interrupted any more.
    started() { isStarted = true; isInterrupted = false; settle(); },
    stopped() { isStarted = false; },
    interrupted(yes) { isInterrupted = yes; settle(); },
    isReady,
    whenReady(ms = CAMERA_WAIT_MS) {
      if (isReady()) return Promise.resolve(true);
      return new Promise((resolve) => {
        const done = (ok: boolean) => { clearTimeout(timer); waiting.delete(go); resolve(ok); };
        const go = () => done(true);
        const timer = setTimeout(() => done(false), ms);
        waiting.add(go);
      });
    },
  };
}
