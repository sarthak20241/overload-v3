/**
 * Opening a drawer that is kept built (hooks/useNativeSheet `warm`): the slide
 * starts in the tap, and React hears "open" one task later, so the redraw does
 * not hold the slide. A close can land between the two, for example a quick tap
 * on the dim. Told to React then, it did nothing, and the open after it left the
 * drawer up. So a close in that gap takes the open back and calls `undo`.
 */
export type LateOpen = {
  /** `begun`: the slide has started already. `run` tells React it is open. */
  open: (begun: boolean, run: () => void) => void;
  /** `run` tells React it is closed. */
  close: (run: () => void) => void;
};

export function createLateOpen(
  undo: () => void,
  later: (fn: () => void) => unknown = (fn) => setTimeout(fn, 0),
  cancel: (handle: any) => void = clearTimeout,
): LateOpen {
  let waits = false;
  let timer: unknown;
  return {
    open(begun, run) {
      // A second tap before the task: only this open counts.
      if (waits) { waits = false; cancel(timer); }
      if (!begun) { run(); return; }
      waits = true;
      timer = later(() => { waits = false; run(); });
    },
    close(run) {
      if (!waits) { run(); return; }
      waits = false;
      cancel(timer);
      undo();
    },
  };
}
