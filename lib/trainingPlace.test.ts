import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { PLACE_OPTIONS, prefsWithPlace } from './trainingPlace.ts';

Deno.test('the kit answer leads the preferences Drona reads', () => {
  assertEquals(prefsWithPlace('bodyweight', 'yoga, slow'), 'Equipment: none, bodyweight only. yoga, slow');
  assertStringIncludes(prefsWithPlace('home', null)!, 'at home');
  assertStringIncludes(prefsWithPlace('gym', '  ')!, 'full gym');
});

Deno.test('no kit answer leaves the words as they were', () => {
  assertEquals(prefsWithPlace(null, ' Home, dumbbells '), 'Home, dumbbells');
  assertEquals(prefsWithPlace(undefined, ''), null);
  assertEquals(prefsWithPlace(null, null), null);
});

Deno.test('the kit line is never written twice', () => {
  const once = prefsWithPlace('home', 'no jumping');
  assertEquals(prefsWithPlace('home', once), once);
  // A changed answer replaces the old line.
  assertEquals(prefsWithPlace('gym', once), 'Equipment: full gym. no jumping');
});

Deno.test('the kit line survives the 200 character cut of the no-account build', () => {
  const long = prefsWithPlace('bodyweight', 'x'.repeat(400))!;
  assertStringIncludes(long.slice(0, 200), 'Equipment: none, bodyweight only.');
});

Deno.test('three choices, gym first', () => {
  assertEquals(PLACE_OPTIONS.map((o) => o.value), ['gym', 'home', 'bodyweight']);
});
