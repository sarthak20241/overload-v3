// Which main tab is on screen, set on the tap itself.
//
// The tab library shows a screen only when its own render is done, and on a
// busy phone that is up to a second after the tap. The main tabs stay built
// and laid out, so the app can show one at once: the tap names the tab here,
// each tab's wrapper (components/ui/TabScene.tsx) reads it, and the library
// catches up underneath. Once the tab has focus this hands back to the library.
//
// No React and no navigation import: tested in lib/tabShown.test.ts.

type Listener = () => void;

/** A tap that led nowhere lets go after this long. */
export const TAB_SHOWN_HOLD_MS = 4000;

let shown: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const built = new Set<string>();
const listeners = new Set<Listener>();

function set(next: string | null) {
  if (timer) { clearTimeout(timer); timer = null; }
  if (shown === next) return;
  shown = next;
  listeners.forEach((l) => l());
}

export function getShownTab(): string | null {
  return shown;
}

export function subscribeShownTab(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** A tab's wrapper is in the tree. Returns the call for when it leaves. */
export function tabSceneBuilt(name: string): () => void {
  built.add(name);
  return () => {
    built.delete(name);
    if (shown === name) set(null);
  };
}

/**
 * Show a tab now. False when the tab is not built yet: the screen on show
 * stays until the library has built the new one, so no empty page is seen.
 */
export function showTab(name: string): boolean {
  if (!built.has(name)) return false;
  set(name);
  timer = setTimeout(() => set(null), TAB_SHOWN_HOLD_MS);
  return true;
}

/** The library gave this tab focus. If it is the tab on show, hand back. */
export function tabFocused(name: string): void {
  if (shown === name) set(null);
}

/** A tab is seen when it is the one named here, or has focus when none is. */
export function sceneVisible(name: string, focused: boolean, shownTab: string | null): boolean {
  return shownTab ? shownTab === name : focused;
}

/** Tests only. */
export function resetTabShown(): void {
  set(null);
  built.clear();
  listeners.clear();
}
