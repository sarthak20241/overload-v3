// deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/widgetData.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { buildWidgetFuel, buildWidgetTraining, mealAt, withWorkoutDone } from './widgetData.ts';

const now = new Date(2026, 11, 12, 18, 30);
const routine = {
  name: 'Day 2 — Pull (Back Focus)',
  routine_exercises: [
    { sets: 4, exercises: { muscle_group: 'Back' } },
    { sets: 3, exercises: { muscle_group: 'Back' } },
    { sets: 3, exercises: { muscle_group: 'Biceps' } },
  ],
};

Deno.test('fuel: today\'s food, and the goal of each of the next days', () => {
  const day = (kcal: number) => ({ kcal, protein: 150, carb: 200.4, fat: 60 });
  const f = buildWidgetFuel({ kcal: 812.6, protein_g: 40.2, carb_g: 90, fat_g: 20 }, (d) => day(d.getDay() === 0 ? 2600 : 2200), now);
  assertEquals([f.day, f.eaten.kcal, Object.keys(f.goals).length], ['2026-12-12', 813, 7]);
  assertEquals([f.goals['2026-12-12'].kcal, f.goals['2026-12-13'].kcal, f.goals['2026-12-12'].carb], [2200, 2600, 200]);
});

Deno.test('a planned session: its name cut at its marks, its size and its muscles', () => {
  const t = buildWidgetTraining({ now, today: { kind: 'planned', routine }, tomorrow: null, workouts: [], gender: 'F' });
  const s = t.sessions[0];
  assertEquals([s.day, s.title, s.lead, s.line, t.figure], ['2026-12-12', 'Pull', 'Day 2', '3 exercises · 10 sets', 'f']);
  assertEquals([s.glow[1], s.glow[3] > 0, s.glow[0]], [1, true, 0]);
  assertEquals(t.sessions.length, 1);
});

Deno.test('done today: what comes next is ready for tomorrow, app closed or not', () => {
  const workout = { name: 'Push', started_at: new Date(2026, 11, 12, 7).toISOString(), finished_at: new Date(2026, 11, 12, 8).toISOString(), sets: [] };
  const t = buildWidgetTraining({
    now, today: { kind: 'complete', workout }, tomorrow: { kind: 'planned', routine },
    workouts: [workout, { started_at: new Date(2026, 10, 1).toISOString(), finished_at: new Date(2026, 10, 1).toISOString() }, { started_at: now.toISOString(), finished_at: null }], gender: null,
  });
  assertEquals(t.sessions.map((s) => [s.day, s.kind, s.title]), [['2026-12-12', 'complete', 'Push'], ['2026-12-13', 'planned', 'Pull']]);
  assertEquals([t.sessions[0].line, t.trained], ['Next: Pull, tomorrow', ['2026-12-12']]);
});

Deno.test('a rest day names the session after it', () => {
  const t = buildWidgetTraining({ now, today: { kind: 'rest', next: routine, when: 'tomorrow' }, tomorrow: { kind: 'planned', routine }, workouts: [], gender: null });
  assertEquals([t.sessions[0].title, t.sessions[0].line, t.sessions[1].kind], ['Rest day', 'Next: Pull, tomorrow', 'planned']);
});

Deno.test('a saved workout makes today done at once; one saved for an earlier day only marks that day', () => {
  const t = buildWidgetTraining({ now, today: { kind: 'planned', routine }, tomorrow: null, workouts: [], gender: null });
  const saved = { name: 'Day 2 — Pull', startedAt: new Date(2026, 11, 12, 17).toISOString(), counts: { Back: 6, Biceps: 2 } };
  const done = withWorkoutDone(t, saved, now);
  assertEquals(done.sessions.map((s) => [s.day, s.kind, s.title, s.lead, s.glow[1]]), [['2026-12-12', 'complete', 'Pull', 'Day 2', 1]]);
  assertEquals(done.trained, ['2026-12-12']);
  const earlier = withWorkoutDone(t, { ...saved, startedAt: new Date(2026, 11, 10, 17).toISOString() }, now);
  assertEquals([earlier.sessions[0].kind, earlier.trained], ['planned', ['2026-12-10']]);
});

Deno.test('something said into the widget goes to the meal of the hour', () => {
  assertEquals([3, 4, 10, 11, 15, 16, 21, 22].map((h) => mealAt(new Date(2026, 11, 12, h))), ['snack', 'breakfast', 'breakfast', 'lunch', 'lunch', 'dinner', 'dinner', 'snack']);
});
