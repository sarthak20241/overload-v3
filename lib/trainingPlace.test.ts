import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { needsSavedPrefs, PLACE_OPTIONS, PREFS_WITH_PLACE_MAX, prefsForSave, prefsWithPlace } from './trainingPlace.ts';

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

Deno.test('a kit line that is no longer first is still replaced, not doubled', () => {
  const moved = 'no jumping. Equipment: at home, with some weights. yoga once a week';
  assertEquals(prefsWithPlace('gym', moved), 'Equipment: full gym. no jumping. yoga once a week');
  assertEquals(prefsWithPlace(null, moved), 'Equipment: at home, with some weights. no jumping. yoga once a week');
});

Deno.test('a blank box at re-onboarding keeps the saved notes and changes only the kit', () => {
  const saved = 'Equipment: full gym. No jumping';
  assertEquals(prefsForSave('bodyweight', '  ', saved), 'Equipment: none, bodyweight only. No jumping');
  assertEquals(prefsForSave('bodyweight', null, null), 'Equipment: none, bodyweight only.');
  // Typed words replace the saved ones, as before.
  assertEquals(prefsForSave('home', 'yoga', saved), 'Equipment: at home, with some weights. yoga');
  // Nothing answered: nothing is written.
  assertEquals(prefsForSave(null, '', saved), null);
  assertEquals(needsSavedPrefs('bodyweight', ' '), true);
  assertEquals(needsSavedPrefs('bodyweight', 'yoga'), false);
  assertEquals(needsSavedPrefs(null, ''), false);
});

Deno.test('a full 200 character answer fits the server limit with the kit line in front', () => {
  for (const o of PLACE_OPTIONS) {
    const full = prefsWithPlace(o.value, 'x'.repeat(190) + ' no jumping')!;
    assertEquals(full.length <= PREFS_WITH_PLACE_MAX, true);
  }
});

Deno.test('a failed read of the saved notes writes nothing, so the notes are never replaced', () => {
  // undefined = the read failed; null = the read worked and nothing was saved.
  assertEquals(prefsForSave('bodyweight', '', undefined), null);
  assertEquals(prefsForSave('bodyweight', '', null), 'Equipment: none, bodyweight only.');
  // Typed words need no read.
  assertEquals(prefsForSave('gym', 'yoga', undefined), 'Equipment: full gym. yoga');
});
