// Run with: deno test --allow-all supabase/functions/ai-coach/planCatalog.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { catalogFor, type CatalogRow } from "./planCatalog.ts";
import { kitFromWords } from "../_shared/exerciseKit.ts";
import { prefsWithPlace } from "../../../lib/trainingPlace.ts";

// The real labels, from the migration.
const sql = await Deno.readTextFile(new URL("../../migrations/20261221100000_equipment_labels.sql", import.meta.url));
const CATALOG: CatalogRow[] = [...sql.matchAll(/^  \('((?:[^']|'')+)', '([a-z_|,]*)'\),?$/gm)]
  .map((m) => ({ name: m[1].replaceAll("''", "'"), category: null, equipment: m[2] ? m[2].split(",") : [] }));
const shown = (kit: string[] | null, words = "") => new Set(catalogFor(CATALOG, kit, words));

// PR 576 found these by hand (live catalog, 2026-12-19).
const NEEDS_KIT = [
  "suspended split squat", "inverted row with straps", "seated band hamstring curl", "atlas stones", "conan's wheel",
  "cable row", "calf raises on leg press", "farmer's walk", "prowler sprint", "battle ropes", "exercise ball crunch",
  "physioball hip bridge", "downward facing balance", "pull-ups", "dips", "hyperextension", "hanging leg raise", "chin-up",
  "v-bar pullup", "inverted row", "crunch - legs on exercise ball", "jump rope", "goblet squat",
  "hyperextensions with no hyperextension bench", "body tricep press", "weighted squat", "wind sprints", "flutter kicks", "seated leg tucks",
];
const FREE = [
  "swimming", "cycling", "tennis", "yoga flow", "hiit", "abs crunches", "outdoor walk", "bench dips",
  "glute bridge",
];

Deno.test("no equipment: nothing that needs kit, all that needs none", () => {
  const list = shown([]);
  assertEquals(NEEDS_KIT.filter((n) => list.has(n)), []);
  assertEquals(FREE.filter((n) => !list.has(n)), []);
});

Deno.test("weights at home keeps the dumbbell rows; a bench or a kettlebell only when they have one", () => {
  const list = shown(kitFromWords(prefsWithPlace("home", "")));
  for (const n of [...FREE, "goblet squat", "dumbbell shoulder press", "farmer's walk", "dumbbell floor press", "dumbbell row"]) assertEquals(list.has(n), true, n);
  for (const n of ["dumbbell bench press", "one-arm kettlebell swings", "bench press", "pull-up", "jump rope"]) assertEquals(list.has(n), false, n);
  assertEquals(shown(["bench", "dumbbells"]).has("dumbbell bench press"), true);
});

Deno.test("a gym or not known: the whole list", () => {
  assertEquals(shown(["gym"]).size, CATALOG.length);
  assertEquals(shown(null).size, CATALOG.length);
});

Deno.test("asked for by name is shown; a row with no label too; never an empty list", () => {
  assertEquals(shown([], "I want to learn pull-ups").has("pull-up"), true);
  assertEquals(catalogFor([{ name: "Mystery", category: null }, { name: "Squat", category: "Barbell", equipment: ["barbell"] }], []), ["Mystery"]);
  assertEquals(catalogFor([{ name: "Squat", category: "Barbell", equipment: ["barbell"] }], []), ["Squat"]);
});
