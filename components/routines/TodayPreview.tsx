/**
 * The dashboard's session preview. It holds its own routine, so a tap on Start
 * redraws this drawer and not the whole dashboard first: that redraw kept the
 * drawer waiting after the tap (trace on a OnePlus, 2026-12-20). The dashboard
 * hears `onUpChange(true)` as the slide begins and `false` once it is down, and
 * keeps its popups and guides back in between.
 */
import { forwardRef, useImperativeHandle, useState } from 'react';
import { RoutineDetailSheet, type RoutineRaw } from '@/components/routines/RoutineDetailSheet';
import type { SessionSwaps } from '@/lib/sessionSwaps';

export type TodayPreviewHandle = { open: (routine: RoutineRaw) => void; close: () => void };

export const TodayPreview = forwardRef<TodayPreviewHandle, {
  onClose: () => void;
  onStart: (routine: RoutineRaw, swaps: SessionSwaps) => void;
  onAskCoach: (routine: RoutineRaw) => void;
  onUpChange: (up: boolean) => void;
}>(function TodayPreview({ onClose, onStart, onAskCoach, onUpChange }, ref) {
  const [routine, setRoutine] = useState<RoutineRaw | null>(null);
  useImperativeHandle(ref, () => ({ open: setRoutine, close: () => setRoutine(null) }), []);
  return (
    <RoutineDetailSheet
      routine={routine}
      onClose={() => { onClose(); setRoutine(null); }}
      onStartWorkout={(swaps) => {
        setRoutine(null);
        if (routine) onStart(routine, swaps);
      }}
      onAskCoach={routine ? () => onAskCoach(routine) : undefined}
      onUpChange={onUpChange}
      allowSwap
    />
  );
});
