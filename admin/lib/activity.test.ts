// Activity page logic with no PostHog and no database:
//   cd admin && deno test --allow-all --no-check --import-map=lib/activity.test-import-map.json lib/activity.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { buildStory, pairWorkouts, parseRange, istStart, cleanSearch, likePattern, foundDayQuery, pickPro, paidVia, proRows, parsePlanFilter, type UserRow, type ProPerson } from './activity.ts';

const NOW = Date.parse('2026-12-01T12:00:00Z'); // 17:30 in India

Deno.test('range: India days, a past day, this month, nothing in the future', () => {
  const t = parseRange({}, NOW);
  assertEquals([t.kind, new Date(t.from).toISOString(), t.to], ['today', '2026-11-30T18:30:00.000Z', NOW]);
  const d = parseRange({ day: '2026-11-29' }, NOW);
  assertEquals([d.kind, new Date(d.from).toISOString(), d.to - d.from], ['day', '2026-11-28T18:30:00.000Z', 86_400_000]);
  assertEquals(parseRange({ day: '2026-12-05' }, NOW).kind, 'today', 'a future day is today');
  assertEquals(parseRange({ day: "2026-11-29' or 1=1" }, NOW).kind, 'today', 'junk is today');
  const m = parseRange({ range: 'month' }, NOW);
  assertEquals([m.kind, m.from, m.to], ['month', istStart('2026-12-01'), NOW]);
  const nov = parseRange({ range: 'month', month: '2026-11' }, NOW);
  assertEquals([nov.from, nov.to], [istStart('2026-11-01'), istStart('2026-12-01')]);
});

const ev = (event: string, timestamp: string, props: Record<string, unknown> = {}, session_id = 's1') =>
  ({ event, timestamp, session_id, props: JSON.stringify(props), distinct_id: 'user_1' });

Deno.test('story: sessions, screen flow in one line, food names and exercises filled in', () => {
  const rows = [
    ev('Application Opened', '2026-12-01T02:42:00Z'),
    ev('$screen', '2026-12-01T02:42:01Z', { $screen_name: 'app' }),
    ev('$screen', '2026-12-01T02:42:05Z', { $screen_name: 'nutrition' }),
    ev('meal_parse_started', '2026-12-01T02:43:00Z', { tier: 'super', photos: 0 }),
    ev('parse_proposal_accepted', '2026-12-01T02:43:30Z', { item_count: 2 }),
    ev('meal_logged', '2026-12-01T02:43:31Z', { method: 'ai', item_count: 2, kcal: 540, meal_type: 'breakfast' }),
    ev('workout_started', '2026-12-01T11:00:00Z', { source: 'start_modal_blank' }, 's2'),
    ev('set_logged', '2026-12-01T11:05:00Z', {}, 's2'),
    ev('set_logged', '2026-12-01T11:10:00Z', {}, 's2'),
    ev('workout_completed', '2026-12-01T11:52:00Z', { duration_seconds: 3120, set_count: 14, volume_kg: 4200 }, 's2'),
  ];
  const foods = [
    { meal_id: 'm', meal_type: 'breakfast', at: '2026-12-01T02:43:31Z', food_name: 'Poha', quantity: 1, serving_unit: 'plate', kcal: 300, protein_g: 6, logged_via: 'ai', tier: 'super', origin: null },
    { meal_id: 'm', meal_type: 'breakfast', at: '2026-12-01T02:43:31Z', food_name: 'Chai', quantity: 1, serving_unit: 'cup', kcal: 240, protein_g: 4, logged_via: 'ai', tier: 'super', origin: null },
    { meal_id: 'm2', meal_type: 'lunch', at: '2026-12-01T02:45:00Z', food_name: 'Greek yogurt', quantity: 170, serving_unit: 'g', kcal: 100, protein_g: 17, logged_via: 'manual', tier: null, origin: null },
  ];
  const workouts = [{ id: 'w', name: 'Push', source: 'app', started_at: '2026-12-01T11:00:00Z', finished_at: '2026-12-01T11:52:00Z', duration_seconds: 3120, total_volume_kg: 4200, exercises: [{ name: 'Bench Press', sets: 4, done: 4 }] }];
  const s = buildStory(rows, foods, workouts);
  assertEquals(s.length, 2);
  assertEquals(s[0].lines.map((l) => l.text), [
    'opened the app',
    'Home → Nutrition',
    'typed food (Precise)',
    'accepted the AI guess (2 foods)',
    'logged breakfast: 2 foods, 540 kcal (AI)',
  ]);
  assertEquals(s[0].lines[4].details, ['Poha · 1 plate · 300 kcal', 'Chai · 1 cup · 240 kcal']);
  assertEquals(s[1].lines.map((l) => l.text), [
    'started a workout from blank workout',
    'logged 2 sets',
    'finished "Push": 52 min, 14 sets, 4,200 kg',
  ]);
  assertEquals(s[1].lines[2].details, ['Bench Press · 4/4 sets']);
});

