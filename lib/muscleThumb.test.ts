import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { groupsToCounts, thumbSide } from './muscleThumb.ts';

Deno.test('a pull day shows the back, a push day shows the front', () => {
  assertEquals(thumbSide(['upper-back', 'lower-back', 'trapezius', 'deltoids', 'biceps']), 'back');
  assertEquals(thumbSide(['chest', 'deltoids', 'triceps']), 'front');
});

Deno.test('a tie or an empty workout shows the front', () => {
  assertEquals(thumbSide(['quadriceps', 'hamstring']), 'front');
  assertEquals(thumbSide([]), 'front');
});

Deno.test('a region counts once, however many sets hit it', () => {
  assertEquals(thumbSide(['chest', 'chest', 'chest', 'upper-back', 'hamstring']), 'back');
});

Deno.test('muscle names become counts, blanks are dropped', () => {
  assertEquals(groupsToCounts(['Chest', 'Chest', null, undefined, '', 'Triceps']), { Chest: 2, Triceps: 1 });
});
