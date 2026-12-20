/**
 * The dashboard's session preview. It holds its own routine, so a tap on Start
 * redraws this drawer and not the whole dashboard first: that redraw kept the
 * drawer waiting after the tap (trace on a OnePlus, 2026-12-20). The dashboard
 * hears `onUpChange(true)` as the slide begins and `false` once it is down, and
 * keeps its popups and guides back in between. What can start by itself in the
 * moment before that asks `isOpen()`, true from the tap.
 */
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { RoutineDetailSheet, type RoutineRaw } from '@/components/routines/RoutineDetailSheet';
import type { SessionSwaps } from '@/lib/sessionSwaps';

export type TodayPreviewHandle = { open: (routine: RoutineRaw) => void; close: () => void; isOpen: () => boolean };

export const TodayPreview = forwardRef<TodayPreviewHandle, {
  onClose: () => void;
  onStart: (routine: RoutineRaw, swaps: SessionSwaps) => void;
  onAskCoach: (routine: RoutineRaw) => void;
  onUpChange: (up: boolean) => void;
}>(function TodayPreview({ onClose, onStart, onAskCoach, onUpChange }, ref) {
  const [routine, setRoutine] = useState<RoutineRaw | null>(null);
  const busy = useRef(false);
  useImperativeHandle(ref, () => ({
    open: (r) => { busy.current = true; setRoutine(r); },
    close: () => setRoutine(null),
    isOpen: () => busy.current,
  }), []);
  return (
    <RoutineDetailSheet
      routine={routine}
      onClose={() => { onClose(); setRoutine(null); }}
      onStartWorkout={(swaps) => {
        setRoutine(null);
        if (routine) onStart(routine, swaps);
      }}
      onAskCoach={routine ? () => onAskCoach(routine) : undefined}
      onUpChange={(up) => { if (!up) busy.current = false; onUpChange(up); }}
      allowSwap
    />
  );
});
