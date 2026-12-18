import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { needsSavedPrefs, PLACE_OPTIONS, PREFS_WITH_PLACE_MAX, prefsColumnForSave, prefsForSave, prefsWithPlace } from './trainingPlace.ts';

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

// The save path end to end, against a fake profile table: the read, then the
// row the upsert gets. The column is written only when the row carries it.
async function saveWith(read: () => Promise<{ data: { training_preferences?: string | null } | null; error: unknown }>, table: Record<string, unknown>, place: 'bodyweight' | null, typed: string) {
  let reads = 0;
  const prefs = await prefsColumnForSave(place, typed, () => { reads++; return read(); });
  const row: Record<string, unknown> = { clerk_user_id: 'user_1' };
  if (prefs) row.training_preferences = prefs;
  Object.assign(table, row); // the upsert works
  return reads;
}

Deno.test('a failed read then a working upsert leaves the saved notes as they were', async () => {
  const errored = { clerk_user_id: 'user_1', training_preferences: 'No jumping' };
  await saveWith(() => Promise.resolve({ data: null, error: { message: 'timeout' } }), errored, 'bodyweight', '');
  assertEquals(errored.training_preferences, 'No jumping');
  const threw = { clerk_user_id: 'user_1', training_preferences: 'No jumping' };
  await saveWith(() => Promise.reject(new Error('offline')), threw, 'bodyweight', ' ');
  assertEquals(threw.training_preferences, 'No jumping');
});

Deno.test('a working read keeps the notes and swaps the kit; typed words need no read', async () => {
  const table = { clerk_user_id: 'user_1', training_preferences: 'Equipment: full gym. No jumping' };
  const read = () => Promise.resolve({ data: { training_preferences: table.training_preferences }, error: null });
  assertEquals(await saveWith(read, table, 'bodyweight', ''), 1);
  assertEquals(table.training_preferences, 'Equipment: none, bodyweight only. No jumping');
  assertEquals(await saveWith(read, table, 'bodyweight', 'yoga'), 0);
  assertEquals(table.training_preferences, 'Equipment: none, bodyweight only. yoga');
  // No row yet (a new account): the kit line is written.
  const fresh: Record<string, unknown> = {};
  await saveWith(() => Promise.resolve({ data: null, error: null }), fresh, 'bodyweight', '');
  assertEquals(fresh.training_preferences, 'Equipment: none, bodyweight only.');
});
