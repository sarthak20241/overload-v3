import { assert, assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import { CALORIE_FLOOR, goalDateRate, paceFacts } from './paceFacts.ts';

const joined = (f: ReturnType<typeof paceFacts>) => [f.headline ?? '', ...f.facts].join(' ').toLowerCase();

Deno.test('a steady cut gets no facts and keeps the picked rate', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 80, rateKg: 0.4, heightCm: 178, maintenanceKcal: 2600 });
  assertEquals(f.level, 'steady');
  assertEquals(f.facts, []);
  assertEquals(f.tone, null);
  assertEquals(f.realRateKg, 0.4);
});

Deno.test('a fast cut says the share of body weight, and never tells the user no', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 70, rateKg: 0.7, heightCm: 175, maintenanceKcal: 2500 });
  assertEquals(f.level, 'fast');
  assertStringIncludes(joined(f), '1% of your body weight');
  for (const line of f.facts) assert(!/don't|do not|should not|shouldn't|too fast|unsafe|dangerous/i.test(line), line);
  assertEquals(f.tone, 'caution');
});

Deno.test('a lean person at a fast pace hears about muscle', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 60, rateKg: 1.0, heightCm: 170, maintenanceKcal: 2600 });
  assertEquals(f.level, 'very_fast');
  assertStringIncludes(joined(f), 'muscle');
  assertStringIncludes(joined(f), 'leaner');
  assertEquals(f.tone, 'danger');
});

Deno.test('never more than two short lines', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 60, rateKg: 1.0, heightCm: 160, maintenanceKcal: 1800 });
  assert(f.facts.length <= 2, f.facts.join(' | '));
  for (const line of f.facts) assert(line.length <= 55, line);
});

Deno.test('a person with more to lose hears that they hold muscle better', () => {
  // BMI 34.6
  const f = paceFacts({ direction: 'loss', weightKg: 100, rateKg: 1.0, heightCm: 170, maintenanceKcal: 3000 });
  assertEquals(f.level, 'fast');
  assertStringIncludes(joined(f), 'more to lose');
});

Deno.test('no height: one muscle line that fits both builds', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 60, rateKg: 1.0 });
  assertStringIncludes(joined(f), 'muscle');
  assertStringIncludes(joined(f), 'at this pace');
});

Deno.test('the calorie floor gives the real weekly rate and says so', () => {
  // 1800 maintenance, 1 kg a week = 1100 a day off -> 700, held at 1200.
  // Real deficit 600 a day = 4200 a week = 0.545 kg, rounded DOWN to 0.5
  // so the promise is never faster than the floor allows.
  const f = paceFacts({ direction: 'loss', weightKg: 60, rateKg: 1.0, heightCm: 160, maintenanceKcal: 1800 });
  assertEquals(f.floored, true);
  assertEquals(f.realRateKg, 0.5);
  assertStringIncludes(joined(f), `${CALORIE_FLOOR.toLocaleString()}`);
  assertEquals(f.tone, 'danger');
  assertStringIncludes(joined(f), 'expect 0.5 kg a week');
});

Deno.test('maintenance at or below the floor: no real loss rate to promise', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 45, rateKg: 0.5, maintenanceKcal: 1200 });
  assertEquals(f.floored, true);
  assertEquals(f.realRateKg, null);
});

Deno.test('a fast gain says most of it tends to be fat', () => {
  const f = paceFacts({ direction: 'gain', weightKg: 70, rateKg: 0.5 });
  assertEquals(f.level, 'fast');
  assertStringIncludes(joined(f), 'fat');
  assertEquals(f.realRateKg, 0.5);
});

Deno.test('a steady gain gets no facts', () => {
  assertEquals(paceFacts({ direction: 'gain', weightKg: 70, rateKg: 0.2 }).facts, []);
});

Deno.test('the goal date uses the real pace, and no pace when the floor leaves none', () => {
  const picked = 1.0;
  // Not floored: the picked pace.
  assertEquals(goalDateRate(paceFacts({ direction: 'loss', weightKg: 80, rateKg: picked, maintenanceKcal: 3000 }), picked), picked);
  // Floored with room left: the real pace.
  assertEquals(goalDateRate(paceFacts({ direction: 'loss', weightKg: 60, rateKg: picked, maintenanceKcal: 1800 }), picked), 0.5);
  // Floored with no room: no date at all, never the picked pace.
  assertEquals(goalDateRate(paceFacts({ direction: 'loss', weightKg: 45, rateKg: 0.5, maintenanceKcal: 1200 }), 0.5), null);
  // Room so small it rounds to 0 kg a week: also no date.
  assertEquals(goalDateRate(paceFacts({ direction: 'loss', weightKg: 45, rateKg: 0.5, maintenanceKcal: 1210 }), 0.5), null);
  // No facts yet (no stats): the picked pace.
  assertEquals(goalDateRate(null, 0.4), 0.4);
});

Deno.test('a real pace on the 0.05 grid stays put (no float drop)', () => {
  // Room 770 kcal a day = 0.7 kg a week exactly.
  const f = paceFacts({ direction: 'loss', weightKg: 80, rateKg: 1.0, maintenanceKcal: 1970 });
  assertEquals(f.realRateKg, 0.7);
});

Deno.test('floored at a steady pace: its own red title, never a generic one', () => {
  // 0.4 kg a week = 440 kcal off; maintenance 1500 leaves only 300.
  const f = paceFacts({ direction: 'loss', weightKg: 80, rateKg: 0.4, maintenanceKcal: 1500 });
  assertEquals(f.level, 'steady');
  assertEquals(f.floored, true);
  assertEquals(f.tone, 'danger');
  assertEquals(f.headline, 'Calorie floor reached');
  assertEquals(f.facts.length, 1);
});

Deno.test('no pace left: the line says there is no date, and why', () => {
  const f = paceFacts({ direction: 'loss', weightKg: 45, rateKg: 0.5, maintenanceKcal: 1200 });
  assertStringIncludes(joined(f), 'no goal date');
  assertStringIncludes(joined(f), '1,200');
});

Deno.test('the muscle line never says "past 1%" to someone under 1%', () => {
  // 0.8% a week, no height.
  const f = paceFacts({ direction: 'loss', weightKg: 75, rateKg: 0.6 });
  assertEquals(f.level, 'fast');
  assert(!joined(f).includes('past 1%'), joined(f));
  assertStringIncludes(joined(f), 'muscle');
});
