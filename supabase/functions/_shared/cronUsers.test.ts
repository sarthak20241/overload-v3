import { assertEquals } from 'jsr:@std/assert@1';
import type { SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { readCronDays } from './cronUsers.ts';

// 2026-10-25 20:00 UTC is already 2026-10-26 in Kolkata.
const NOW = new Date('2026-10-25T20:00:00Z');

type Row = { clerk_user_id: string | null; timezone: string | null; grant_pro_pending_app_open?: boolean };

/**
 * An in-memory user_profiles that answers the way PostgREST does: filters,
 * order, then the range. A missing pending flag is false, like a regular user.
 */
function profiles(rows: Row[], reads: number[][] = []): SupabaseClient {
  const query = (filters: ((r: Row) => boolean)[]) => {
    const q = {
      select: () => q,
      eq: (col: 'grant_pro_pending_app_open', value: false) => query([...filters, (r) => (r[col] ?? false) === value]),
      order: (col: keyof Row, { ascending }: { ascending: boolean }) => ({
        range: (from: number, to: number) => {
          reads.push([from, to]);
          const sorted = rows.filter((r) => filters.every((f) => f(r)))
            .sort((a, b) => String(a[col]).localeCompare(String(b[col])) * (ascending ? 1 : -1));
          return Promise.resolve({ data: sorted.slice(from, to + 1), error: null, status: 200 });
        },
      }),
    };
    return q;
  };
  return { from: () => query([]) } as unknown as SupabaseClient;
}

Deno.test('readCronDays: a user with no saved zone gets a UTC day, not skipped', async () => {
  const read = await readCronDays(profiles([
    { clerk_user_id: 'u1', timezone: 'Asia/Kolkata' },
    { clerk_user_id: 'u2', timezone: null },
    { clerk_user_id: 'u3', timezone: 'Not/AZone' },
  ]), NOW);
  assertEquals(read, {
    users: [
      { userId: 'u1', tz: 'Asia/Kolkata', day: '2026-10-26' },
      { userId: 'u2', tz: 'UTC', day: '2026-10-25' },
      { userId: 'u3', tz: 'UTC', day: '2026-10-25' },
    ],
  });
});

Deno.test('readCronDays: filters pending grants before paging past the first page', async () => {
  const reads: number[][] = [];
  const rows: Row[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ clerk_user_id: id, timezone: null }));
  rows.splice(1, 0, { clerk_user_id: 'ab', timezone: null, grant_pro_pending_app_open: true });
  const read = await readCronDays(profiles(rows, reads), NOW, 2);
  assertEquals('users' in read && read.users.map((u) => u.userId), ['a', 'b', 'c', 'd', 'e']);
  assertEquals(reads, [[0, 1], [2, 3], [4, 5]]);
});

Deno.test('readCronDays: a failed read is an error, not an empty run', async () => {
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: 'bad column' }, status: 400 }) }) }),
      }),
    }),
  } as unknown as SupabaseClient;
  assertEquals(await readCronDays(db, NOW), { error: 'bad column' });
});
