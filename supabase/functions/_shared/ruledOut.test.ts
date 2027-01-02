import { assertEquals } from "jsr:@std/assert@1";
import { breaks, type RuledExercise, rulesFrom, safeSwap } from "./ruledOut.ts";

const ex = (name: string, category: string, target_muscle: string, swap_pattern: string, equipment: string[] = []): RuledExercise & { id: string } =>
  ({ id: name, name, category, target_muscle, swap_pattern, equipment, muscle_group: target_muscle, metric_type: "weight_reps" });

// Rows as the live catalog has them (2027-01-02), tags included.
const ROWS = [
  ex("Bench Press", "Barbell", "Mid Chest", "horizontal_press", ["barbell", "rack", "bench"]),
  ex("Incline Bench Press", "Other", "Upper Chest", "horizontal_press", ["barbell", "rack", "bench"]),
  ex("Leverage Chest Press", "Machine", "Mid Chest", "horizontal_press", ["machine"]),
  ex("Machine Bench Press", "Machine", "Mid Chest", "horizontal_press", ["machine"]),
  ex("Dumbbell Bench Press", "Dumbbell", "Mid Chest", "horizontal_press", ["dumbbells", "bench"]),
  ex("Push-up", "Bodyweight", "Mid Chest", "horizontal_press"),
  ex("Plyo Push-up", "Bodyweight", "Mid Chest", "horizontal_press"),
  ex("Overhead Press", "Barbell", "Front Delts", "vertical_press", ["barbell"]),
  ex("Machine Shoulder Press", "Machine", "Front Delts", "vertical_press", ["machine"]),
  ex("Deadlift", "Barbell", "Lower Back", "hinge", ["barbell"]),
  ex("Romanian Deadlift", "Barbell", "Hamstrings", "hinge", ["barbell"]),
  ex("Good Morning", "Barbell", "Hamstrings", "hinge", ["barbell"]),
  ex("Trap Bar Deadlift", "Other", "Quads", "hinge", ["special"]),
  ex("Cable Deadlifts", "Cable", "Lower Back", "hinge", ["cable"]),
  ex("Squat", "Barbell", "Quads", "squat", ["barbell", "rack"]),
  ex("Front Barbell Squat", "Barbell", "Quads", "squat", ["barbell", "rack"]),
  ex("Goblet Squat", "Other", "Quads", "squat", ["dumbbells|kettlebell"]),
  ex("Bodyweight Squat", "Bodyweight", "Quads", "squat"),
  ex("Hack Squat", "Machine", "Quads", "squat", ["machine"]),
  ex("Leg Press", "Machine", "Quads", "squat", ["machine"]),
  ex("Bulgarian Split Squat", "Dumbbell", "Quads", "lunge", ["dumbbells", "bench"]),
  ex("Bench Dips", "Bodyweight", "Triceps", "dip", ["bench"]),
  ex("Star Jump", "Bodyweight", "Quads", "jump"),
  ex("Jump Rope", "Other", "Cardio", "cardio", ["jump_rope"]),
  ex("Burpee", "Bodyweight", "Cardio", "cardio"),
  ex("Treadmill Run", "Machine", "Cardio", "cardio", ["cardio_machine"]),
  ex("Treadmill Walk", "Machine", "Cardio", "cardio", ["cardio_machine"]),
  ex("Wind Sprints", "Bodyweight", "Lower Abs", "leg_raise", ["pull_up_bar"]),
  ex("Seated Cable Row", "Cable", "Upper Back", "horizontal_pull", ["cable"]),
];
const out = (...words: (string | null)[]) => {
  const rules = rulesFrom(words);
  return ROWS.filter((r) => breaks(r, rules)).map((r) => r.name);
};

Deno.test("a list after one 'no' rules out each lift in it, and the machine version stays", () => {
  assertEquals(out("Slow and steady, no barbell pressing, back squats or heavy deadlifts."), [
    "Bench Press", "Incline Bench Press", "Overhead Press", "Deadlift", "Romanian Deadlift", "Trap Bar Deadlift", "Squat",
  ]);
});

