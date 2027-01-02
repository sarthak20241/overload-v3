import { assert, assertEquals } from 'jsr:@std/assert';
import { BODY_TOP, bodyHeight, nameSize, photoHeight, topMuscles } from './share/recapLayout.ts';
import { titleWidth } from './todayTitle.ts';

Deno.test('a tall photo is 3:4, a wide one a square, an unknown size is 3:4', () => {
  assertEquals(photoHeight(3024, 4032), 1440);
  assertEquals(photoHeight(1080, 1920), 1440);
  assertEquals(photoHeight(4032, 3024), 1080);
  assertEquals(photoHeight(1000, 1200), 1296);
  assertEquals(photoHeight(0, 0), 1440);
});

Deno.test('every photo is 1080 to 1440 tall: the bodies and the name on the card stand on that', () => {
  for (const [w, h] of [[1, 20], [3, 4], [1, 1], [16, 9], [20, 1]]) {
    const tall = photoHeight(w, h);
    assert(tall >= 1080 && tall <= 1440, `${w}x${h}: ${tall}`);
  }
});

Deno.test('a short name is as big as it can be', () => {
  assertEquals(nameSize('Push Day', 480, 2), 124);
});

Deno.test('a long word makes the name smaller, never cut in two', () => {
  for (const name of ['Shoulders', 'Oberkörperkraft', 'Upper Body Hypertrophy', 'Full Body Strength and Conditioning', 'Ganzkörperkrafttraining', 'Ganzkörperkrafttraining für Fortgeschrittene']) {
    const size = nameSize(name, 424, 3);
    assert(size < 124, name);
    for (const word of name.split(' ')) assert(titleWidth(word, size) <= 424, `${word} at ${size}`);
  }
});

Deno.test('with no photo the bodies give way to the words, and never stand in them', () => {
  const all = { lead: true, note: true, muscles: true };
  assertEquals(bodyHeight('Push Day', 124, 920, { lead: false, note: false, muscles: true }), 1170);
  const size = nameSize('Upper Body Power', 920, 2);
  const wordsTop = 1540 - (2 * size * 1.02 + 66 + 66 + 62);
  assert(bodyHeight('Upper Body Power', size, 920, all) + BODY_TOP <= wordsTop + 20 + 1);
  assert(bodyHeight('Upper Body Power', size, 920, all) > 900);
});

Deno.test('the muscle line: most sets first, three at most, only what the body can show', () => {
  assertEquals(topMuscles({ Triceps: 3, Chest: 9, Shoulders: 6, Core: 1, Other: 12 }), ['Chest', 'Shoulders', 'Triceps']);
  assertEquals(topMuscles({ Cardio: 1, Chest: 0 }), []);
});
