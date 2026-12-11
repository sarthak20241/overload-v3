import { assertEquals } from 'jsr:@std/assert';
import { FakeTime } from 'jsr:@std/testing/time';
import {
  getSettledTab, getShownTab, resetTabShown, setTabMover, setTabTimingSink, showTab, tabBlurred,
  tabFocused, tabSceneBuilt, TAB_SETTLE_MS, TAB_SHOWN_HOLD_MS, type TabMove, type TabTiming,
} from './tabShown.ts';

// The dashboard open with focus, and these tabs built.
function start(builtTabs: string[]): TabMove[] {
  resetTabShown();
  const moves: TabMove[] = [];
  setTabMover((m) => moves.push(m));
  for (const t of builtTabs) tabSceneBuilt(t);
  tabFocused('index');
  return moves;
}
// What the library does when a tab switch lands: blur, then focus.
function land(from: string, to: string) {
  tabBlurred(from);
  tabFocused(to);
}

Deno.test('a built tab slides in on the tap, before it has focus', () => {
  const moves = start(['index', 'history']);
  using _time = new FakeTime();
  assertEquals(showTab('history'), true);
  assertEquals(getShownTab(), 'history');
  assertEquals(moves, [{ from: 'index', to: 'history', slide: true, dir: 1 }]);
  // The library lands later: nothing moves again.
  land('index', 'history');
  assertEquals(moves.length, 1);
  assertEquals(getShownTab(), 'history');
});

Deno.test('a tab to the left slides in from the left', () => {
  const moves = start(['index', 'history']);
  using _time = new FakeTime();
  showTab('history');
  land('index', 'history');
  showTab('index');
  assertEquals(moves[1], { from: 'history', to: 'index', slide: true, dir: -1 });
});

Deno.test('a tab that is not built yet keeps the old screen up, then cuts', () => {
  const moves = start(['index']);
  assertEquals(showTab('analytics'), false);
  assertEquals(getShownTab(), 'index');
  assertEquals(moves, []);
  // The library builds it and gives it focus.
  tabSceneBuilt('analytics');
  land('index', 'analytics');
  assertEquals(getShownTab(), 'analytics');
  assertEquals(moves.at(-1), { from: null, to: 'analytics', slide: false, dir: 1 });
});

Deno.test('two quick taps: focus on the first tab does not pull the screen back', () => {
  const moves = start(['index', 'routines', 'history']);
  using _time = new FakeTime();
  showTab('routines');
  showTab('history');
  land('index', 'routines');
  assertEquals(getShownTab(), 'history');
  land('routines', 'history');
  assertEquals(getShownTab(), 'history');
  assertEquals(moves.map((m) => m.to), ['routines', 'history']);
});

Deno.test('a tap that led nowhere goes back to the focused tab by itself', () => {
  const moves = start(['index', 'history']);
  using time = new FakeTime();
  showTab('history');
  time.tick(TAB_SHOWN_HOLD_MS - 1);
  assertEquals(getShownTab(), 'history');
  time.tick(1);
  assertEquals(getShownTab(), 'index');
  assertEquals(moves.at(-1), { from: 'history', to: 'index', slide: false, dir: -1 });
});

Deno.test('a screen that is no main tab: nothing is on show, and the way back is a cut', () => {
  const moves = start(['index']);
  tabBlurred('index'); // nutrition has focus now
  assertEquals(getShownTab(), null);
  tabFocused('index');
  assertEquals(getShownTab(), 'index');
  assertEquals(moves.map((m) => m.slide), [false, false]);
});

Deno.test('a tap on the tab already open moves nothing', () => {
  const moves = start(['index']);
  using time = new FakeTime();
  assertEquals(showTab('index'), true);
  assertEquals(moves, []);
  time.tick(TAB_SHOWN_HOLD_MS);
  assertEquals(getShownTab(), 'index');
});

Deno.test('a shown tab that leaves the tree is let go', () => {
  resetTabShown();
  tabSceneBuilt('index');
  tabFocused('index');
  const gone = tabSceneBuilt('history');
  using _time = new FakeTime();
  showTab('history');
  gone();
  assertEquals(getShownTab(), 'index');
  assertEquals(showTab('history'), false);
});

Deno.test('the time from the tap to focus is reported once per switch', () => {
  let clock = 1000;
  resetTabShown(() => clock);
  const timings: TabTiming[] = [];
  setTabTimingSink((t) => timings.push(t));
  tabSceneBuilt('index');
  tabSceneBuilt('history');
  tabFocused('index');
  using _time = new FakeTime();
  showTab('history');
  clock += 640;
  land('index', 'history');
  assertEquals(timings, [{ from: 'index', to: 'history', built: true, focus_ms: 640 }]);
  // A tap on the open tab, and focus with no tap, report nothing.
  showTab('history');
  land('history', 'index');
  assertEquals(timings.length, 1);
  // An unbuilt tab is reported as such.
  showTab('analytics');
  clock += 900;
  tabSceneBuilt('analytics');
  land('index', 'analytics');
  assertEquals(timings[1], { from: 'index', to: 'analytics', built: false, focus_ms: 900 });
});

Deno.test('a switch called off by a tap back on the open tab is not timed later', () => {
  let t = 0;
  resetTabShown(() => t);
  const sent: TabTiming[] = [];
  setTabTimingSink((timing) => sent.push(timing));
  tabSceneBuilt('index'); tabSceneBuilt('history');
  tabFocused('index');
  showTab('history');
  t = 100;
  showTab('index');
  t = 60000;
  tabBlurred('index');
  tabFocused('history');
  assertEquals(sent, []);
  resetTabShown();
});

Deno.test('a tab that slides in settles only after the slide; the one it left stops at the tap', () => {
  start(['index', 'history']);
  using time = new FakeTime();
  assertEquals(getSettledTab(), 'index');
  showTab('history');
  assertEquals(getSettledTab(), null);
  land('index', 'history');
  time.tick(TAB_SETTLE_MS - 1);
  assertEquals(getSettledTab(), null);
  time.tick(1);
  assertEquals(getSettledTab(), 'history');
});

Deno.test('two quick taps settle on the last tab only', () => {
  start(['index', 'routines', 'history']);
  using time = new FakeTime();
  showTab('routines');
  time.tick(TAB_SETTLE_MS / 2);
  showTab('history');
  time.tick(TAB_SETTLE_MS - 1);
  assertEquals(getSettledTab(), null);
  time.tick(1);
  assertEquals(getSettledTab(), 'history');
});

Deno.test('a cut settles at once, and no main tab on show settles nothing', () => {
  start(['index']);
  tabBlurred('index'); // nutrition has focus now
  assertEquals(getSettledTab(), null);
  tabFocused('index');
  assertEquals(getSettledTab(), 'index');
});
