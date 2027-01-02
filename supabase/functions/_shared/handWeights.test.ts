import { assertEquals } from "jsr:@std/assert@1";
import { handWeightHint, weightsHeld } from "./handWeights.ts";

const held = (name: string, category = "Dumbbell") => weightsHeld({ name, category });

Deno.test("a dumbbell in each hand counts as two", () => {
  for (const n of ["Dumbbell Curl", "Hammer Curls", "Dumbbell Bench Press", "Lateral Raise", "Bulgarian Split Squat",
    "Dumbbell Lunges", "Dumbbell Shrug", "Incline Dumbbell Flyes - With A Twist", "Bent Over Two-Dumbbell Row",
    "Double Kettlebell Push Press", "Front Squats With Two Kettlebells", "Lying Dumbbell Tricep Extension",
    "Standing Dumbbell Upright Row", "Dumbbell Tricep Extension -Pronated Grip",
    "Incline Dumbbell Bench With Palms Facing In", "Preacher Hammer Dumbbell Curl", "Two-Arm Dumbbell Preacher Curl",
    "Two Dumbbell Overhead Extension", "Seal Row", "Single Leg Romanian Deadlift"]) assertEquals(held(n), 2, n);
  assertEquals(held("Dumbbell Shoulder Press", "Other"), 2);
});

Deno.test("one dumbbell counts as one", () => {
  for (const n of ["One-Arm Dumbbell Row", "Dumbbell Row", "Goblet Squat", "Concentration Curls", "Overhead Tricep Extension",
    "Bent-Arm Dumbbell Pullover", "One-Arm Kettlebell Swings", "Kettlebell Thruster", "Plie Dumbbell Squat",
    "Single Dumbbell Raise", "Seated Triceps Press", "Dumbbell Side Bend", "Two-Arm Overhead Dumbbell Extension", "Dumbbell Preacher Curl",
    "Bottoms-Up Clean From The Hang Position", "One Arm Pronated Dumbbell Triceps Extension", "Waiter Curl",
    "Unilateral Dumbbell Seal Row", "Single-Leg Dumbbell Hip Thrust", "One-Arm Single-Leg Romanian Deadlift",
  ]) assertEquals(held(n), 1, n);
});

Deno.test("a bar, a machine or the body is never doubled and has no hint", () => {
  for (const [n, c] of [["Barbell Curl", "Barbell"], ["Lat Pulldown", "Cable"], ["Leg Press", "Machine"]]) {
    assertEquals([held(n, c), handWeightHint({ name: n, category: c })], [1, null]);
  }
  assertEquals(handWeightHint({ name: "Hammer Curl", category: "Dumbbell" }), "Log the weight of one dumbbell");
  assertEquals(handWeightHint({ name: "Kettlebell Row", category: "Dumbbell" }), "Log the weight of one kettlebell");
});

Deno.test("a misspelled dumbbell in a person's own lift still counts", () => {
  const own = (name: string) => [weightsHeld({ name, category: "Other" }), handWeightHint({ name, category: "Other" }) !== null];
  for (const name of ["Dumbell press", "Incline dumbble press", "Dumble curl", "Dumb-bell curl", "Dumbel curl", "dumbbel press"]) assertEquals(own(name), [2, true], name);
  // Right spelling or not, the one-dumbbell lifts stay one.
  for (const name of ["Dumbell preacher curl", "One dumbell row", "lower forearm dumbell"]) assertEquals(own(name), [1, true], name);
});
