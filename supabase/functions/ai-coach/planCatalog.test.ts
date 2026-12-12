// Run with: deno test --allow-all supabase/functions/ai-coach/planCatalog.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { catalogFor, kitOf } from "./planCatalog.ts";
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
  assertEquals(catalogFor(ROWS, "none"), ["Push-up", "Jump Rope", "Mystery"]);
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

Deno.test("the app's own build request names no equipment by itself", async () => {
  // Read as text: the file's imports need the app bundler.
  const src = await Deno.readTextFile(new URL("../../../lib/phaseBuild.ts", import.meta.url));
  const ask = src.match(/return `(Design my training split\.[^`]+)`/)![1];
  assertEquals(kitOf({ training_preferences: prefsWithPlace("bodyweight", "") }, ask), "none");
});

Deno.test("a list that would come out empty stays whole", () => {
  assertEquals(catalogFor([{ name: "Squat", category: "Barbell" }], "none"), ["Squat"]);
});