Deno.test("the words a phase really uses", () => {
  assertEquals(out("Easy cardio between days, no overhead or dips."), ["Overhead Press", "Machine Shoulder Press", "Bench Dips"]);
  assertEquals(out("Full body, no jumping."), ["Plyo Push-up", "Star Jump", "Jump Rope", "Burpee"]);
  assertEquals(out("No wrist extension, jumping or spinal loading. Go slow."),
    ["Plyo Push-up", "Overhead Press", "Deadlift", "Romanian Deadlift", "Good Morning", "Trap Bar Deadlift", "Squat", "Front Barbell Squat", "Star Jump", "Jump Rope", "Burpee"]);
  assertEquals(out("no barbell back squats or deadlifts from the floor, 30 minutes"), ["Deadlift", "Trap Bar Deadlift", "Cable Deadlifts", "Squat"]);
  assertEquals(out("no jumping or sprinting yet"), ["Plyo Push-up", "Star Jump", "Jump Rope", "Burpee", "Treadmill Run"]);
  assertEquals(out("No heavy overhead pressing"), ["Overhead Press"]);
  // "Heavy" counts for the next lift too, so the cable version stays.
  assertEquals(out("no heavy barbell squats or deadlifts"), ["Deadlift", "Romanian Deadlift", "Trap Bar Deadlift", "Squat", "Front Barbell Squat"]);
  assertEquals(out("no heavy squats or jumping"), ["Plyo Push-up", "Squat", "Front Barbell Squat", "Star Jump", "Jump Rope", "Burpee"]);
  assertEquals(out("no heavy overhead pressing and heavy spinal loading per your notes"), out("no heavy overhead pressing or heavy spinal loading"));
  assertEquals(out("no heavy axial loading on the spine"), out("no heavy axial loading"));
  assertEquals(out("no jumping to start"), out("no jumping"));
});

Deno.test("an injury note in the person's own words, and every source counts", () => {
  assertEquals(out("sore back, can't do deadlifts"), ["Deadlift", "Romanian Deadlift", "Trap Bar Deadlift", "Cable Deadlifts"]);
  assertEquals(out("No running", "avoid dips"), ["Bench Dips", "Treadmill Run"]);
  // A sore place alone names no lift: this check does not guess at medicine.
  assertEquals(out("back pain, sore wrist"), []);
});

Deno.test("a limit on how, not on what, rules nothing out", () => {
  for (const w of [
    "no grinding reps", "do not chase new rep records", "No failure work. Push loads up on Romanian Deadlift.",
    "no new exercises, squats and presses stay heavy", "no squats below parallel", "never push through hand pain", "no PRs on deadlifts",
    "no bench, no rack", "no pull-up bar", "no more than 2 squat days", "without deep squats", "no painful overhead work",
    "No jumpers needed", "skip the strength circuit entirely", "no deadlift PRs", "do not add sets, deadlift weekly",
  ]) assertEquals([w, out(w)], [w, []]);
  assertEquals(out(null, "", "   "), []);
  // The list ends where the next instruction starts.
  assertEquals(out("no jumping, squats stay at RIR 2"), out("no jumping"));
  assertEquals(out("no dips but deadlifts are fine"), ["Bench Dips"]);
});

Deno.test("a no on a no asks for the lift, it does not rule it out", () => {
  for (const t of ["never skip squats", "Don't skip deadlifts", "do not skip leg press", "no need to avoid squats", "I no longer avoid squats", "not skipping deadlifts", "stop avoiding squats", "I can't skip bench press", "no running late", "without skipping squats",
    "don't want to go without squats", "I don't want to skip squats", "I never train without deadlifts", "no need to go without leg press", "I would not like to avoid squats"]) {
    assertEquals(rulesFrom([t]).map((r) => r.said), [], t);
  }
  // One plain "no" still counts, also right after another sentence.
  for (const [t, said] of [["skip deadlifts", "deadlifts"], ["No pain please, avoid squats", "squats"], ["I do not want to get hurt. Skip squats", "squats"], ["never do squats", "squats"],
    ["Legs without squats", "squats"], ["I want to train without deadlifts", "deadlifts"], ["I don't like pain so avoid squats", "squats"], ["not sure why, skip squats", "squats"]]) {
    assertEquals(rulesFrom([t]).map((r) => r.said), [said], t);
  }
});

Deno.test("it says which words it broke, as they were written", () => {
  const rules = rulesFrom(["no barbell pressing, back squats or heavy deadlifts"]);
  assertEquals(breaks(ROWS[0], rules), "barbell pressing");
  assertEquals(breaks(ROWS.find((r) => r.name === "Deadlift")!, rules), "heavy deadlifts");
  assertEquals(breaks(ROWS.find((r) => r.name === "Leg Press")!, rules), null);
});

Deno.test("the words shown are cut at a word, whatever signs stand around them", () => {
  for (const [t, said] of [["no back-squats yet", "back-squats"], ["no jumping (yet)", "jumping"], ["no squats, for-now", "squats"], ["no squats - please", "squats"], ["no jumping for now!", "jumping"], ["no \"jumping\" at all", "jumping"]]) {
    assertEquals(rulesFrom([t]).map((r) => r.said), [said], t);
  }
});

Deno.test("an invented exercise has no tags, so its name is read", () => {
  const rules = rulesFrom(["no jumping or barbell squats"]);
  assertEquals(breaks({ name: "Skater Jumps", category: "Bodyweight" }, rules), "jumping");
  assertEquals(breaks({ name: "Barbell Pause Squat", category: "Barbell" }, rules), "barbell squats");
  assertEquals(breaks({ name: "Couch Stretch", category: "Bodyweight" }, rules), null);
});

