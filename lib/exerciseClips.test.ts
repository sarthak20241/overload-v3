// Run with: deno test --allow-all lib/exerciseClips.test.ts
//
// Which clip an exercise shows. Every clip is bundled in the app at 400 px, so
// it plays at once and offline. Cloudflare R2 holds a sharp 720 px copy of each
// clip, plus clips added after the build. The manifest on R2 says which clips
// exist there and at which revision, so a re-cut clip gets a new URL.

import { assert, assertEquals } from 'jsr:@std/assert@1';
import { CLIP_OTHER_NAMES, clipNameIndex, clipSources, clipUrl, findClipId, manifestIsStale, normClipName, parseClipManifest, type ClipManifest } from './exerciseClipPick.ts';

const BASE = 'https://clips.example.dev';
const BUNDLED = new Map<string, number>([['bench', 101]]);
const bundled = (id: string) => BUNDLED.get(id) ?? null;
const manifest: ClipManifest = { clips: { bench: 2, rdl: 1 }, info: {}, fetchedAt: 0 };

Deno.test('a bundled clip comes first when nothing sharper is wanted', () => {
  assertEquals(clipSources('bench', { bundled, manifest, base: BASE, hd: false }), [{ kind: 'bundled', asset: 101 }]);
});

Deno.test('the big view puts the sharp R2 copy first, the bundled one behind it', () => {
  assertEquals(clipSources('bench', { bundled, manifest, base: BASE, hd: true }), [
    { kind: 'remote', uri: `${BASE}/720/bench.mp4?r=2` },
    { kind: 'bundled', asset: 101 },
  ]);
});

Deno.test('a clip added after the build comes from R2 at 400 px in lists', () => {
  assertEquals(clipSources('rdl', { bundled, manifest, base: BASE, hd: false }), [{ kind: 'remote', uri: `${BASE}/400/rdl.mp4?r=1` }]);
});

Deno.test('a clip added after the build comes from R2 at 720 px in the big view', () => {
  assertEquals(clipSources('rdl', { bundled, manifest, base: BASE, hd: true }), [{ kind: 'remote', uri: `${BASE}/720/rdl.mp4?r=1` }]);
});

Deno.test('no clip anywhere means no sources, so the screen shows its fallback', () => {
  assertEquals(clipSources('plank', { bundled, manifest, base: BASE, hd: true }), []);
});

Deno.test('without R2 (no base URL or no manifest yet) only the bundled clip is used', () => {
  assertEquals(clipSources('bench', { bundled, manifest, base: '', hd: true }), [{ kind: 'bundled', asset: 101 }]);
  assertEquals(clipSources('bench', { bundled, manifest: null, base: BASE, hd: true }), [{ kind: 'bundled', asset: 101 }]);
  assertEquals(clipSources('rdl', { bundled, manifest: null, base: BASE, hd: true }), []);
});

Deno.test('clip URLs carry the revision, so a re-cut clip is never served from an old cache', () => {
  assertEquals(clipUrl(BASE + '/', 'bench', 720, 3), `${BASE}/720/bench.mp4?r=3`);
});

Deno.test('the manifest parser keeps only whole positive revisions and drops junk', () => {
  const m = parseClipManifest({ v: 1, clips: { a: 1, b: 0, c: '2', d: 2.5, e: 4 } }, 99);
  assertEquals(m, { clips: { a: 1, e: 4 }, info: {}, fetchedAt: 99 });
  assertEquals(parseClipManifest(null, 1), null);
  assertEquals(parseClipManifest({ clips: 'x' }, 1), null);
  assertEquals(parseClipManifest('{"clips":{"a":1}}', 5), { clips: { a: 1 }, info: {}, fetchedAt: 5 });
  assertEquals(parseClipManifest('not json', 5), null);
});

Deno.test('the manifest is fetched again after 12 hours, not before', () => {
  const H = 60 * 60 * 1000;
  assertEquals(manifestIsStale(null, 0), true);
  assertEquals(manifestIsStale({ clips: {}, info: {}, fetchedAt: 0 }, 11 * H), false);
  assertEquals(manifestIsStale({ clips: {}, info: {}, fetchedAt: 0 }, 12 * H), true);
});

// Most screens know an exercise by name only (the picker, the built-in library,
// Drona's replies), so a clip is found by catalog id first and by name second.
const INDEX = clipNameIndex({ bench: 'Bench Press', pull: 'Pull-Up', row: 'Seated Cable Rows' });
const has = (id: string) => ['bench', 'pull', 'row'].includes(id);

