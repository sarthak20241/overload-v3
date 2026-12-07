// saveOnboardingProfile against a fake profile table: what happens to saved
// training preferences when sign-up or re-onboarding gives a kit answer.
// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/onboardingSave.test-import-map.json lib/onboardingSave.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { EMPTY_ANSWERS, saveOnboardingProfile } from './onboarding.ts';

type Row = Record<string, unknown>;

/** One profile row. `read` picks what the select returns: 'ok', 'error' or 'throw'. */
function fakeClient(row: Row, read: 'ok' | 'error' | 'throw') {
  const upserts: Row[] = [];
  const client = {
    from: (_table: string) => ({
      select: (_cols: string) => ({
        eq: () => ({
          maybeSingle: () => {
            if (read === 'throw') return Promise.reject(new Error('offline'));
            if (read === 'error') return Promise.resolve({ data: null, error: { message: 'timeout' } });
            return Promise.resolve({ data: { training_preferences: row.training_preferences ?? null }, error: null });
          },
        }),
      }),
      upsert: (patch: Row) => {
        upserts.push(patch);
        Object.assign(row, patch);
        return Promise.resolve({ error: null });
      },
    }),
  };
  return { client, upserts };
}

async function save(row: Row, read: 'ok' | 'error' | 'throw', routinePrefs: string | null) {
  const { client, upserts } = fakeClient(row, read);
  await saveOnboardingProfile(
    { ...EMPTY_ANSWERS, experience: 'beginner', place: 'bodyweight', routinePrefs },
    null,
    // deno-lint-ignore no-explicit-any
    { isGuest: false, clerkId: 'user_1', client: client as any },
  );
  return upserts;
}

Deno.test('a failed read then a working upsert leaves the saved notes unchanged', async () => {
  for (const read of ['error', 'throw'] as const) {
    const row: Row = { clerk_user_id: 'user_1', training_preferences: 'No jumping' };
    const upserts = await save(row, read, '');
    // The rest of the intake still saves; the notes column is not in the write.
    assertEquals(upserts.length, 1);
    assertEquals('training_preferences' in upserts[0], false);
    assertEquals(upserts[0].experience_level, 'beginner');
    assertEquals(row.training_preferences, 'No jumping');
  }
});

Deno.test('a working read swaps the kit line and keeps the notes', async () => {
  const row: Row = { clerk_user_id: 'user_1', training_preferences: 'Equipment: full gym. No jumping' };
  await save(row, 'ok', null);
  assertEquals(row.training_preferences, 'Equipment: none, bodyweight only. No jumping');
});

Deno.test('500 characters of saved notes are all kept behind the kit line', async () => {
  const notes = 'n'.repeat(489) + ' no jumping';
  assertEquals(notes.length, 500);
  const row: Row = { clerk_user_id: 'user_1', training_preferences: notes };
  await save(row, 'ok', '');
  assertEquals(row.training_preferences, `Equipment: none, bodyweight only. ${notes}`);
});

Deno.test('typed words replace the saved ones without a read', async () => {
  const row: Row = { clerk_user_id: 'user_1', training_preferences: 'No jumping' };
  await save(row, 'throw', 'yoga once a week');
  assertEquals(row.training_preferences, 'Equipment: none, bodyweight only. yoga once a week');
});

Deno.test('saved notes longer than 500 characters are never cut', async () => {
  // The column allows 1000. 600 of notes: kept whole behind the kit line.
  const notes = 'n'.repeat(589) + ' no jumping';
  const row: Row = { clerk_user_id: 'user_1', training_preferences: notes };
  await save(row, 'ok', '');
  assertEquals(row.training_preferences, `Equipment: none, bodyweight only. ${notes}`);
  // No room left for the kit line: the notes stay as they are, nothing is written.
  const full = 'n'.repeat(989) + ' no jumping';
  const fullRow: Row = { clerk_user_id: 'user_1', training_preferences: full };
  const upserts = await save(fullRow, 'ok', '');
  assertEquals('training_preferences' in upserts[0], false);
  assertEquals(fullRow.training_preferences, full);
});

Deno.test('a very long typed answer is cut to 500 and still saved with the kit line', async () => {
  const row: Row = { clerk_user_id: 'user_1' };
  await save(row, 'ok', 'y'.repeat(3000));
  assertEquals(row.training_preferences, `Equipment: none, bodyweight only. ${'y'.repeat(500)}`);
});