Deno.test("the stand-in: same muscle and move, a machine first, kit and the day respected", () => {
  const rules = rulesFrom(["no barbell pressing, back squats or jumping"]);
  const pick = (name: string, more: { used?: string[]; kit?: string[] | null } = {}) =>
    safeSwap(ROWS.find((r) => r.name === name)!, ROWS, rules, new Set(more.used ?? []), more.kit ?? null)?.name ?? null;
  assertEquals(pick("Bench Press"), "Machine Bench Press");
  assertEquals(pick("Bench Press", { used: ["Machine Bench Press"] }), "Leverage Chest Press");
  assertEquals(pick("Bench Press", { kit: [] }), "Push-up");
  assertEquals(pick("Squat"), "Leg Press");
  assertEquals(pick("Star Jump", { kit: [] }), "Bodyweight Squat");
});

Deno.test("the same lift under another name is no way round it", () => {
  const more = [
    ex("Rack Pulls", "Barbell", "Lower Back", "hinge", ["barbell", "rack"]),
    ex("Smith Machine Squat", "Machine", "Quads", "squat", ["machine"]),
    ex("Smith Machine Stiff-Legged Deadlift", "Machine", "Hamstrings", "hinge", ["machine"]),
  ];
  const hit = (w: string) => more.filter((r) => breaks(r, rulesFrom([w]))).map((r) => r.name);
  assertEquals(hit("can't do deadlifts"), ["Rack Pulls", "Smith Machine Stiff-Legged Deadlift"]);
  assertEquals(hit("no heavy deadlifts"), ["Rack Pulls"]);
  assertEquals(hit("no spinal loading"), more.map((r) => r.name));
});

Deno.test("no bench pressing: every bar press on a bench, also when its name does not say bench", () => {
  const rows = [
    ex("Incline Barbell Press", "Barbell", "Upper Chest", "horizontal_press", ["barbell", "rack", "bench"]),
    ex("Neck Press", "Barbell", "Upper Chest", "horizontal_press", ["barbell", "rack", "bench"]),
    ex("Machine Bench Press", "Machine", "Mid Chest", "horizontal_press", ["machine"]),
    ex("Barbell Floor Press", "Barbell", "Mid Chest", "horizontal_press", ["barbell", "rack"]),
    ex("Incline Dumbbell Press", "Dumbbell", "Upper Chest", "horizontal_press", ["dumbbells", "bench"]),
  ];
  const hit = (w: string) => rows.filter((r) => breaks(r, rulesFrom([w]))).map((r) => r.name);
  assertEquals(hit("no bench press"), ["Incline Barbell Press", "Neck Press", "Machine Bench Press"]);
  assertEquals(hit("no barbell bench pressing"), ["Incline Barbell Press", "Neck Press"]);
});

Deno.test("special gear counts as a bar only where it is lifted like one: a sled, chains and a belt do not", () => {
  const gear = [
    ex("Forward Drag with Press", "Other", "Mid Chest", "other", ["special"]),
    ex("Chain Press", "Other", "Mid Chest", "horizontal_press", ["special"]),
    ex("Weighted Squat", "Other", "Quads", "squat", ["bench", "special"]),
    ex("Log Lift", "Other", "Front Delts", "vertical_press", ["special"]),
    ex("Axle Deadlift", "Other", "Lower Back", "hinge", ["special"]),
  ];
  const hit = (w: string) => gear.filter((r) => breaks(r, rulesFrom([w]))).map((r) => r.name);
  assertEquals(hit("no barbell pressing"), ["Log Lift"]);
  assertEquals(hit("no back squats"), []);
  assertEquals(hit("no heavy deadlifts"), ["Axle Deadlift"]);
  assertEquals(hit("no spinal loading"), ["Log Lift", "Axle Deadlift"]);
});

Deno.test("a stand-in is not another free bar lift when something steadier works the muscle", () => {
  const rows = [
    ex("Deadlift", "Barbell", "Lower Back", "hinge", ["barbell"]),
    ex("Seated Good Mornings", "Barbell", "Lower Back", "hinge", ["barbell"]),
    ex("Back Extension", "Bodyweight", "Lower Back", "back_extension"),
  ];
  const rules = rulesFrom(["can't do deadlifts"]);
  assertEquals(safeSwap(rows[0], rows, rules, new Set(), null)?.name, "Back Extension");
  // With nothing steadier, the bar lift that is allowed is still better than none.
  assertEquals(safeSwap(rows[0], rows.slice(0, 2), rules, new Set(), null)?.name, "Seated Good Mornings");
});
