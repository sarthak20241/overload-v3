// deno test --allow-all supabase/functions/ai-coach/cardioAsk.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { cardioAsk, cardioLeftOut, isCardioLine, isLongCardio } from "./cardioAsk.ts";
import { estimateWorkoutMinutes, fitWorkoutToMinutes } from "./sessionTime.ts";

Deno.test("cardio put in the sessions is heard, in the ways people write it", () => {
  for (const t of [
    "I want to do strength first and then 30 minutes on the treadmill",
    "Can you add 30 min HIIT to every session?",
    "30 mins treadmill after weights, all 4 days",
    "finish each workout with 20 min on the bike",
    "Lifting followed by a run please",
    "I’d like cardio at the end of each session",
    "put a 15 min incline walk on Monday and Friday",
    "No days off, 30 min treadmill after every session",
    "no more than 30 min treadmill after weights",
    "treadmill after leg day",
    "HIIT at the end, 20 min",
  ]) assert(cardioAsk([t]), t);
});

Deno.test("cardio away from the sessions, refused, or only a mention is not an ask", () => {
  for (const t of [
    "I run outside twice a week on my own", "no cardio please, just weights", "I hate running after lifting",
    "I do cardio on my rest days", "remove the treadmill from every session", "I like running", "more rows for my back in every session",
    "swap barbell row for cable row", "",
    "I run after work", "I walk before breakfast", "I run out of time before the session",
    "remove the 30 min treadmill after lifting", "no 30 min treadmill after lifting", "no cardio, I just walk the dog after",
  ]) assertEquals(cardioAsk([t]), null, t);
});

Deno.test("the last word on cardio wins; a detail later does not cancel it", () => {
  assertEquals(cardioAsk(["add a run after each session", "actually no cardio"]), null);
  assertEquals(cardioAsk(["add a run after each session", "make the cardio 30 min", "yes, build it"]), "add a run after each session");
});

const plan = (...names: [string, string][]) => ({ workouts: [{ exercises: names.map(([name, reps]) => ({ name, reps })) }] });
Deno.test("a plan with no cardio is caught; one with it, or nobody asking, is not", () => {
  const ask = ["strength, then 30 min treadmill, all 4 days", "yes"];
  assertEquals(cardioLeftOut("generate_plan", plan(["Leg Press", "8-12"], ["Walking Lunge", "10-12"]), ask), ask[0]);
  assertEquals(cardioLeftOut("generate_plan", plan(["Leg Press", "8-12"], ["Treadmill Run", "30min"]), ask), null);
  assertEquals(cardioLeftOut("generate_plan", plan(["Leg Press", "8-12"]), ["yes"]), null);
  assertEquals(cardioLeftOut("generate_workout", { exercises: [{ name: "Bench Press", reps: "5" }] }, ask), ask[0]);
  assertEquals(cardioLeftOut("generate_program", {}, ask), null);
});

Deno.test("what counts as a cardio line", () => {
  for (const name of ["Treadmill Run", "Rowing, Stationary", "Bicycling (Bike)", "HIIT", "Rope Jumping", "Stairmaster", "Ski Erg", "Assault Bike", "Incline Treadmill Walk", "Outdoor Run"]) assert(isCardioLine({ name }), name);
  for (const name of ["Barbell Row", "Walking Lunge", "Seated Cable Rows", "Farmer's Walk", "Farmers Walk", "Bear Crawl Walk", "Band Lateral Walk", "Air Bike", "Lunge Sprint", "Chest Push with Run Release", "Monster Walk", "Yoke Walk"]) assert(!isCardioLine({ name }), name);
  assert(isLongCardio({ name: "Treadmill Run", reps: "30min" }));
  assert(!isLongCardio({ name: "Treadmill Run", reps: "5min" }));
});

Deno.test("a time limit trims the lifts and shortens the run they asked for, but never drops it", () => {
  const lifts = ["Squat", "Bench", "Row", "Curl", "Press"].map((name) => ({ name, sets: 3, reps: "8-12", rest_seconds: 90 }));
  const w = { exercises: [...lifts, { name: "Treadmill Run", sets: 1, reps: "30min", rest_seconds: 30 }] };
  for (const cap of [60, 45, 30, 20]) {
    const { workout } = fitWorkoutToMinutes(w, cap, isLongCardio);
    const run = workout.exercises.find((e) => e.name === "Treadmill Run");
    assert(run, `${cap} min`);
    assert(workout.exercises.length > 1, `${cap} min keeps lifting too`);
  }
  assertEquals(fitWorkoutToMinutes(w, 60, isLongCardio).workout.exercises.at(-1)!.reps, "30min");
  // Not asked for: a finisher goes first, as before.
  assertEquals(fitWorkoutToMinutes(w, 30).workout.exercises.some((e) => e.name === "Treadmill Run"), false);
});

