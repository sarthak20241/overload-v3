// Which main tab is on screen, set on the tap itself.
//
// The tab library shows a screen only when its own render is done, and on a
// busy phone that is up to a second after the tap. The main tabs stay built
// and laid out, so the app can show one at once: the tap names the tab here,
// each tab's wrapper (components/ui/TabScene.tsx) slides it in, and the
// library catches up underneath.
//
// `target` is the tab on show: the tapped one, or else the one with focus.
// It is null when a screen that is no main tab has focus (nutrition, ...).
//
// No React, no navigation and no animation import: tested in
// lib/tabShown.test.ts. The slide itself is the `mover`, set by TabScene.

type Listener = () => void;

/** One change of the tab on show. `slide` false is a cut. */
export type TabMove = { from: string | null; to: string | null; slide: boolean; dir: 1 | -1 };
/** How long a switch took on this phone, for the `tab_switch` event. */
export type TabTiming = { from: string | null; to: string; built: boolean; focus_ms: number };

/** A tap that led nowhere lets go after this long. */
export const TAB_SHOWN_HOLD_MS = 4000;
/**
 * A tab that slid in counts as settled this long after the tap: the slide
 * (TabScene's TAB_SLIDE_MS, 240 ms) and a moment after it, when the tab
 * library's own switch lands. A tab's moving pictures (the dashboard body,
 * Drona's ring) start only then, so they never draw during the slide.
 */
export const TAB_SETTLE_MS = 400;
/** Left to right, as on the bar. A higher tab slides in from the right. */
export const TAB_ORDER = ['index', 'routines', 'history', 'analytics', 'profile'];

let target: string | null = 'index';
let focused: string | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
// The tab on show once its slide is over (null while one slides, or when no
// main tab is on show).
let settled: string | null = 'index';
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let tap: { from: string | null; to: string; built: boolean; at: number } | null = null;
let mover: ((move: TabMove) => void) | null = null;
let onTiming: ((timing: TabTiming) => void) | null = null;
let now: () => number = () => Date.now();
const built = new Set<string>();
const listeners = new Set<Listener>();

function move(to: string | null, slide: boolean) {
  if (timer) { clearTimeout(timer); timer = null; }
  if (target === to) return;
  const from = target;
  target = to;
  const dir = from && to && TAB_ORDER.indexOf(to) < TAB_ORDER.indexOf(from) ? -1 : 1;
  const slides = slide && !!from && !!to;
  mover?.({ from, to, slide: slides, dir });
  if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  if (slides) {
    settled = null;
    settleTimer = setTimeout(() => {
      settleTimer = null;
      settled = target;
      listeners.forEach((l) => l());
    }, TAB_SETTLE_MS);
  } else {
    settled = to;
  }
  listeners.forEach((l) => l());
}

export function getShownTab(): string | null {
  return target;
}

/** The tab on show once its slide is over; null during a slide. */
export function getSettledTab(): string | null {
  return settled;
}

export function subscribeShownTab(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The thing that moves the screens (TabScene sets it once). */
export function setTabMover(fn: ((move: TabMove) => void) | null): void {
  mover = fn;
}

/** Where switch timings go (the layout sets it once). */
export function setTabTimingSink(fn: ((timing: TabTiming) => void) | null): void {
  onTiming = fn;
}

/** A tab's wrapper is in the tree. Returns the call for when it leaves. */
export function tabSceneBuilt(name: string): () => void {
  built.add(name);
  return () => {
    built.delete(name);
    if (target === name) move(focused, false);
  };
}

/**
 * A tap on a tab. A built tab slides in now and this returns true. A tab that
 * is not built yet returns false: the screen on show stays until the library
 * has built the new one, so no empty page is seen.
 */
export function showTab(name: string): boolean {
  const isBuilt = built.has(name);
  // A tap on the open tab drops an earlier tap's record: that switch was
  // called off, and its start time must not time a later visit.
  tap = name !== focused ? { from: focused, to: name, built: isBuilt, at: now() } : null;
  if (!isBuilt) return false;
  move(name, true);
  timer = setTimeout(() => move(focused, false), TAB_SHOWN_HOLD_MS);
  return true;
}

/** The library gave this tab focus. */
export function tabFocused(name: string): void {
  focused = name;
  if (tap && tap.to === name) {
    onTiming?.({ from: tap.from, to: name, built: tap.built, focus_ms: Math.round(now() - tap.at) });
    tap = null;
  }
  if (target === name) {
    // The tapped tab arrived: nothing to move, the hold is over.
    if (timer) { clearTimeout(timer); timer = null; }
    return;
  }
  // A tab passed on the way to the tapped one (two quick taps): stay put.
  if (timer) return;
  // Focus that came from no tap (a link, Back, a tab not built at the tap).
  move(name, false);
}

/** This tab lost focus. With no tapped tab waiting, nothing is on show. */
export function tabBlurred(name: string): void {
  if (focused === name) focused = null;
  if (target === name && !timer) move(null, false);
}

/** Tests only. */
export function resetTabShown(clock?: () => number): void {
  if (timer) { clearTimeout(timer); timer = null; }
  if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
  target = 'index';
  settled = 'index';
  focused = null;
  tap = null;
  mover = null;
  onTiming = null;
  now = clock ?? (() => Date.now());
  built.clear();
  listeners.clear();
}
