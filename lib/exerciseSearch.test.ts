/**
 * Exercise search (lib/exerciseSearch).
 * Run: deno test --allow-all --unstable-sloppy-imports lib/exerciseSearch.test.ts
 *
 * The rows are real catalog rows, with the ones that used to win by accident
 * ("Hurdle Hops" for "rdl") or stand in front ("Barbell Guillotine Bench Press").
 */
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { EXERCISE_LIBRARY } from './exercises';
import { BODY_PARTS, OTHER_NAMES, searchExercises, stem, trainsGroup, usesEquipment, type SearchableExercise } from './exerciseSearch';

const row = (line: string): SearchableExercise => {
  const [name, muscle_group, category, target_muscle, needs] = line.split('~');
  return { name, muscle_group, category, target_muscle, equipment: needs ? needs.split('+') : [] };
};
const CATALOG = `Ab Crunch~Core~Bodyweight~Abs~
Abs Crunches (Machine)~Other~Machine~Abs~machine
Band Good Morning~Hamstrings~Cable~Hamstrings~bands
Barbell Guillotine Bench Press~Chest~Barbell~Upper Chest~barbell+rack+bench
Bench Press~Chest~Barbell~Mid Chest~barbell+rack+bench
Bicep Curl~Other~Other~Biceps~barbell|dumbbells
Boat Pose~Other~Bodyweight~Other~
Bulgarian Split Squat~Quads~Dumbbell~Quads~dumbbells
Butterfly~Chest~Machine~Mid Chest~machine
Butterfly Pose~Other~Bodyweight~Other~
Cable Fly~Chest~Cable~Mid Chest~cable
Close-grip Bench Press~Triceps~Barbell~Triceps~barbell+rack+bench
Deadlift~Back~Barbell~Lower Back~barbell
Dumbbell Bench Press~Chest~Dumbbell~Mid Chest~dumbbells+bench
Farmer's Walk~Biceps~Other~Grip~dumbbells|kettlebell
Goblet Squat~Other~Other~Quads~dumbbells|kettlebell
Hammer Grip Incline DB Bench Press~Chest~Dumbbell~Upper Chest~dumbbells+bench
Hip Thrust~Glutes~Barbell~Glute Max~barbell+bench
Hurdle Hops~Hamstrings~Other~Quads~special
Incline Dumbbell Press~Chest~Dumbbell~Upper Chest~dumbbells+bench
Kettlebell Dead Clean~Hamstrings~Dumbbell~Hamstrings~kettlebell
Lat Pulldown~Back~Cable~Lats~cable
Lateral Raise~Shoulders~Dumbbell~Side Delts~dumbbells
Leg Curl~Hamstrings~Machine~Hamstrings~machine
Leg Press~Quads~Machine~Quads~machine
One-Arm Dumbbell Row~Back~Dumbbell~Lats~dumbbells
Overhead Press~Shoulders~Barbell~Front Delts~barbell
Pull-up~Back~Bodyweight~Lats~pull_up_bar
Pull-ups~Other~Other~Lats~pull_up_bar
Push-up~Chest~Bodyweight~Mid Chest~
Rear Delt Fly~Shoulders~Dumbbell~Rear Delts~dumbbells
Romanian Deadlift~Hamstrings~Barbell~Hamstrings~barbell
Skull Crusher~Triceps~Barbell~Triceps Long Head~barbell+bench
Squat~Quads~Barbell~Quads~barbell+rack
Squat Jerk~Quads~Barbell~Quads~barbell
Stationary Bike~Cardio~Machine~Cardio~cardio_machine
Swimming~Cardio~Other~Cardio~
Tricep Pushdown~Triceps~Cable~Triceps Lateral Head~cable
V-Bar Pullup~Back~Bodyweight~Lats~pull_up_bar`.split('\n').map(row);

const find = (q: string, opts = {}) => searchExercises(q, CATALOG, opts).results.map((e) => e.name);
const top = (q: string, name: string) => assertEquals(find(q)[0], name, `"${q}" gave ${find(q).slice(0, 4).join(', ')}`);

Deno.test('searches that found nothing before', () => {
  top('ohp', 'Overhead Press');
  top('lats', 'Lat Pulldown');
  top('incline db press', 'Incline Dumbbell Press');
  top('bicep curls', 'Bicep Curl');
  top('benchpress', 'Bench Press');
  top('dead lift', 'Deadlift');
  top('lat pull down', 'Lat Pulldown');
  top('hip thurst', 'Hip Thrust');
  top('chest fly', 'Butterfly');
  assert(find('delts').includes('Rear Delt Fly') && find('delts').includes('Lateral Raise'));
});

Deno.test('the exact name comes first', () => {
  // "Pull-ups" and "Pull-up" are one name here: either may lead.
  for (const e of CATALOG) if (e.name !== 'Pull-ups') top(e.name, e.name);
  top('bench press', 'Bench Press');
  top('squats', 'Squat');
});

Deno.test('spaces, hyphens and plurals give the same list', () => {
  const pull = find('pull up').slice(0, 3);
  assertEquals(pull, ['Pull-up', 'Pull-ups', 'V-Bar Pullup']);
  for (const q of ['pullup', 'pull-up', 'Pull Ups', 'pullups']) assertEquals(find(q).slice(0, 3), pull, q);
});

Deno.test('a word matches from its start, never from its middle', () => {
  assertEquals(find('rdl'), ['Romanian Deadlift']);
  assertEquals(find('urdle'), []);
});

