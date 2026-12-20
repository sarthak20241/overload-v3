// Run with: deno test --allow-all supabase/functions/ai-coach/planCatalog.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { catalogFor, kitOf } from "./planCatalog.ts";
import { phaseBuildPrompt } from "../../../lib/phaseBuildPrompt.ts";
import { prefsWithPlace } from "../../../lib/trainingPlace.ts";

const ROWS = [
  { name: "Squat", category: "Barbell" },
  { name: "Goblet Press", category: "Dumbbell" },
  { name: "Lat Pulldown", category: "Cable" },
  { name: "Push-up", category: "Bodyweight" },
  { name: "Jump Rope", category: "Other" },
  { name: "Mystery", category: null },
];
const ASK = "Design my training split. Build the split for the Foundation phase: Full Body, habit first.";

Deno.test("the sign-up answer picks the list; its sentence is the one the app writes", () => {
  const none = { training_preferences: prefsWithPlace("bodyweight", "I hate burpees") };
  const home = { training_preferences: prefsWithPlace("home", "") };
  assertEquals(kitOf(none, ASK), "none");
  assertEquals(kitOf(home, ASK), "weights");
  assertEquals(catalogFor(ROWS, "none"), ["Push-up", "Mystery"]);
  assertEquals(catalogFor(ROWS, "weights"), ["Goblet Press", "Push-up", "Jump Rope", "Mystery"]);
});

Deno.test("a gym, no answer, or no context gets the full list", () => {
  for (const ctx of [{ training_preferences: prefsWithPlace("gym", "") }, { training_preferences: "Home" }, {}, null]) {
    assertEquals(kitOf(ctx, ASK), null);
  }
  assertEquals(catalogFor(ROWS, null).length, ROWS.length);
});

Deno.test("equipment named anywhere else gets the full list", () => {
  const base = prefsWithPlace("bodyweight", "");
  assertEquals(kitOf({ training_preferences: prefsWithPlace("bodyweight", "I also have a pull-up bar") }, ASK), null);
  assertEquals(kitOf({ training_preferences: base, memory: [{ category: "equipment", key: "home", value: "joined a club" }] }, ASK), null);
  assertEquals(kitOf({ training_preferences: base, memory: [{ category: "schedule", key: "place", value: "trains at the gym now" }] }, ASK), null);
  assertEquals(kitOf({ training_preferences: base }, `${ASK} Use kettlebells.`), null);
  // A fact about something else changes nothing.
  assertEquals(kitOf({ training_preferences: base, memory: [{ category: "diet", key: "food", value: "vegetarian" }] }, ASK), "none");
});

Deno.test("the app's own build request names no equipment by itself", () => {
  assertEquals(kitOf({ training_preferences: prefsWithPlace("bodyweight", "") }, phaseBuildPrompt("Follow that exact split and cadence.")), "none");
});

Deno.test("a list that would come out empty stays whole", () => {
  assertEquals(catalogFor([{ name: "Squat", category: "Barbell" }], "none"), ["Squat"]);
});

// Real rows, read from the live catalog on 2026-12-19.
const row = (name: string, category: string, metric_type: string) => ({ name, category, metric_type });
const KIT_ROWS = [
  row("Suspended Split Squat", "Other", "weight_reps"),
  row("Inverted Row with Straps", "Other", "weight_reps"),
  row("Seated Band Hamstring Curl", "Other", "weight_reps"),
  row("Atlas Stones", "Other", "weight_reps"),
  row("Conan's Wheel", "Other", "weight_reps"),
  row("Cable Row", "Other", "weight_reps"),
  row("calf raises on leg press", "Other", "weight_reps"),
  row("Farmer's Walk", "Other", "weight_distance"),
  row("Prowler Sprint", "Other", "distance_duration"),
  row("Battle Ropes", "Other", "duration"),
  row("Exercise Ball Crunch", "Other", "bodyweight_reps"),
  row("Physioball Hip Bridge", "Other", "duration"),
  row("Downward Facing Balance", "Other", "bodyweight_reps"),
  row("Pull-ups", "Other", "bodyweight_reps"),
  row("Dips", "Other", "bodyweight_reps"),
  row("Hyperextension", "Other", "bodyweight_reps"),
  row("Hanging Leg Raise", "Bodyweight", "bodyweight_reps"),
  row("Chin-Up", "Bodyweight", "bodyweight_reps"),
  row("V-Bar Pullup", "Bodyweight", "bodyweight_reps"),
  row("Inverted Row", "Bodyweight", "bodyweight_reps"),
  row("Crunch - Legs On Exercise Ball", "Bodyweight", "bodyweight_reps"),
];
const FREE_ROWS = [
  row("Swimming", "Other", "distance_duration"),
  row("Cycling", "Other", "distance_duration"),
  row("Tennis", "Other", "duration"),
  row("Yoga Flow", "Other", "duration"),
  row("HIIT", "Other", "duration"),
  row("abs crunches", "Other", "bodyweight_reps"),
  row("Outdoor Walk", "Bodyweight", "distance_duration"),
  row("Bench Dips", "Bodyweight", "bodyweight_reps"),
  row("Hyperextensions With No Hyperextension Bench", "Bodyweight", "bodyweight_reps"),
  row("Glute Bridge", "Bodyweight", "bodyweight_reps"),
];

Deno.test("a row that needs kit is in neither short list; true no-kit rows are in both", () => {
  const free = FREE_ROWS.map((r) => r.name);
  assertEquals(catalogFor([...KIT_ROWS, ...FREE_ROWS], "none"), free);
  assertEquals(catalogFor([...KIT_ROWS, ...FREE_ROWS], "weights"), free);
  // The full list keeps them all.
  assertEquals(catalogFor(KIT_ROWS, null).length, KIT_ROWS.length);
});

Deno.test("weights at home keeps dumbbell work filed under Other, and a jump rope", () => {
  const rows = [row("Goblet Squat", "Other", "weight_reps"), row("Dumbbell Shoulder Press", "Other", "weight_reps"), row("Jump Rope", "Other", "duration"), row("Close-Grip Push-Up off of a Dumbbell", "Bodyweight", "bodyweight_reps")];
  assertEquals(catalogFor(rows, "weights"), rows.map((r) => r.name));
  assertEquals(catalogFor([...rows, FREE_ROWS[0]], "none"), ["Swimming"]);
});

Deno.test("riding a bike is a sport they do, not gym equipment; a named home bike is", () => {
  const prefs = (note: string) => ({ training_preferences: prefsWithPlace("bodyweight", note) });
  assertEquals(kitOf(prefs("I ride my bike on weekends"), ASK), "none");
  assertEquals(kitOf(prefs("I have an exercise bike"), ASK), null);
});
