// deno test --allow-all lib/namedActivities.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { cardioLine, namedCardio, namesYoga, sportsTitle, yogaAndCardioLine } from './namedActivities.ts';

const yoga = (t: string) => namesYoga([t]);
const cardio = (t: string) => namedCardio([t]);

Deno.test('yoga, when they name it', () => {
  assertEquals(yoga('Equipment: none, bodyweight only. I like yoga, tennis and swimming'), true);
  assertEquals(yoga('no equipment, yoga at home'), true);
  assertEquals(yoga('Yoga would help their lower back pain'), true);
  assertEquals(yoga('Yoga twice a week'), true);
  assertEquals(yoga("I don't lift heavy, yoga twice a week"), true);
  assertEquals(yoga("I don't lift much but I love yoga"), true);
  assertEquals(yoga("can't do barbells and I enjoy yoga"), true);
  assertEquals(namesYoga([null, undefined, '']), false);
  assertEquals(yoga('Equipment: full gym. Short sessions'), false);
});

Deno.test('yoga, when they say no to it', () => {
  for (const t of ['no yoga please', "I don't like yoga", 'I really don’t enjoy yoga', 'not a fan of yoga', 'yoga hurts my wrists', 'hate yoga', "yoga isn't for me", 'Avoids yoga', 'No jumping r yoga', "yoga doesn't help my back pain", 'no yoga, it does not help', "Yoga isn't safe for my back", 'yoga is not recommended', 'no swimming, yoga']) {
    assertEquals(yoga(t), false, t);
  }
  // One clear no wins over an older yes.
  assertEquals(namesYoga(['likes yoga', 'no yoga any more']), false);
});

Deno.test('sports, in the order they are offered', () => {
  assertEquals(cardio('I like yoga, tennis and swimming, and I cycle: biking to work'), ['swim', 'ride', 'tennis game']);
  assertEquals(cardio('runs on Sunday'), ['run']);
  assertEquals(cardio('no running, swimming'), []);
  assertEquals(cardio('no running, I love swimming'), ['swim']);
  assertEquals(cardio('no running but swimming is fine'), ['swim']);
  assertEquals(cardio('carb cycling, table tennis, I run out of time'), []);
  assertEquals(cardio('running hurts my knee'), []);
  assertEquals(cardio('no running or swimming'), []);
  assertEquals(cardio('Dislikes swimming'), []);
  assertEquals(cardio('no yoga, swimming'), []);
  assertEquals(cardio('cycling is not my thing'), []);
  assertEquals(cardio('running is not a problem'), ['run']);
});

Deno.test('the rest-day line', () => {
  assertEquals(cardioLine(['swim', 'ride', 'run']), 'A swim or ride fits today.');
  assertEquals(cardioLine(['run']), 'A run fits today.');
  assertEquals(cardioLine([]), 'A walk fits today.');
  assertEquals(cardioLine(['swim', 'ride'], true), 'A swim or ride fits too.');
});

Deno.test('yoga and a sport share one line', () => {
  assertEquals(yogaAndCardioLine(['swim', 'ride', 'walk'], false), 'Add yoga, swim or ride');
  assertEquals(yogaAndCardioLine(['swim', 'tennis game'], true), 'Yoga, swim or tennis today');
  assertEquals(yogaAndCardioLine([], true), 'Yoga or a walk today');
  assertEquals(yogaAndCardioLine(['tennis game'], false), 'Add yoga or a tennis game');
  assertEquals(sportsTitle(['swim', 'ride', 'tennis game', 'walk']), 'Swim, ride or tennis');
  assertEquals(sportsTitle(['run', 'walk']), 'Run or walk');
  assertEquals(sportsTitle([]), 'Walk');
});
