// deno test --allow-all lib/exerciseSteps.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { everydayStepNames, everydaySteps } from './exerciseSteps.ts';

// Every catalog row with no `instructions` on 2026-12-12 (exercises where
// created_by is null). Each must get steps from the app, or its drawer has none.
const NO_STEPS_IN_CATALOG = `Ab Crunch | abs crunches | Arnold Press | Abs Crunches (Machine) | Assault Bike | Barbell Curl | Barbell Row | Battle Ropes | Bench Press | Bicep Curl | Bicep Curl (Cable) | Bulgarian Split Squat | Bulgarian Squats | Burpee | Cable Crunch | Cable Fly | Cable Kickback | Cable Lateral Raise | Cable Row | Calf Raise | calf raises on leg press | Chest Dip | Chest Press | Close Grip Bench Press | Close-grip Bench Press | Deadlift | Dips | Dumbbell Curl | Dumbbell Fly | Dumbbell Row | Dumbbell Shoulder Press | Face Pull | Front Raise | Glute Bridge | Goblet Squat | Good Morning | Hack Squat | Hammer Curl | Hanging Leg Raise | Hanging Raises | HIIT | Hip Thrust | Hyperextension | Incline Barbell Press | Incline Bench Press | Incline Chest Press (Machine) | Incline Dumbbell Press | Incline Treadmill Walk | Iron Cross | Jump Rope | Jumping Jacks | Lat Pulldown | lat pullover | Lateral Raise | Leg Curl | Leg Extension | Leg Press | Machine Shoulder Press | Mountain Climber | One-Arm Kettlebell Swings | Outdoor Run | Outdoor Walk | Overhead Press | Overhead Tricep Extension | Plank | Preacher Curl | Pull-up | Pull-ups | Push Press | Push-up | Rear Delt Fly | Romanian Deadlift | Romanian dealift | Russian Twist | Seated Cable Row | Seated Calf Raise | Seated Incline Curl (Dumbbell) | seated rowing | Seated Shoulder Press (Machine) | Side Bridge | Side Jackknife | Single Leg Standing Calf Raise | Ski Erg | Skull Crusher | Smith Machine Squats | Squat | Swimming | T-Bar Row | Tricep Extension | Tricep Pushdown | Walking Lunge`
  .split('|').map((s) => s.trim());

Deno.test('every catalog exercise without its own steps gets ours', () => {
  assertEquals(NO_STEPS_IN_CATALOG.filter((n) => everydaySteps(n).length < 2), []);
});

Deno.test('a name belongs to one list of steps only', () => {
  const names = everydayStepNames();
  assertEquals(names.length, new Set(names).size);
});

Deno.test('hyphens, capitals and spaces do not matter; an unknown name gets nothing', () => {
  assertEquals(everydaySteps(' PULL-UP '), everydaySteps('pull up'));
  assertEquals(everydaySteps('Landmine Twist Throw'), []);
  assertEquals(everydaySteps(null), []);
});

Deno.test('steps are short whole sentences', () => {
  for (const n of everydayStepNames()) {
    for (const step of everydaySteps(n)) {
      assert(step.length <= 130 && /[.?!]$/.test(step), `${n}: ${step}`);
      assert(!/[—–]/.test(step), `${n}: no dashes`);
    }
  }
});
