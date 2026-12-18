/**
 * Opens the start-workout sheet from anywhere in the app (the dashboard's
 * "Custom" link). The tab layout owns the sheet and listens here.
 */
type Listener = () => void;
const listeners = new Set<Listener>();

export function onOpenStartSheet(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function openStartSheet(): void {
  listeners.forEach((fn) => fn());
}