Deno.test('a clip is found by its catalog id', () => {
  assertEquals(findClipId({ id: 'bench', name: 'Whatever' }, has, INDEX), 'bench');
});

Deno.test('with no usable id, the name finds it: case, hyphens and a plural "s" do not matter', () => {
  assertEquals(findClipId({ id: 'lib-3', name: 'bench press' }, has, INDEX), 'bench');
  assertEquals(findClipId({ name: 'Pull Ups' }, has, INDEX), 'pull');
  assertEquals(findClipId({ name: 'pull-up' }, has, INDEX), 'pull');
  assertEquals(findClipId({ name: 'Seated Cable Row' }, has, INDEX), 'row');
});

// "Squats - With Bands" (a band under the feet) and "Squat with Bands" (a barbell
// with bands) are two moves whose names read alike once normalized.
Deno.test('two exercises whose names read alike each keep their own clip', () => {
  const two = clipNameIndex({ feet: 'Squats - With Bands', bar: 'Squat with Bands' });
  const all = () => true;
  assertEquals(findClipId({ name: 'Squats - With Bands' }, all, two), 'feet');
  assertEquals(findClipId({ name: 'Squat with Bands' }, all, two), 'bar');
  assertEquals(findClipId({ name: ' squat with bands ' }, all, two), 'bar');
});

Deno.test('a different exercise never borrows a clip', () => {
  assertEquals(findClipId({ name: 'Incline Bench Press' }, has, INDEX), null);
  assertEquals(findClipId({ name: 'Bench' }, has, INDEX), null);
  assertEquals(findClipId({ name: '' }, has, INDEX), null);
  assertEquals(findClipId({}, has, INDEX), null);
});

Deno.test('names are compared without case, punctuation or a trailing plural', () => {
  assertEquals(normClipName('  Pull-Ups '), 'pull up');
  assertEquals(normClipName('Triceps Dips'), 'tricep dip');
  assertEquals(normClipName('Press'), 'press');
});

// A clip added after the build has no bundled name or poster, so the manifest
// carries its catalog name and stage (white or dark). Without them a row could
// not find it by name and the tile would get the wrong background.
Deno.test('the manifest keeps each clip its name and stage, and drops broken ones', () => {
  const m = parseClipManifest({
    v: 1,
    clips: { a: 1, b: 2 },
    info: { a: ['Romanian Deadlift', 'd'], b: ['Hip Thrust', 'x'], c: ['Not listed', 'w'], d: 'junk' },
  }, 7);
  assertEquals(m, { clips: { a: 1, b: 2 }, info: { a: ['Romanian Deadlift', 'd'] }, fetchedAt: 7 });
});

Deno.test('a manifest with no info still parses, with an empty info map', () => {
  assertEquals(parseClipManifest({ clips: { a: 1 } }, 3), { clips: { a: 1 }, info: {}, fetchedAt: 3 });
});

// Two catalog rows can normalize to one name (Pull-up / Pull-ups, Hammer Curl /
// Hammer Curls). A name lookup then gives the first id, so every such pair must
// be the same exercise with the same clip: never two different movements that
// happen to share a normalized name. The one exception is listed here: two moves
// that the exact name keeps apart (see clipNameIndex).
const TOLD_APART_BY_EXACT_NAME = ['squat with band'];
Deno.test('catalog names that normalize alike always share the same clip source', () => {
  type Recipe = { name: string; src: string; start?: number; end?: number; env?: unknown; vf?: string };
  const recipes: Record<string, Recipe> = JSON.parse(
    Deno.readTextFileSync(new URL('../scripts/exercise-clips/recipes.json', import.meta.url)),
  );
  const byName = new Map<string, string[]>();
  for (const [id, r] of Object.entries(recipes)) {
    const key = normClipName(r.name);
    byName.set(key, [...(byName.get(key) ?? []), id]);
  }
  const source = (r: Recipe) => JSON.stringify([r.src, r.start ?? null, r.end ?? null, r.env ?? null, r.vf ?? null]);
  const clashes: string[] = [];
  for (const [key, ids] of byName) {
    const sources = new Set(ids.map((id) => source(recipes[id])));
    if (sources.size > 1 && !TOLD_APART_BY_EXACT_NAME.includes(key)) clashes.push(`${key}: ${ids.map((id) => recipes[id].name).join(' / ')}`);
  }
  assertEquals(clashes, []);
});

