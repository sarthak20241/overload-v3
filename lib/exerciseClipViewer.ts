/**
 * Which exercise the big clip view is showing. One view for the whole app
 * (components/exercises/ExerciseClipViewer.tsx, mounted once at the root), so a
 * row in any screen or a clip in Drona's reply opens it with one call and no
 * screen carries its own sheet. Pure store: no React Native.
 */
export type ClipSubject = {
  /**
   * The form clip, or null for an exercise we have no clip for (a custom one,
   * or one Drona invented): the view then shows the name, the cue and the
   * YouTube / Google links only.
   */
  clipId: string | null;
  name: string;
  /** Catalog id when the caller has one; the how-to steps are read by it. */
  exerciseId?: string | null;
  muscleGroup?: string | null;
  /** Where it was opened, for analytics. */
  from?: 'library' | 'today' | 'workout' | 'chat' | 'picker' | 'plan' | 'swap' | 'warmup';
  /** The coach's tip for this exercise in this session, shown above the steps. */
  cue?: string | null;
};

let current: ClipSubject | null = null;
const listeners = new Set<() => void>();

export function openExerciseClip(subject: ClipSubject): void {
  current = subject;
  listeners.forEach((l) => l());
}

export function closeExerciseClip(): void {
  if (!current) return;
  current = null;
  listeners.forEach((l) => l());
}

export function subscribeExerciseClip(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentExerciseClip(): ClipSubject | null {
  return current;
}