Deno.test("a run asked for by distance is kept too, and stays a distance", () => {
  assert(isLongCardio({ name: "Treadmill Run", reps: "5km" }));
  assert(!isLongCardio({ name: "Treadmill Run", reps: "0.5km" }));
  const lifts = ["Squat", "Bench", "Row", "Curl", "Press"].map((name) => ({ name, sets: 3, reps: "8-12", rest_seconds: 90 }));
  const w = { exercises: [...lifts, { name: "Treadmill Run", sets: 1, reps: "5km", rest_seconds: 30 }] };
  for (const cap of [60, 45, 30, 20]) {
    const { workout } = fitWorkoutToMinutes(w, cap, isLongCardio);
    const run = workout.exercises.find((e) => e.name === "Treadmill Run");
    assert(run && /^\d+(\.5)?km$/.test(run.reps), `${cap} min: ${run?.reps}`);
    assert(estimateWorkoutMinutes(workout) <= cap, `${cap} min fits`);
  }
  assertEquals(fitWorkoutToMinutes(w, 60, isLongCardio).workout.exercises.at(-1)!.reps, "5km");
});

Deno.test("a junk entry from the model is skipped, never a crash", () => {
  assertEquals(cardioLeftOut("generate_workout", { exercises: [null, "x"] }, ["add a run after each session"]), null);
  assertEquals(cardioLeftOut("generate_plan", { workouts: [null, { exercises: [null, { name: "Squat", reps: "5" }] }] }, ["add a run after each session"]), "add a run after each session");
});

Deno.test("the time limit still wins: no kept cardio takes a session past it", () => {
  const lift = { name: "Squat", sets: 1, reps: "10", rest_seconds: 60 };
  const run = (reps: string) => ({ name: "Treadmill Run", sets: 1, reps, rest_seconds: 30 });
  for (const [exercises, cap] of [
    [[lift, run("30min")], 10], [[lift, run("10min"), run("10min")], 20], [[lift, run("5km")], 10], [[lift, run("10min"), run("3km")], 15],
  ] as const) {
    const { workout } = fitWorkoutToMinutes({ exercises: [...exercises] }, cap, isLongCardio);
    assert(estimateWorkoutMinutes(workout) <= cap, `${cap}: ${JSON.stringify(workout)}`);
    assertEquals(workout.exercises.length, exercises.length);
  }
  const two = fitWorkoutToMinutes({ exercises: [lift, run("5mi"), run("5mi")] }, 10, isLongCardio).workout;
  assert(estimateWorkoutMinutes(two) <= 10);
  assertEquals(two.exercises.map((e) => e.name), ["Squat", "Treadmill Run"]);
});

Deno.test("a short warm-up is not the cardio they asked for", () => {
  const ask = ["30 min treadmill after every session"];
  const walk = (reps: string, sets = 1) => ({ exercises: [{ name: "Squat", reps: "5" }, { name: "Treadmill Walk", reps, sets }] });
  assertEquals(cardioLeftOut("generate_workout", walk("5min"), ask), ask[0]);
  assertEquals(cardioLeftOut("generate_workout", walk("20min"), ask), null);
  assertEquals(cardioLeftOut("generate_workout", walk("1min", 12), ask), null); // intervals
  assertEquals(cardioLeftOut("generate_workout", walk("30"), ask), null);
  assertEquals(cardioLeftOut("generate_workout", walk("5min"), ["add a 5 min walk before every session"]), null);
});

Deno.test("intervals are kept like one long run: 3 x 5 min and 12 x 1 min", () => {
  const lifts = ["Squat", "Bench", "Row", "Curl", "Press"].map((name) => ({ name, sets: 3, reps: "8-12", rest_seconds: 90 }));
  for (const [sets, reps] of [[3, "5min"], [12, "1min"]] as const) {
    for (const cap of [20, 30, 45]) {
      const { workout } = fitWorkoutToMinutes({ exercises: [...lifts, { name: "Treadmill Run", sets, reps, rest_seconds: 30 }] }, cap, isLongCardio);
      const run = workout.exercises.at(-1)!;
      assert(estimateWorkoutMinutes(workout) <= cap, `${cap}: ${JSON.stringify(workout)}`);
      assertEquals(run.name, "Treadmill Run");
      assert(workout.exercises.length > 1, "a lift stays too");
      assert(isLongCardio(run), `${cap}: ${JSON.stringify(run)}`);
    }
  }
});