Deno.test('workouts: each start gets the next finish or quit, else left open', () => {
  const from = Date.parse('2026-12-01T00:00:00Z');
  const to = from + 86_400_000;
  const w = (person_id: string, event: string, timestamp: string, source: string | null = null, duration_seconds: number | null = null) =>
    ({ person_id, event, timestamp, source, duration_seconds, set_count: null, reason: event === 'workout_discarded' ? 'cancelled' : null });
  const v = pairWorkouts([
    w('a', 'today_suggestion_tapped', '2026-12-01T05:00:00Z'),
    w('a', 'workout_started', '2026-12-01T05:00:10Z', 'today_card'),
    w('b', 'workout_started', '2026-12-01T05:01:00Z', 'start_modal_blank'),
    w('b', 'workout_discarded', '2026-12-01T05:04:00Z'),
    w('a', 'workout_completed', '2026-12-01T06:00:00Z', null, 3600),
    w('c', 'workout_started', '2026-12-01T07:00:00Z', 'routine_card'), // never ends
    w('d', 'workout_completed', '2026-12-01T08:00:00Z'), // started before the range: not counted
    w('e', 'workout_started', '2026-12-01T20:00:00Z', 'program'),
    w('e', 'workout_completed', '2026-12-02T09:00:00Z', null, 600), // over 12 h later: left open
  ], from, to);
  const row = (k: string) => v.bySource.find((s) => s.key === k);
  assertEquals(row('today'), { key: 'today', label: 'Today pick', started: 1, finished: 1, quit: 0, open: 0 });
  assertEquals(row('blank')?.quit, 1);
  assertEquals(row('routine')?.open, 1);
  assertEquals([row('program')?.started, row('program')?.open, row('program')?.finished], [1, 1, 0]);
  assertEquals(v.todayTaps, 1);
  assertEquals(v.avgFinishedMin, 60);
  assertEquals(v.quitReasons, { cancelled: 1 });
});

Deno.test('screen names: route forms PostHog sends read as one name', async () => {
  const { screenName } = await import('./activity.ts');
  assertEquals(['app', '/', 'app/history', '(app)/history', '/history', 'workout/[id]', 'goal-plan', null].map(screenName),
    ['Home', 'Home', 'History', 'History', 'History', 'Workout', 'Goal & Plan', '—']);
});

Deno.test('find a person: clean box value, literal % and _, open on the last day seen', () => {
  assertEquals([cleanSearch('  aarav '), cleanSearch('a'), cleanSearch(''), cleanSearch(undefined), cleanSearch('x'.repeat(81))], ['aarav', null, null, null, null]);
  assertEquals(likePattern('ann'), '%ann%');
  assertEquals(likePattern('a_b%c\\'), '%a\\_b\\%c\\\\%', 'wildcards in the box match only themselves');
  const f = (lastAt: string | null) => ({ personId: 'p', name: null, email: null, createdAt: null, lastAt });
  assertEquals(foundDayQuery(f('2026-11-29T20:00:00Z'), NOW), { day: '2026-11-30' }, 'an India day, not the UTC day');
  assertEquals(foundDayQuery(f('2026-12-01T03:00:00Z'), NOW), {}, 'seen today = the today view');
  assertEquals(foundDayQuery(f(null), NOW), {}, 'not seen lately = the today view');
});

