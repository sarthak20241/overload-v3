// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/widgetLinks.test-import-map.json lib/widgetLinks.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { redirectSystemPath } from '../app/+native-intent.tsx';
import { openedFromLiveCard } from './widgetLinks.ts';
import { workoutCardStore } from './workoutCardStore.ts';

const LIVE = 'overload:///(app)?today=live';

Deno.test('a tap on the live card: an open workout screen stays (no path, so expo-router goes nowhere)', () => {
  assertEquals(redirectSystemPath({ path: LIVE, initial: false }), LIVE);
  workoutCardStore.setHandler(() => {});
  assertEquals(redirectSystemPath({ path: LIVE, initial: false }), '');
  assertEquals(redirectSystemPath({ path: LIVE, initial: true }), LIVE);
  for (const other of ['overload:///nutrition?focus=ai', 'overload:///(app)?today=start', 'overload:///x?note=today=live', 'overload:///(app)?today=lively']) {
    assertEquals(redirectSystemPath({ path: other, initial: false }), other);
  }
  workoutCardStore.setHandler(null);
});

Deno.test('the app knows when the live card opened it', () => {
  const g = globalThis as { openedBy?: string };
  assertEquals(openedFromLiveCard(), false);
  g.openedBy = LIVE;
  assertEquals(openedFromLiveCard(), true);
  delete g.openedBy;
});

Deno.test('the rest clock: saved, and gone from the phone when its workout ends', async () => {
  const KEY = 'workout_card_rest_v1';
  workoutCardStore.setRest({ startMs: Date.now(), seconds: 90, group: null });
  await workoutCardStore.flush();
  assertEquals(JSON.parse((await AsyncStorage.getItem(KEY))!).seconds, 90);
  workoutCardStore.setRest({ startMs: Date.now(), seconds: 105, group: null });
  workoutCardStore.clear();
  await workoutCardStore.flush();
  assertEquals(await AsyncStorage.getItem(KEY), null);
});

Deno.test('after a restart: a rest that still runs comes back, one that is over does not', async () => {
  const KEY = 'workout_card_rest_v1';
  await AsyncStorage.setItem(KEY, JSON.stringify({ startMs: Date.now() - 200_000, seconds: 90, group: null }));
  await workoutCardStore.hydrate();
  assertEquals(workoutCardStore.rest(), null);
  await AsyncStorage.setItem(KEY, JSON.stringify({ startMs: Date.now() - 20_000, seconds: 90, group: 2 }));
  await workoutCardStore.hydrate();
  assertEquals(workoutCardStore.rest()?.group, 2);
});

Deno.test('sign-out: the rest is gone, also from the phone, and nobody is told: that would draw the card again', async () => {
  let told = 0;
  workoutCardStore.setRest({ startMs: Date.now(), seconds: 90, group: null });
  const stop = workoutCardStore.subscribe(() => { told += 1; });
  workoutCardStore.forget();
  await workoutCardStore.flush();
  assertEquals([workoutCardStore.rest(), await AsyncStorage.getItem('workout_card_rest_v1'), told], [null, null, 0]);
  stop();
});
