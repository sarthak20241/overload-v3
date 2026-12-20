// Run with: deno test --allow-all supabase/functions/ai-coach/kitCheck.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { hasExercises, markSearch, outsideKit, requestKit, sendBack, typedPart } from "./kitCheck.ts";
import { factKitArgs, formAnswer } from "../_shared/exerciseKit.ts";
import { readWriterCalls, saveFactKit } from "../_shared/dronaMemory.ts";
import { phaseBuildPrompt } from "../../../lib/phaseBuildPrompt.ts";

const ROWS = [
  { id: "bp", name: "Bench Press", category: "Barbell", equipment: ["barbell", "rack", "bench"] },
  { id: "pu", name: "Push-up", category: "Bodyweight", equipment: [] },
  { id: "row", name: "Dumbbell Row", category: "Dumbbell", equipment: ["dumbbells"] },
  { id: "new", name: "New Row", category: null },
];
const day = (names: string[], more = {}) => ({ exercises: names.map((name) => ({ name, sets: 3 })), ...more });
const out = (tool: string, input: Record<string, unknown>, kit: string[] | null, words = "") =>
  outsideKit(tool, input, { kit, words }, ROWS).map((f) => f.name);

Deno.test("a day's workout is held to the list", () => {
  assertEquals(out("plan_day_workout", day(["bench press", "Push-up", "Dumbbell Row"]), ["dumbbells"]), ["Bench Press"]);
  assertEquals(out("plan_day_workout", day(["Bench Press"]), null), []);
  assertEquals(out("plan_day_workout", day(["Bench Press"]), ["gym"]), []);
  // Asked for by name wins. Not in the catalog, or no label yet: never blocked.
  assertEquals(out("plan_day_workout", day(["Bench Press"]), [], "can I do bench press today?"), []);
  assertEquals(out("plan_day_workout", day(["My Own Curl", "New Row"]), []), []);
});

Deno.test("kit for one day replaces the list on that card only", () => {
  assertEquals(out("plan_day_workout", day(["Bench Press"], { equipment_today: ["gym"] }), []), []);
  assertEquals(out("plan_day_workout", day(["Dumbbell Row"], { equipment_today: [] }), ["dumbbells"]), ["Dumbbell Row"]);
});

Deno.test("routine cards are read by exercise id; other cards are not read", () => {
  const slots = { slots: [{ exercise_id: "bp" }, { exercise_id: "theirs" }] };
  assertEquals(out("propose_app_action", { action: "create_routine", ...slots }, ["dumbbells"]), ["Bench Press"]);
  assertEquals(hasExercises("propose_app_action", { action: "log_weight" }), false);
  assertEquals(hasExercises("log_outside_workout", day(["Bench Press"])), false);
});

Deno.test("a card sent back answers every tool call of the turn", () => {
  const uses = [{ id: "a", name: "remember_fact" }, { id: "b", name: "plan_day_workout" }, { id: "c", name: "coach_get_prs" }];
  const back = sendBack(uses, uses[1], [{ name: "Bench Press", missing: ["barbell", "bench"] }], new Set(["remember_fact"]));
  assertEquals(back.map((b) => b.tool_use_id), ["a", "b", "c"]);
  assertEquals(JSON.parse(back[0].content), { done: true });
  assertEquals(back[1].content.includes("Bench Press needs barbell and bench"), true);
});

Deno.test("the catalog search says what they lack", () => {
  const found = { matches: [{ name: "Bench Press" }, { name: "Push-up" }] };
  assertEquals(markSearch(found, ["bench"], ROWS), { matches: [{ name: "Bench Press", they_lack: ["barbell", "rack"] }, { name: "Push-up" }] });
  assertEquals(markSearch(found, null, ROWS), found);
  assertEquals(markSearch({ error: "x" }, [], ROWS), { error: "x" });
});

Deno.test("the list for one request", () => {
  assertEquals(requestKit(["dumbbells"], "build it with kettlebells"), ["dumbbells", "kettlebell"]);
  assertEquals(requestKit(null, "build it with kettlebells"), null);
  // The app's own request holds the program's note, not their words.
  const app = phaseBuildPrompt("Heavy barbell and cable work.");
  assertEquals(typedPart(app), "");
  assertEquals(requestKit([], app), []);
  // The workout form asks for equipment itself.
  const form = (e: string) => requestKit(["bands"], `Design a workout for me. Focus: legs. Time available: 30 min. Equipment: ${e}. Use my training data.`);
  assertEquals(form("Full Gym"), ["gym"]);
  assertEquals(form("Dumbbells Only"), ["dumbbells"]);
  assertEquals(form("Resistance Bands"), ["bands"]);
  assertEquals(form("Bodyweight"), []);
  assertEquals(form("Home Gym"), ["bands"]);
  // The answer the form starts on gives the saved list back.
  for (const kit of [["gym"], [], ["dumbbells"], ["bands"], ["bench", "dumbbells"], ["kettlebell"]]) {
    assertEquals(requestKit(kit, `Design a workout for me. Focus: legs. Equipment: ${formAnswer(kit)}.`), kit);
  }
});

Deno.test("a saved fact changes the list; one for now, a wish or a refused one does not", async () => {
  const eq = (value: string, more = {}) => factKitArgs({ category: "equipment", value, ...more });
  assertEquals(eq("bought them", { equipment_change: { add: ["bands"] } }), { p_add: ["bands"] });
  assertEquals(eq("Sold the bench"), { p_remove: ["bench"] });
  assertEquals(eq("Only has dumbbells"), { p_all: ["dumbbells"] });
  assertEquals(eq("Wants to buy a kettlebell"), null);
  assertEquals(eq("Hotel gym", { kind: "for_now", equipment_change: { add: ["gym"] } }), null);
  assertEquals(factKitArgs({ category: "preference", value: "likes dumbbells" }), null);

  const [fact] = readWriterCalls([{ type: "tool_use", name: "remember_fact", input: { category: "equipment", key: "kit", value: "Bought bands", equipment_change: { add: ["bands", "sofa"] } } }]);
  assertEquals(fact.equipment_change, { add: ["bands"] });
  const calls: unknown[] = [];
  const db = { rpc: (fn: string, args: Record<string, unknown>) => { calls.push([fn, args]); return Promise.resolve({ data: null, error: { code: "PGRST202" } }); } };
  await saveFactKit(db, "u", fact, "saved");
  await saveFactKit(db, "u", fact, "refused");
  assertEquals(calls, [["coach_change_equipment", { p_add: ["bands"], p_user_id: "u" }]]);
});
