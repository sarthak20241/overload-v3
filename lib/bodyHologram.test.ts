import { assert, assertEquals } from 'jsr:@std/assert';
import { areaOfGroup, HOLOGRAM_AREAS, hologramBody, hologramGlow, NO_GLOW } from './bodyHologram.ts';

Deno.test('each muscle group name lights its body area', () => {
  assertEquals(areaOfGroup('Upper Chest'), 'chest');
  assertEquals(areaOfGroup('Lats'), 'back');
  assertEquals(areaOfGroup('Lower Back'), 'back');
  assertEquals(areaOfGroup('Traps'), 'back');
  assertEquals(areaOfGroup('Rear Delts'), 'shoulders');
  assertEquals(areaOfGroup('Lateral Delts'), 'shoulders');
  assertEquals(areaOfGroup('Lat'), 'back');
  assertEquals(areaOfGroup('Forearms'), 'arms');
  assertEquals(areaOfGroup('Arms'), 'arms');
  assertEquals(areaOfGroup('Pharmacy stretch'), null);
  assertEquals(areaOfGroup('Pecs'), 'chest');
  assertEquals(areaOfGroup('Abs'), 'core');
  assertEquals(areaOfGroup('Legs'), 'legs');
  assertEquals(areaOfGroup('Specific drill'), null);
  assertEquals(areaOfGroup('Legacy stretch'), null);
  assertEquals(areaOfGroup('Feedback drill'), null);
  assertEquals(areaOfGroup('Trapezius'), 'back');
  assertEquals(areaOfGroup('Upper Back'), 'back');
  assertEquals(areaOfGroup('Triceps Long Head'), 'arms');
  assertEquals(areaOfGroup('Brachioradialis'), 'arms');
  assertEquals(areaOfGroup('Lower Abs'), 'core');
  assertEquals(areaOfGroup('Obliques'), 'core');
  assertEquals(areaOfGroup('Glute Medius'), 'glutes');
  assertEquals(areaOfGroup('Hamstrings'), 'legs');
  assertEquals(areaOfGroup('Inner Quads'), 'legs');
  assertEquals(areaOfGroup('Calves'), 'calves');
  assertEquals(areaOfGroup('Soleus'), 'calves');
});

Deno.test('a group we do not draw, or a blank, lights nothing', () => {
  assertEquals(areaOfGroup('Neck'), null);
  assertEquals(areaOfGroup('Cardio'), null);
  assertEquals(areaOfGroup(''), null);
  assertEquals(areaOfGroup(null), null);
});

// chest back shoulders arms core glutes legs calves
Deno.test('a session lights every area it trains', () => {
  const pull = hologramGlow(['Other', 'Biceps', 'Back', 'Biceps', 'Back']);
  assertEquals(pull, [0, 1, 0, 1, 0, 0, 0, 0]);
  const legs = hologramGlow(['Quads', 'Hamstrings', 'Glutes', 'Calves']);
  assertEquals(legs.map((v) => v > 0), [false, false, false, false, false, true, true, true]);
});

Deno.test('the most trained area is the strongest, the others are softer but clear', () => {
  const push = hologramGlow(['Chest', 'Triceps', 'Upper Chest', 'Shoulders']);
  assertEquals(push[0], 1);
  for (const i of [2, 3]) assert(push[i] >= 0.55 && push[i] < 1, `area ${i} was ${push[i]}`);
  assertEquals(push[1], 0);
});

Deno.test('the map order is the order of the clip cells', () => {
  assertEquals([...HOLOGRAM_AREAS], ['chest', 'back', 'shoulders', 'arms', 'core', 'glutes', 'legs', 'calves']);
});

Deno.test('no exercises plays the body with nothing lit', () => {
  assertEquals(hologramGlow([]), NO_GLOW);
  assertEquals(hologramGlow([null, 'Neck', undefined]), [0, 0, 0, 0, 0, 0, 0, 0]);
});

Deno.test("only 'F' switches to the girl body", () => {
  assertEquals(hologramBody('F'), 'f');
  assertEquals(hologramBody('female'), 'f');
  assertEquals(hologramBody('M'), 'm');
  assertEquals(hologramBody(null), 'm');
  assertEquals(hologramBody('other'), 'm');
});

Deno.test('a two-word group goes to the area of its muscle, not of its first word', () => {
  assertEquals(
    ['Rear Delts', 'Upper Chest', 'Lower Back', 'Hip Flexors'].map(areaOfGroup),
    ['shoulders', 'chest', 'back', 'legs'],
  );
});
