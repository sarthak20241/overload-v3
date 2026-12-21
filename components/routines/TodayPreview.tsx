/**
 * The dashboard's session preview. It holds its own routine, so a tap on Start
 * redraws this drawer and not the whole dashboard first: that redraw kept the
 * drawer waiting after the tap (trace on a OnePlus, 2026-12-20). The dashboard
 * hears `onUpChange(true)` as the slide begins and `false` once it is down, and
 * keeps its popups and guides back in between. What can start by itself in the
 * moment before that asks `isOpen()`, true from the tap.
 *
 * `warm` is today's session. Its drawer is built once, below the screen, a
 * moment after the dashboard is there: the tap then only moves it.
 */
import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { RoutineDetailSheet, type RoutineDetailSheetHandle, type RoutineRaw } from '@/components/routines/RoutineDetailSheet';
import { createLateOpen } from '@/lib/lateOpen';
import type { SessionSwaps } from '@/lib/sessionSwaps';
import type { ActivityToday } from '@/lib/activityView';

export type TodayPreviewHandle = { open: (routine: RoutineRaw) => void; close: () => void; isOpen: () => boolean };

interface Props {
  warm: RoutineRaw | null;
  onClose: () => void;
  onStart: (routine: RoutineRaw, swaps: SessionSwaps) => void;
  onAskCoach: (routine: RoutineRaw) => void;
  onUpChange: (up: boolean) => void;
  /** Today's walks and runs, shown above Start; a tap closes the drawer first. */
  activityToday: ActivityToday | null;
  onActivityPress: () => void;
}

/** The dashboard draws itself first; building the drawer takes about 0.2 s. */
const WARM_AFTER_MS = 1500;

export const TodayPreview = memo(forwardRef<TodayPreviewHandle, Props>(function TodayPreview(props, ref) {
  const { warm } = props;
  const [routine, setRoutine] = useState<RoutineRaw | null>(null);
  const sheet = useRef<RoutineDetailSheetHandle>(null);
  const busy = useRef(false);
  // The newest handlers: a redraw of the dashboard must not redraw the drawer.
  const latest = useRef(props);
  latest.current = props;

  const [settled, setSettled] = useState(false);
  const hasWarm = !!warm;
  useEffect(() => {
    if (!hasWarm) return;
    const timer = setTimeout(() => setSettled(true), WARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [hasWarm]);
  const kept = settled ? warm : null;
  const keptRef = useRef(kept);
  keptRef.current = kept;

  const late = useRef(createLateOpen(() => {
    sheet.current?.undoBegin();
    busy.current = false;
    latest.current.onUpChange(false);
  })).current;
  const close = useRef(() => late.close(() => setRoutine(null))).current;

  useImperativeHandle(ref, () => ({
    open: (r) => {
      busy.current = true;
      // The slide first, then the redraw, in a task of its own: the sheet takes
      // taps before it.
      const begun = r.id === keptRef.current?.id && !!sheet.current?.begin(r.id);
      late.open(begun, () => setRoutine(r));
    },
    close,
    isOpen: () => busy.current,
  }), []);

  return useMemo(() => {
    const shown = routine ?? kept;
    return (
      <RoutineDetailSheet
        ref={sheet}
        routine={routine}
        warm={kept}
        onClose={() => { latest.current.onClose(); close(); }}
        onStartWorkout={(swaps) => {
          setRoutine(null);
          if (routine) latest.current.onStart(routine, swaps);
        }}
        onAskCoach={shown ? () => latest.current.onAskCoach(shown) : undefined}
        onUpChange={(up) => { if (!up) busy.current = false; latest.current.onUpChange(up); }}
        allowSwap
        activityToday={latest.current.activityToday}
        onActivityPress={() => { latest.current.onClose(); close(); latest.current.onActivityPress(); }}
      />
    );
    // The line's text, not the object: a dashboard redraw makes a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routine, kept, props.activityToday?.text]);
}));