Deno.test('Pro filter: who is kept, how they paid, and a row for each even with no activity', () => {
  const pro = (id: string, startedDaysAgo: number | null, provider: string | null): ProPerson => ({
    clerk_user_id: id, name: id.toUpperCase(), email: `${id}@x.com`, tier: 'monthly',
    tier_started_at: startedDaysAgo == null ? null : new Date(NOW - startedDaysAgo * 86_400_000).toISOString(),
    tier_expires_at: null, purchase_provider: provider, created_at: '2026-11-01T00:00:00Z',
  });
  const people = [pro('a', 2, 'apple'), pro('b', 30, 'google'), pro('c', 6.9, null), pro('d', null, null)];
  assertEquals([parsePlanFilter('pro'), parsePlanFilter('newpro'), parsePlanFilter('x'), parsePlanFilter(undefined)], ['pro', 'newpro', 'all', 'all']);
  assertEquals(pickPro(people, 'all', NOW), [], 'no filter, no Pro rows');
  assertEquals(pickPro(people, 'pro', NOW).length, 4);
  assertEquals(pickPro(people, 'newpro', NOW).map((p) => p.clerk_user_id), ['a', 'c'], 'started in the last 7 days; no start date is not new');
  assertEquals([paidVia('apple'), paidVia('google'), paidVia(null), paidVia('stripe')], ['apple', 'google', 'given', 'web']);

  const used: UserRow = {
    personId: 'pb', distinctId: 'b', clerkId: 'b', name: 'B', email: 'b@x.com', plan: 'monthly', os: 'iOS', appVersion: '1.0.6',
    minutes: 12, sessions: 2, foodLogs: 3, started: 1, finished: 1, quit: 0, coach: 0, lastScreen: 'nutrition',
    lastAt: '2026-12-01T10:00:00Z', tag: 'active', seen: true,
  };
  const rows = proRows(people, [used], new Map([['a', 'pa']]), new Map([['pa', NOW - 86_400_000]]), NOW);
  assertEquals(rows.map((r) => [r.clerkId, r.seen, r.personId]), [['b', true, 'pb'], ['a', false, 'pa'], ['c', false, ''], ['d', false, '']],
    'used the app first; then by last seen; never seen in PostHog = no link');
  assertEquals(rows[0].foodLogs, 3, 'a Pro person who used the app keeps their activity');
  assertEquals(rows[0].pro?.via, 'google');
  assertEquals([rows[1].foodLogs, rows[1].tag, rows[2].tag], [0, 'active', 'slipping'], 'seen yesterday = active; never seen = slipping');
  const fresh = proRows([{ ...people[0], created_at: new Date(NOW - 86_400_000).toISOString() }], [], new Map(), new Map(), NOW);
  assertEquals(fresh[0].tag, 'new', 'an account made yesterday is new, even with no events');
});

Deno.test('Pro filter: a row PostHog kept without a Clerk id still merges by person', () => {
  const p: ProPerson = { clerk_user_id: 'u9', name: 'Nine', email: 'n@x.com', tier: 'annual', tier_started_at: null, tier_expires_at: null, purchase_provider: 'apple', created_at: '2026-11-01T00:00:00Z' };
  const row: UserRow = {
    personId: 'p9', distinctId: 'anon9', clerkId: null, name: null, email: null, plan: null, os: 'iOS', appVersion: '1.0.6',
    minutes: 5, sessions: 1, foodLogs: 2, started: 0, finished: 0, quit: 0, coach: 0, lastScreen: 'home',
    lastAt: '2026-12-01T10:00:00Z', tag: 'active', seen: true,
  };
  const rows = proRows([p], [row], new Map([['u9', 'p9']]), new Map(), NOW);
  assertEquals(rows.map((r) => [r.personId, r.seen, r.foodLogs, r.clerkId]), [['p9', true, 2, 'u9']], 'one row, with the activity');
});
