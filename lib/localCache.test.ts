import { assert, assertEquals } from 'jsr:@std/assert';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { clearUserCache, FIRST_SCREEN_ENTITIES, hydrateCache, hydrateStats, readCache, writeCache } from './localCache.ts';

const key = (entity: string, user: string) => `cache_${entity}_v1::${user}`;

Deno.test('a named wait ends on its own entries; the rest follow', async () => {
  const user = 'user_a';
  await AsyncStorage.setItem(key('routines', user), JSON.stringify([{ id: 'r1' }]));
  await AsyncStorage.setItem(key('analyticsWorkouts', user), JSON.stringify([{ id: 'w1' }]));
  await hydrateCache(user, ['routines']);
  assertEquals(readCache<{ id: string }[]>('routines', user), [{ id: 'r1' }]);
  await hydrateCache(user);
  assertEquals(readCache<{ id: string }[]>('analyticsWorkouts', user), [{ id: 'w1' }]);
  const stats = hydrateStats(user);
  assert(stats && stats.first_ms !== null && stats.all_ms !== null && stats.first_ms <= stats.all_ms);
});

Deno.test('the first screen entries are in memory before the big ones', async () => {
  const user = 'user_b';
  await AsyncStorage.setItem(key('dashboardWorkouts', user), '[1]');
  await AsyncStorage.setItem(key('historyWorkouts', user), '[2]');
  await hydrateCache(user, FIRST_SCREEN_ENTITIES);
  assertEquals(readCache('dashboardWorkouts', user), [1]);
  assertEquals(readCache('historyWorkouts', user), null);
  await hydrateCache(user);
  assertEquals(readCache('historyWorkouts', user), [2]);
});

Deno.test('one read per key, and a value written first is kept', async () => {
  const user = 'user_c';
  await AsyncStorage.setItem(key('profile', user), '{"old":true}');
  writeCache('profile', user, { fresh: true });
  await Promise.all([hydrateCache(user, ['profile']), hydrateCache(user, ['profile']), hydrateCache(user)]);
  assertEquals(readCache('profile', user), { fresh: true });
});

Deno.test('a corrupt entry is left unset', async () => {
  const user = 'user_d';
  await AsyncStorage.setItem(key('todayPick', user), '{not json');
  await hydrateCache(user);
  assertEquals(readCache('todayPick', user), null);
});

Deno.test('after a sign-out the next sign-in reads the disk again', async () => {
  const user = 'user_e';
  await AsyncStorage.setItem(key('routines', user), '[1]');
  await hydrateCache(user);
  await clearUserCache(user);
  assertEquals(readCache('routines', user), null);
  await AsyncStorage.setItem(key('routines', user), '[2]');
  await hydrateCache(user, ['routines']);
  assertEquals(readCache('routines', user), [2]);
});

Deno.test('a read still under way at sign-out does not write after it', async () => {
  const user = 'user_f';
  await AsyncStorage.setItem(key('routines', user), '[1]');
  const reading = hydrateCache(user, ['routines']);
  const clearing = clearUserCache(user);
  await Promise.all([reading, clearing]);
  assertEquals(readCache('routines', user), null);
});
