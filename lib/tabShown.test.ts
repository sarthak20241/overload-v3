import { assertEquals } from 'jsr:@std/assert';
import { FakeTime } from 'jsr:@std/testing/time';
import {
  getShownTab, resetTabShown, sceneVisible, showTab, subscribeShownTab,
  tabFocused, tabSceneBuilt, TAB_SHOWN_HOLD_MS,
} from './tabShown.ts';

Deno.test('a built tab is shown on the tap, before it has focus', () => {
  resetTabShown();
  tabSceneBuilt('index');
  tabSceneBuilt('history');
  let calls = 0;
  subscribeShownTab(() => { calls += 1; });
  using _time = new FakeTime();
  assertEquals(showTab('history'), true);
  assertEquals(calls, 1);
  // History is seen, the dashboard (still the focused one) is not.
  assertEquals(sceneVisible('history', false, getShownTab()), true);
  assertEquals(sceneVisible('index', true, getShownTab()), false);
  resetTabShown();
});

Deno.test('a tab that is not built yet keeps the old screen up', () => {
  resetTabShown();
  tabSceneBuilt('index');
  assertEquals(showTab('analytics'), false);
  assertEquals(getShownTab(), null);
  assertEquals(sceneVisible('index', true, getShownTab()), true);
});

Deno.test('focus on the shown tab hands back to the library', () => {
  resetTabShown();
  tabSceneBuilt('index');
  tabSceneBuilt('history');
  using _time = new FakeTime();
  showTab('history');
  tabFocused('history');
  assertEquals(getShownTab(), null);
  assertEquals(sceneVisible('history', true, null), true);
  assertEquals(sceneVisible('index', false, null), false);
});

Deno.test('two quick taps: focus on the first tab does not pull the screen back', () => {
  resetTabShown();
  for (const t of ['index', 'routines', 'history']) tabSceneBuilt(t);
  using _time = new FakeTime();
  showTab('routines');
  showTab('history');
  tabFocused('routines');
  assertEquals(getShownTab(), 'history');
  tabFocused('history');
  assertEquals(getShownTab(), null);
});

Deno.test('a tap that led nowhere lets go by itself', () => {
  resetTabShown();
  tabSceneBuilt('index');
  tabSceneBuilt('history');
  using time = new FakeTime();
  showTab('history');
  time.tick(TAB_SHOWN_HOLD_MS - 1);
  assertEquals(getShownTab(), 'history');
  time.tick(1);
  assertEquals(getShownTab(), null);
});

Deno.test('a shown tab that leaves the tree is let go', () => {
  resetTabShown();
  const gone = tabSceneBuilt('history');
  using _time = new FakeTime();
  showTab('history');
  gone();
  assertEquals(getShownTab(), null);
  assertEquals(showTab('history'), false);
});