Deno.test('a finished plural is not the start of a longer word', () => {
  assert(!find('lats').includes('Lateral Raise'));
  assert(find('lat').includes('Lateral Raise'));
  assert(!find('lat').includes('Tricep Pushdown'), 'the lateral head of the triceps is not a lat');
});

Deno.test('words in any order, with the equipment as one of them', () => {
  top('dumbbell bench', 'Dumbbell Bench Press');
  top('bench dumbbell', 'Dumbbell Bench Press');
  top('barbell squat', 'Squat');
  top('single arm row', 'One-Arm Dumbbell Row');
  top('press ups', 'Push-up');
  top('farmers carry', "Farmer's Walk");
});

Deno.test('every other name can be reached: its key is in the form a typed word gets', () => {
  for (const key of [...Object.keys(OTHER_NAMES), ...Object.keys(BODY_PARTS)]) {
    assertEquals(key.split(' ').map(stem).join(' '), key);
  }
  const shrug = row('Barbell Shrug~Back~Barbell~Traps~barbell');
  assertEquals(searchExercises('trapezius', [shrug]), { results: [shrug], closest: false });
});

Deno.test('a body part finds what trains it', () => {
  const legs = find('legs');
  for (const n of ['Squat', 'Leg Press', 'Romanian Deadlift', 'Hip Thrust']) assert(legs.includes(n), n);
  assert(!legs.includes('Bench Press'));
  assert(find('abs').includes('Ab Crunch'));
  assert(find('forearms').includes("Farmer's Walk"));
  assert(!find('forearms').includes('Close-grip Bench Press'));
});

Deno.test('"dumbell" in a name someone made reads as dumbbell', () => {
  const own = { name: 'lower forearm dumbell', muscle_group: 'Forearms', category: 'Other' };
  assertEquals(searchExercises('dumbbell forearm', [own]), { results: [own], closest: false });
});

Deno.test('yoga finds the poses', () => assertEquals(find('yoga').sort(), ['Boat Pose', 'Butterfly Pose']));

Deno.test('typing mistakes only count when nothing matches as typed', () => {
  assertEquals(searchExercises('sqaut', CATALOG).closest, true);
  top('sqaut', 'Squat');
  top('dumbell bench press', 'Dumbbell Bench Press');
  assertEquals(searchExercises('squat', CATALOG).closest, false);
  assertEquals(searchExercises('zzzz', CATALOG), { results: [], closest: false });
  assertEquals(find('xy'), []);
});

Deno.test('each letter on the way to a name keeps that name in the list', () => {
  for (const name of ['Bench Press', 'Romanian Deadlift', "Farmer's Walk", 'Pull-ups', 'Leg Press']) {
    for (let n = 1; n <= name.length; n += 1) {
      const { results, closest } = searchExercises(name.slice(0, n), CATALOG);
      assert(!closest && results.some((e) => e.name === name), `"${name.slice(0, n)}" lost ${name}`);
    }
  }
});

Deno.test('done before moves up, but never past the exact name', () => {
  assertEquals(find('squat').slice(0, 3), ['Squat', 'Bulgarian Split Squat', 'Squat Jerk']);
  const lastDone = new Map([['squat jerk', Date.now()]]);
  assertEquals(find('squat', { lastDone }).slice(0, 3), ['Squat', 'Squat Jerk', 'Bulgarian Split Squat']);
});

Deno.test('no query keeps the list and its order', () => {
  assertEquals(searchExercises('  ', CATALOG).results, CATALOG);
  assertEquals(searchExercises('-', CATALOG).results, CATALOG);
});

Deno.test('equipment filter goes by the label, and by the category when there is none', () => {
  const by = (f: Parameters<typeof usesEquipment>[1]) => CATALOG.filter((e) => usesEquipment(e, f)).map((e) => e.name);
  assertEquals(by('Kettlebell'), ["Farmer's Walk", 'Goblet Squat', 'Kettlebell Dead Clean']);
  assertEquals(by('Bands'), ['Band Good Morning']);
  assert(!by('Dumbbell').includes('Kettlebell Dead Clean'));
  assert(by('Machine').includes('Stationary Bike'));
  assert(by('Bodyweight').includes('Pull-ups') && !by('Bodyweight').includes('Swimming'));
  const own = { name: 'My Kettlebell Thing', muscle_group: 'Core', category: 'Other' };
  assert(usesEquipment(own, 'Kettlebell') && !usesEquipment(own, 'Bands'));
  assert(EXERCISE_LIBRARY.filter((e) => usesEquipment(e, 'Barbell')).length > 5);
});

Deno.test('a row filed under Other counts for its muscle', () => {
  const goblet = CATALOG.find((e) => e.name === 'Goblet Squat')!;
  assert(trainsGroup(goblet, 'Quads') && trainsGroup(goblet, 'Other') && !trainsGroup(goblet, 'Glutes'));
  const pull = CATALOG.find((e) => e.name === 'Pull-ups')!;
  assert(trainsGroup(pull, 'Back'));
  const own = { name: 'My press', muscle_group: 'Front Delts', category: 'Other' };
  assert(trainsGroup(own, 'Shoulders') && trainsGroup(own, 'Front Delts') && !trainsGroup(own, 'Chest'));
});

Deno.test('a search of only marks shows the whole list, and a very long one still ends', () => {
  const list = [row('Bench Press~Chest~Barbell~Mid Chest~barbell,flat_bench'), row('Barbell Shrug~Back~Barbell~Traps~barbell')];
  for (const q of ['--', ' ', '()', '"']) assertEquals(searchExercises(q, list), { results: list, closest: false });
  const long = 'db ohp rdl bb kb arms legs pull up '.repeat(40);
  assertEquals(searchExercises(long, list).results, []);
});
