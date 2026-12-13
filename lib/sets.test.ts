// deno test --allow-all lib/sets.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { countsPair, setVolumeKg } from './sets.ts';

Deno.test('5 kg in each hand for 10 is 100 kg; an older set stays 50', () => {
  assertEquals(setVolumeKg({ weight_kg: 5, reps: 10, weights_held: 2 }), 100);
  assertEquals(setVolumeKg({ weight_kg: 5, reps: 10 }), 50);
  assertEquals(setVolumeKg({ weight_kg: 5, reps: 10, weights_held: null }), 50);
});

Deno.test('a one-side set counts each side once, a warm-up nothing', () => {
  assertEquals(setVolumeKg({ weight_kg: 5, reps: 10, weights_held: 2, is_unilateral: true, reps_right: 8, weight_kg_right: 6 }), 98);
  assertEquals(setVolumeKg({ weight_kg: 5, reps: 10, weights_held: 2, set_type: 'warmup' }), 0);
});

Deno.test('only a working set with both hands counts a pair', () => {
  const s = { weight_kg: 5, reps: 10, weights_held: 2 };
  assertEquals([s, { ...s, set_type: 'warmup' }, { ...s, is_unilateral: true, reps_right: 10 }, { ...s, weights_held: 1 }].map(countsPair), [true, false, false, false]);
});
