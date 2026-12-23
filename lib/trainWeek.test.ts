// deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/trainWeek.test.ts
//
// A user saw one workout on the Train screen and another on the dashboard for
// the same day. The strip must say what the TODAY card says.
import { assertEquals } from 'jsr:@std/assert@1';
import { stripName, trainWeek, type TrainWeekInput } from './trainWeek.ts';
import { pickToday, resolveToday, suggestionBasis, planKey, latestWorkoutBeforeDay } from './todayPick.ts';

const ex = (name: string, muscle_group: string) => ({ exercises: { name, muscle_group } });
const routine = (id: string, name: string, n: number, muscles: string[]) => ({
  id, name, created_at: `2026-12-0${n}T08:00:00`, program_phase_id: 'ph',
  routine_exercises: muscles.map((m) => ex(`${m} move`, m)),
});
const routines = [
  routine('push', 'Day 1 — Push (Chest Focus)', 1, ['Chest', 'Shoulders']),
  routine('pull', 'Pull', 2, ['Back', 'Biceps']),
  routine('legs', 'Legs', 3, ['Quads', 'Hamstrings']),
];
// Push, Rest, Pull, Rest, Legs, Rest, Rest. With Day 1 on Monday: Mon Push, Wed Pull, Fri Legs.
const program = {
  id: 'p', start_date: '2026-12-07',
  phases: [{ id: 'ph', duration_weeks: 4, start_offset_weeks: 0, week_pattern: ['Push', 'Rest', 'Pull', 'Rest', 'Legs', 'Rest', 'Rest'] }],
};
const did = (id: string, day: string, extra = {}) => {
  const r = routines.find((x) => x.id === id)!;
  return {
    name: r.name, routine_id: id, started_at: `${day}T18:00:00`, finished_at: `${day}T19:00:00`,
    sets: r.routine_exercises.map((e) => ({ completed: true, set_type: 'normal', ...e })), ...extra,
  };
};
const at = (day: string) => new Date(`${day}T09:00:00`);
const week = (o: Partial<TrainWeekInput>) =>
  trainWeek({ routines, workouts: [], program, saved: null, planned: [], ...o }).map((d) => `${d.kind}:${stripName(d.name)}`);

Deno.test('a week started late: today is the TODAY card, not Day N of the pattern', () => {
  // First session on Tuesday. On Thursday the pattern read "Rest"; the card says Pull.
  const workouts = [did('push', '2026-12-08')];
  const now = at('2026-12-10');
  const card = pickToday({ routines, workouts, program, now });
  assertEquals(card.kind === 'planned' && card.routine.id, 'pull');
  assertEquals(week({ workouts, now }), ['none:', 'done:Push', 'none:', 'today:Pull', 'rest:Rest', 'upcoming:Legs', 'rest:Rest']);
});

Deno.test('every day of the strip is what the card says when that day comes', () => {
  const now = at('2026-12-07');
  const strip = trainWeek({ routines, workouts: [], program, saved: null, planned: [], now });
  const workouts: ReturnType<typeof did>[] = [];
  strip.forEach((d, i) => {
    const day = `2026-12-${String(7 + i).padStart(2, '0')}`;
    const card = pickToday({ routines, workouts, program, now: at(day) });
    assertEquals(d.name, card.kind === 'planned' ? card.routine.name : 'Rest', day);
    if (card.kind === 'planned') workouts.push(did(card.routine.id, day));
  });
});

Deno.test('a done day shows what was done', () => {
  // Monday's pattern said Push; they did Legs.
  const days = week({ workouts: [did('legs', '2026-12-07')], now: at('2026-12-07') });
  assertEquals(days[0], 'done:Legs');
});

Deno.test("the card's saved pick wins for today", () => {
  const now = at('2026-12-07');
  const basis = suggestionBasis(planKey(program, routines, now), latestWorkoutBeforeDay([], now));
  const saved = { day: '2026-12-07', kind: 'planned' as const, routine_id: 'legs', resumes_on: null, scheduled: true, basis };
  const { view } = resolveToday({ routines, workouts: [], program, saved, now, dataReady: true, requesting: false });
  assertEquals(view.kind === 'planned' && view.routine.id, 'legs');
  assertEquals(week({ saved, now })[0], 'today:Legs');
});

Deno.test("days set by hand, and Drona's workout for today", () => {
  const workout = { name: 'Hotel gym', exercises: [] };
  const days = week({
    now: at('2026-12-07'),
    planned: [
      { day: '2026-12-07', kind: 'session', routine_id: null, workout },
      { day: '2026-12-08', kind: 'session', routine_id: 'legs' },
      { day: '2026-12-09', kind: 'rest', routine_id: null },
    ],
  });
  assertEquals(days.slice(0, 3), ['today:Hotel gym', 'upcoming:Legs', 'rest:Rest']);
});

Deno.test('a walk from the watch is not a session', () => {
  const days = week({ workouts: [did('push', '2026-12-07', { name: 'Walk', routine_id: null, source: 'healthkit', sets: [] })], now: at('2026-12-08') });
  assertEquals(days[0], 'none:');
});

Deno.test('with no week pattern, coming days are not guessed', () => {
  const p = { ...program, phases: [{ ...program.phases[0], week_pattern: null }] };
  assertEquals(week({ program: p, now: at('2026-12-11') }).slice(4), ['today:Push', 'none:', 'none:']);
});

Deno.test('a day name keeps what tells two sessions apart, and no loose comma', () => {
  assertEquals(['Upper A', 'Upper B', 'Chest, Triceps & Shoulders', 'Treadmill run + pull-ups'].map(stripName), ['Upper A', 'Upper B', 'Chest', 'Treadmill']);
});