// Drona and people say "Barbell Bench Press"; the catalog clip is "Bench Press".
// Reads the build's own clip list as text: the file itself needs Metro.
Deno.test('every other name leads to a clip the build has, and to one exercise only', async () => {
  const src = await Deno.readTextFile(new URL('./exerciseClips.bundled.ts', import.meta.url));
  const info = src.slice(src.indexOf('CLIP_INFO'));
  const names: Record<string, string> = {};
  for (const m of info.matchAll(/['"]([^'"]+)['"]:\s*\["([^"]+)"/g)) names[m[1]] = m[2];
  const index = clipNameIndex(names);
  const taken = new Map<string, string>();
  for (const [catalog, others] of Object.entries(CLIP_OTHER_NAMES)) {
    const id = index.get(normClipName(catalog));
    assert(id, `no clip is called ${catalog}`);
    for (const other of others) {
      const key = normClipName(other);
      assertEquals(findClipId({ name: other }, () => false, index), id, other);
      assert(!index.has(key), `${other} is a catalog name of its own`);
      assert(!taken.has(key), `${other} is listed twice`);
      taken.set(key, catalog);
    }
  }
  // Near matches stay apart.
  const jeffersonCurl = findClipId({ name: 'Jefferson Curl' }, () => false, index);
  assertEquals(names[jeffersonCurl!], 'Jefferson Curl');
  assert(findClipId({ name: 'Jefferson Squat' }, () => false, index) !== jeffersonCurl, 'the squat has its own clip or none');
  assertEquals(findClipId({ name: 'Curtsy Lunge' }, () => false, index), null);
  const smithRdl = findClipId({ name: 'Romanian Deadlift (Smith Machine)' }, () => false, index);
  assertEquals(names[smithRdl!], 'Smith Machine Romanian Deadlift');
});

Deno.test('a still on a sheet belongs to one clip, inside the grid of a picture the app holds', async () => {
  const src = await Deno.readTextFile(new URL('./exerciseClips.bundled.ts', import.meta.url));
  const sheets = [...src.matchAll(/require\('\.\.\/(assets\/exercise-clips\/posters\/moves-\d+\.jpg)'\)/g)].map((m) => m[1]);
  for (const s of sheets) assert((await Deno.stat(new URL(`../${s}`, import.meta.url))).isFile, s);
  const cells = [...src.matchAll(/'([0-9a-f-]{36})': \[SHEETS\[(\d+)\], (\d+)\]/g)];
  const side = Number(/SHEET_SIDE = (\d+)/.exec(src)?.[1]);
  // A sheet is side x side stills of 200 px: a JPEG's size is in its SOF header.
  for (const s of sheets) {
    const jpg = await Deno.readFile(new URL(`../${s}`, import.meta.url));
    let at = 2;
    while (jpg[at + 1] < 0xc0 || jpg[at + 1] > 0xc2) at += 2 + jpg[at + 2] * 256 + jpg[at + 3];
    assertEquals([jpg[at + 5] * 256 + jpg[at + 6], jpg[at + 7] * 256 + jpg[at + 8]], [side * 200, side * 200], s);
  }
  assert(cells.length >= 48, `${cells.length} stills on sheets`);
  for (const [, id, sheet, cell] of cells) assert(+sheet < sheets.length && +cell < side * side, id);
  // Two ids may share a cell only when they share the clip too (Hammer Curl, Hammer Curls).
  const clip = new Map([...src.matchAll(/'([0-9a-f-]{36})': require\('[^']*\/([0-9a-f-]{36})\.mp4'\)/g)].map((m) => [m[1], m[2]]));
  const clipOfCell = new Map<string, string>();
  for (const [, id, sheet, cell] of cells) {
    const at = `${sheet}/${cell}`;
    assertEquals(clipOfCell.get(at) ?? clip.get(id), clip.get(id), `${at}: ${id}`);
    clipOfCell.set(at, clip.get(id)!);
  }
  assertEquals(new Set(clipOfCell.values()).size, clipOfCell.size);
});

// Moves people log under a name of their own: no catalog row has them, so the
// name is the only way to their clip (made 2026-12-21, ids from the name).
Deno.test('moves people type in by hand find their clip by name', async () => {
  const src = await Deno.readTextFile(new URL('./exerciseClips.bundled.ts', import.meta.url));
  const names: Record<string, string> = {};
  for (const m of src.slice(src.indexOf('CLIP_INFO')).matchAll(/['"]([^'"]+)['"]:\s*\["([^"]+)"/g)) names[m[1]] = m[2];
  const index = clipNameIndex(names);
  const want: Record<string, string[]> = {
    'Dragon Flag': ['Dragon Fly', 'Dragon flags'],
    'Single Leg Romanian Deadlift': ['Single-Leg Romanian Deadlifts', 'Single-Leg RDL'],
    'Chest Supported Lateral Raise': ['Dumbell Lateral Raises on Incline', 'Incline Dumbbell Lateral Raise', 'Chest-Supported Lateral Raises'],
    'Neutral Grip Pull-up': ['Neutral-Grip Pull-Ups'],
    'Lying Leg Raise': ['Lying Leg Raises'],
    'Hip Flexor Stretch': ['Kneeling Hip Flexor Stretch'],
    'Wall Push-Up': ['Wall push ups'],
    'Bayesian Curl': ['Bayesian curls', 'Behind the Back Curl (Cable)'],
    // Made 2026-12-23.
    'Dumbbell Romanian Deadlift': ['Romanian Deadlift (Dumbbell)', 'Dumbbell RDL'],
    'Chest Supported Row': ['Chest-Supported Rows', 'Chest Supported Machine Row'],
    'Cable Hip Abduction': ['Cable Glute Abduction'],
    'Heel Taps': ['Heel tap', 'Alternate Heel Touchers'],
    'Superman': ['Supermans'],
    'Wall Slide': ['Wall Slides'],
    'Dead Hang': ['dead hang'],
    'Back Extension (Machine)': ['Back Extension Machine'],
    'Bulgarian Split Squat (Dumbbell)': ['Dumbbell Bulgarian Split Squat'],
    'Kneeling Push Up': ['Knee Push Up'],
    'Leg Press Horizontal (Machine)': ['Horizontal Leg Press'],
    'Cable Triceps Kickback': ['Triceps Kickback (Cable)'],
    'Weighted Hyperextension': ['Back Extension (Weighted Hyperextension)', 'Hyperextension Weighted', 'Weighted Back Extension'],
    'Wide Grip Seated Row': ['Seated Cable Row - Bar Wide Grip', 'Wide Grip Seated Cable Row'],
    'Single Leg Press': ['Single Leg Leg Press'],
    'Pull Up (Assisted)': ['Assisted Pull Up (Machine)', 'Machine Assisted Pull Up'],
    'Standing Long Jump': ['Broad Jump'],
    'Log Lift': ['Strongman Log Lift'],
    'Kneeling Jump Squat': ['Barbell Kneeling Jump Squat'],
    'Split Snatch': ['Barbell Split Snatch'],
    'Split Clean': ['Barbell Split Clean'],
    'Vertical Swing': ['Dumbbell Vertical Swing'],
    'Snatch Balance': ['Barbell Snatch Balance'],
    'Car Drivers': ['Plate Car Drivers'],
    'Gorilla Chin/Crunch': ['Gorilla Chin'],
    'Split Jerk': ['Barbell Split Jerk'],
    'Squat Jerk': ['Barbell Squat Jerk'],
    'Single-Arm Linear Jammer': ['Single-Arm Landmine Jammer'],
    'Power Jerk': ['Barbell Power Jerk'],
    'Clean': ['Barbell Clean'],
    'Cuban Press': ['Dumbbell Cuban Press'],
    'Clean from Blocks': ['Block Clean'],
    'Deadlift with Bands': ['Banded Deadlift'],
    'Hang Snatch': ['Barbell Hang Snatch'],
    'Bradford/Rocky Presses': ['Seated Bradford Press'],
    'Sumo Deadlift with Bands': ['Banded Sumo Deadlift'],
    'Rack Pull with Bands': ['Banded Rack Pull'],
    'Two-Arm Kettlebell Clean': ['Double Kettlebell Clean'],
    'Muscle Snatch': ['Barbell Muscle Snatch'],
    'Landmine Linear Jammer': ['Landmine Jammer'],
    'Close-Grip EZ-Bar Curl with Band': ['EZ-Bar Curl with Band'],
    'Side To Side Chins': ['Side To Side Chin-Up'],
    'Axle Deadlift': ['Axle Bar Deadlift'],
    'External Rotation': ['Side-Lying External Rotation'],
    'Seated Head Harness Neck Resistance': ['Neck Harness Extension'],
    'Finger Curls': ['Barbell Finger Curl'],
    'Floor Press with Chains': ['Chain Floor Press'],
    'Gironda Sternum Chins': ['Sternum Chin-Up'],
    'Squat with Chains': ['Chain Squat'],
    'Good Morning off Pins': ['Pin Good Morning'],
    'Press Sit-Up': ['Barbell Press Sit-Up'],
    'Lying Close-Grip Bar Curl On High Pulley': ['Lying High Pulley Curl'],
    'Front Raise And Pullover': ['Barbell Front Raise And Pullover'],
    'Hip Flexion with Band': ['Banded Hip Flexion'],
    'Seated Two-Arm Palms-Up Low-Pulley Wrist Curl': ['Seated Low-Pulley Wrist Curl'],
    'Rocking Standing Calf Raise': ['Rocking Calf Raise'],
    'Smith Incline Shoulder Raise': ['Smith Machine Incline Shoulder Raise'],
    'Leverage Deadlift': ['Leverage Machine Deadlift'],
    'Natural Glute Ham Raise': ['Bodyweight Glute Ham Raise'],
    'Sled Row': ['Standing Sled Row'],
    'Dumbbell Incline Shoulder Raise': ['Incline Dumbbell Shoulder Raise'],
    'Calf-Machine Shoulder Shrug': ['Calf Machine Shrug'],
    'Barbell Incline Shoulder Raise': ['Incline Barbell Shoulder Raise'],
    'Seated One-Arm Dumbbell Palms-Up Wrist Curl': ['One Arm Dumbbell Wrist Curl'],
    'Lying High Bench Barbell Curl': ['Prone High Bench Barbell Curl'],
    'Seated Close-Grip Concentration Barbell Curl': ['Barbell Concentration Curl'],
    'Clean Shrug': ['Clean Grip Shrug'],
    'One-Arm Kettlebell Jerk': ['Single Arm Kettlebell Jerk'],
    'Snatch Shrug': ['Snatch Grip Shrug'],
    'Palms-Up Barbell Wrist Curl Over A Bench': ['Barbell Wrist Curl Over Bench'],
    'Wide-Grip Decline Barbell Pullover': ['Decline Barbell Pullover'],
    'Side Jackknife': ['Lying Side Jackknife'],
    'Kettlebell Seesaw Press': ['Double Kettlebell Seesaw Press'],
    'Straight Raises on Incline Bench': ['Prone Incline Barbell Front Raise'],
    'See-Saw Press (Alternating Side Press)': ['See Saw Press'],
    'One-Arm Side Deadlift': ['Barbell Suitcase Deadlift'],
    'Lying Machine Squat': ['Lying Squat Machine'],
    'Leverage Decline Chest Press': ['Plate Loaded Decline Chest Press'],
    'Standing One-Arm Dumbbell Curl Over Incline Bench': ['One Arm Dumbbell Curl Over Incline Bench'],
    'Oblique Crunches - On The Floor': ['Side Lying Oblique Crunch'],
    'One-Arm Kettlebell Para Press': ['Kettlebell Para Press'],
    'Smith Machine One-Arm Upright Row': ['One Arm Smith Machine Upright Row'],
    'One-Arm Overhead Kettlebell Squats': ['One Arm Kettlebell Overhead Squat'],
    'Close-Grip Standing Barbell Curl': ['Close Grip Barbell Curl'],
    'Standing Inner-Biceps Curl': ['Dumbbell Inner Biceps Curl'],
    'Bent Over Low-Pulley Side Lateral': ['Bent Over Low Cable Lateral Raise'],
    'Low Pulley Row To Neck': ['Seated Low Cable Row to Neck'],
    'One-Arm Kettlebell Military Press To The Side': ['One Arm Kettlebell Side Press'],
    'Weighted Ball Hyperextension': ['Weighted Stability Ball Back Extension'],
    'Kneeling Cable Triceps Extension': ['Kneeling Cable Overhead Triceps Extension'],
    'Double Kettlebell Windmill': ['Two Kettlebell Windmill'],
    'Oblique Crunches': ['Feet Up Oblique Crunch'],
    'Bent Over One-Arm Long Bar Row': ['Bent Over One Arm Landmine Row'],
    'Weighted Ball Side Bend': ['Weighted Stability Ball Side Bend', 'Weighted Swiss Ball Side Bend'],
    'Lying One-Arm Lateral Raise': ['Prone One Arm Lateral Raise'],
    'Two-Arm Kettlebell Jerk': ['Double Kettlebell Push Jerk'],
    'Middle Back Shrug': ['Incline Dumbbell Middle Back Shrug'],
    'Side Laterals to Front Raise': ['Front Raise to Lateral Raise'],
    'Standing Bradford Press': ['Bradford Press', 'Barbell Bradford Press'],
    'Snatch Deadlift': ['Snatch Grip Deadlift', 'Barbell Snatch Grip Deadlift'],
    'Standing Palm-In One-Arm Dumbbell Press': ['Standing Neutral Grip One Arm Dumbbell Press'],
    'Double Kettlebell Jerk': ['Kettlebell Double Jerk'],
    'Elevated Back Lunge': ['Deficit Reverse Lunge', 'Barbell Deficit Reverse Lunge'],
    'Seated Barbell Twist': ['Barbell Seated Twist'],
    'Reverse Triceps Bench Press': ['Reverse Grip Bench Press', 'Reverse Grip Triceps Bench Press'],
    'Jerk Dip Squat': ['Jerk Dip'],
    'Single Dumbbell Raise': ['Two Hand Dumbbell Front Raise'],
    'One Arm Floor Press': ['One Arm Barbell Floor Press'],
    'Power Snatch from Blocks': ['Block Power Snatch'],
    'Frankenstein Squat': ['Zombie Squat', 'Zombie Front Squat'],
    'Alternating Kettlebell Press': ['Kettlebell Alternating Press'],
    'Kneeling Squat': ['Barbell Kneeling Squat'],
    'Clean Deadlift': ['Barbell Clean Deadlift'],
    'Snatch Pull': ['Barbell Snatch Pull'],
    'Push Press - Behind the Neck': ['Behind the Neck Push Press'],
    'Upright Row - With Bands': ['Band Upright Row', 'Resistance Band Upright Row'],
    'Barbell Side Split Squat': ['Side Split Squat'],
    'Romanian Deadlift from Deficit': ['Deficit Romanian Deadlift'],
    'Clean Pull': ['Barbell Clean Pull'],
    'Weighted Jump Squat': ['Barbell Jump Squat'],
    'Seated Palms-Down Barbell Wrist Curl': ['Seated Barbell Reverse Wrist Curl'],
    'Mixed Grip Chin': ['Mixed Grip Chin-Up'],
    'Standing Palms-In Dumbbell Press': ['Neutral Grip Dumbbell Shoulder Press'],
    'Barbell Shrug Behind The Back': ['Behind The Back Barbell Shrug'],
    'Isometric Chest Squeezes': ['Standing Palm Press'],
    'Cable Russian Twists': ['Stability Ball Cable Russian Twist'],
    'Monster Walk': ['Banded Monster Walk'],
    'Standing Towel Triceps Extension': ['Towel Triceps Extension'],
    'Floor Glute-Ham Raise': ['Partner Glute-Ham Raise'],
    'Pallof Press With Rotation': ['Pallof Press with Twist'],
    'Alternating Renegade Row': ['Kettlebell Renegade Row'],
    'Dumbbell One-Arm Shoulder Press': ['Single-Arm Dumbbell Shoulder Press', 'One-Arm Dumbbell Shoulder Press'],
    'Deficit Deadlift': ['Barbell Deficit Deadlift'],
    'Hyperextensions With No Hyperextension Bench': ['Bench Back Extension'],
    'Cocoons': ['Cocoon Crunch'],
    'Two-Arm Kettlebell Row': ['Kettlebell Bent Over Row', 'Double Kettlebell Row'],
    'Kettlebell Windmill': ['Windmill (Kettlebell)'],
    'Power Snatch': ['Barbell Power Snatch'],
    'Body Tricep Press': ['Bodyweight Triceps Extension'],
    'One-Arm Kettlebell Swings': ['Single-Arm Kettlebell Swing'],
    'Leverage Iso Row': ['Iso-Lateral Row (Machine)', 'Iso-Lateral Row'],
    'Alternating Kettlebell Row': ['Gorilla Row', 'Kettlebell Gorilla Row'],
    'One-Arm Long Bar Row': ['Single-Arm Landmine Row', 'One-Arm Landmine Row'],
    'Bent Over Two-Arm Long Bar Row': ['Landmine Row'],
    'Floor Y Raise': ['Prone Y Raise'],
    'Push-Up Wide': ['Wide Push-Up', 'Wide-Grip Push-Up'],
    'Belt Squat': ['Belt Squat (Machine)'],
    'B-Stance Romanian Deadlift': ['B-Stance RDL', 'Kickstand RDL', 'Kickstand Romanian Deadlift', 'B-Stance Deadlift'],
    'Decline Sit-Up': ['Decline Bench Sit-Up'],
    'Seated Row (Machine)': ['Machine Row', 'Machine Seated Row'],
    'Palms-Down Dumbbell Wrist Curl Over A Bench': ['Reverse Wrist Curl', 'Dumbbell Reverse Wrist Curl'],
    'Palms-Up Dumbbell Wrist Curl Over A Bench': ['Wrist Curl', 'Dumbbell Wrist Curl'],
    'Smith Machine Bent Over Row': ['Smith Machine Row'],
    'Front Plate Raise': ['Plate Front Raise'],
    'One-Arm Kettlebell Clean': ['Kettlebell Clean'],
    'One-Arm Kettlebell Row': ['Kettlebell Row'],
    'Freehand Jump Squat': ['Jump Squat', 'Bodyweight Jump Squat'],
    'Box Jump (Multiple Response)': ['Box Jump'],
    'Straight-Arm Dumbbell Pullover': ['Dumbbell Pullover', 'Pullover (Dumbbell)'],
    'Single-Leg Hip Thrust': ['Bodyweight Single-Leg Hip Thrust', 'One-Leg Hip Thrust'],
    'Lateral Step-Up': ['Side Step-Up'],
    'Cable Front Raise': ['Front Raise (Cable)', 'Cable Bar Front Raise'],
    'Wall Sit': ['Wall Squat Hold', 'Wall Squat Isometric'],
    'Heel-Elevated Goblet Squat': ['Cyclist Squat', 'Goblet Cyclist Squat'],
    'Pistol Squat': ['Bodyweight Pistol Squat', 'One-Leg Squat'],
    'Reverse Nordic Curl': ['Reverse Nordic'],
    'Squeeze Press': ['Dumbbell Squeeze Press', 'Hex Press', 'Dumbbell Hex Press'],
    'Shrimp Squat': ['Bodyweight Shrimp Squat'],
    'Hollow Hold': ['Hollow Body Hold', 'Hollow Body'],
    'Suitcase Deadlift': ['Kettlebell Suitcase Deadlift'],
    'Step-Down': ['Forward Step-Down', 'Box Step-Down', 'Heel Tap Step-Down'],
    'Waiter Curl': ["Waiter's Curl", 'Dumbbell Waiter Curl'],
    'Jefferson Curl': ['Dumbbell Jefferson Curl', 'Weighted Jefferson Curl'],
    'Renegade Row': ['Dumbbell Renegade Row', 'Plank Row', 'Dumbbell Plank Row'],
    'Diamond Push-Up': ['Diamond Pushup', 'Triangle Push-Up'],
    'Pendlay Row': ['Barbell Pendlay Row', 'Pendlay Row (Barbell)'],
    'Donkey Kick': ['Glute Donkey Kick', 'Quadruped Donkey Kick'],
    'V-Up': ['Jackknife V-Up', 'Vup'],
    'Copenhagen Plank': ['Copenhagen Side Plank', 'Copenhagen Adduction'],
    'Single-Leg Calf Raise': ['Bodyweight Single-Leg Calf Raise', 'One-Leg Calf Raise'],
    'Medicine Ball Thruster': ['Medicine Ball Squat Press', 'Med Ball Thruster'],
    'Archer Push-Up': ['Archer Pushup'],
    'Tibialis Raise': ['Wall Tibialis Raise', 'Tib Raise'],
    'Dumbbell Front Squat': ['Front Squat (Dumbbell)'],
    'Lateral Band Walk': ['Banded Lateral Walk', 'Band Lateral Walk', 'Resistance Band Lateral Walk'],
    'Landmine Squat': ['Landmine Goblet Squat'],
    'Clamshell': ['Clam Shell', 'Side-Lying Clamshell'],
    'Kettlebell Deadlift': ['Deadlift (Kettlebell)'],
    'Barbell Floor Press': ['Floor Press', 'Floor Press (Barbell)'],
    'Dumbbell Thruster': ['Thruster (Dumbbell)'],
    'Kettlebell Swing': ['Two-Arm Kettlebell Swing', 'Two-Hand Kettlebell Swing', 'Russian Kettlebell Swing'],
    'Weighted Push-Up': ['Push-Up (Weighted)', 'Weighted Pushup'],
    'Z Press': ['Barbell Z Press'],
    'Toes to Bar': ['Hanging Toes to Bar'],
    'Sumo Squat (Dumbbell)': ['Dumbbell Sumo Squat'],
    'Shrug (Smith Machine)': ['Smith Machine Shrug'],
    'Russian Twist (Weighted)': ['Weighted Russian Twist'],
    'Hip Thrust (Machine)': ['Machine Hip Thrust'],
    'Reverse Lunge': ['Bodyweight Reverse Lunge', 'Reverse Lunge (Bodyweight)'],
    'Spider Curl (Dumbbell)': ['Dumbbell Spider Curl'],
    'Smith Machine Lunge': ['Lunge (Smith Machine)'],
    'Hip Thrust (Smith Machine)': ['Smith Machine Hip Thrust'],
    'Landmine Press': ['Landmine Shoulder Press', 'Standing Landmine Press'],
    'Knee/Hip Raise On Parallel Bars': ['Knee Raise Parallel Bars'],
    'Seated Dumbbell Palms-Down Wrist Curl': ['Reverse Wrist Curl (Dumbbell)'],
    'Seated Palm-Up Barbell Wrist Curl': ['Seated Palms Up Wrist Curl'],
    'Two-Arm Dumbbell Preacher Curl': ['Preacher Curl (Dumbbell)', 'Dumbbell Preacher Curl'],
    'One Arm Cable Lateral Raise': ['Single Arm Lateral Raise (Cable)', 'Single-Arm Cable Lateral Raise'],
    'Wide Pull Up': ['Wide-Grip Pull-Up', 'Pull Up (Wide Grip)'],
    'Seal Row': ['Dumbbell Seal Row', 'Seal Row (Dumbbell)'],
    'Nordic Curl': ['Nordic Hamstring Curl'],
    'Seated Knee Raise': ['Seated Knee Tuck'],
    'Preacher Curl (Barbell)': ['Barbell Preacher Curl'],
    'Bodyweight Split Squat': ['Split Squat (Bodyweight)'],
    'Weighted Dips': ['Weighted Dip', 'Dips (Weighted)', 'Chest Dip (Weighted)', 'Triceps Dip (Weighted)'],
    'Single Leg Hip Thrust (Dumbbell)': ['Dumbbell Single Leg Hip Thrust'],
    'Weighted Hanging Leg Raise': ['Hanging Leg Raise (Weighted)'],
    'Smith Single-Leg Split Squat': ['Bulgarian Split Squat (Smith Machine)'],
    'Smith Machine Overhead Shoulder Press': ['Smith Machine Shoulder Press', 'Shoulder Press (Smith Machine)'],
    'Standing Cable Lift': ['Cable Twist (Down to up)'],
    'Side Bridge': ['Side Plank'],
    'Hyperextension': ['Hyper Extension'],
    'Upright Cable Row': ['Upright Row (Cable)'],
    'Weighted Crunches': ['Weighted Ab Crunch', 'Crunch (Weighted)'],
    'Standing Cable Wood Chop': ['Cable Twist (Up to down)'],
  };
  for (const [clip, typed] of Object.entries(want)) {
    for (const name of [clip, ...typed]) {
      const id = findClipId({ id: 'a-row-of-their-own', name }, () => false, index);
      assertEquals(id && names[id], clip, name);
    }
  }
});

// Workouts that come in from Strong or Hevy keep that app's names. Most of our
// logged sets carry them, so a popular one with a clip here must find it.
Deno.test('names from a Strong or Hevy import find the clip we have', async () => {
  const src = await Deno.readTextFile(new URL('./exerciseClips.bundled.ts', import.meta.url));
  const names: Record<string, string> = {};
  for (const m of src.slice(src.indexOf('CLIP_INFO')).matchAll(/['"]([^'"]+)['"]:\s*\["([^"]+)"/g)) names[m[1]] = m[2];
  const index = clipNameIndex(names);
  const want: Record<string, string> = {
    'Lateral Raise (Dumbbell)': 'Lateral Raise',
    'Lat Pulldown (Cable)': 'Lat Pulldown',
    'Seated Cable Row - V Grip (Cable)': 'Seated Cable Row',
    'Shoulder Press (Dumbbell)': 'Dumbbell Shoulder Press',
    'Bench Press (Barbell)': 'Bench Press',
    'Leg Extension (Machine)': 'Leg Extension',
    'Romanian Deadlift (Barbell)': 'Romanian Deadlift',
    'Crunch': 'Crunches',
  };
  for (const [typed, clip] of Object.entries(want)) {
    const id = findClipId({ id: 'imported-row', name: typed }, () => false, index);
    assertEquals(id && normClipName(names[id]), normClipName(clip), typed);
  }
  // No clip shows this kit, so none is borrowed.
  assertEquals(findClipId({ name: 'Triceps Extension (Cable)' }, () => false, index), null);
});
