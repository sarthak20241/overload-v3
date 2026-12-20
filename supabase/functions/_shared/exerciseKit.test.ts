// Run with: deno test --allow-all supabase/functions/_shared/exerciseKit.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { askedFor, changeKit, fromSignUpAnswer, KIT_ITEMS, kitAllows, kitFromWords, kitMissing, kitNamed, kitWord, readKit, readKitChange } from "./exerciseKit.ts";
import { prefsWithPlace } from "../../../lib/trainingPlace.ts";

const MIGRATIONS = new URL("../../migrations/", import.meta.url);
const LABELS = "20261221100000_equipment_labels.sql";
const unquote = (s: string) => s.replaceAll("''", "'");
const sql = await Deno.readTextFile(new URL(LABELS, MIGRATIONS));
const labels = new Map([...sql.matchAll(/^  \('((?:[^']|'')+)', '([a-z_|,]*)'\),?$/gm)]
  .map((m) => [unquote(m[1]), m[2] ? m[2].split(",") : []] as const));

Deno.test("every catalog exercise has an equipment label", async () => {
  // The catalog as the repo knows it: the swap tags cover each row of their day,
  // and the only rows added since are in tennis_yoga_rows.
  const tags = await Deno.readTextFile(new URL("20261117120000_exercise_swap_tags.sql", MIGRATIONS));
  const catalog = [...tags.matchAll(/^  \('((?:[^']|'')+)', '[^']+', '[a-z_]+'\),?$/gm)].map((m) => unquote(m[1]));
  catalog.push("tennis", "yoga flow");
  assertEquals(catalog.length, 801);
  assertEquals(catalog.filter((n) => !labels.has(n)), []);
  assertEquals(labels.size, 801);
});

Deno.test("a later migration that adds a catalog exercise also labels it", async () => {
  const bad: string[] = [];
  for await (const f of Deno.readDir(MIGRATIONS)) {
    if (!/^\d{14}_.*\.sql$/.test(f.name) || f.name <= LABELS) continue;
    const text = await Deno.readTextFile(new URL(f.name, MIGRATIONS));
    if (/insert\s+into\s+(?:public\.)?exercises\b/i.test(text) && !/\bequipment\b/.test(text)) bad.push(f.name);
  }
  assertEquals(bad, [], "set exercises.equipment on the new rows (see exerciseKit.ts)");
});

Deno.test("the migration and the code hold the same kit names", () => {
  for (const m of sql.matchAll(/array\[(?:'gym',)?\s*('barbell'[^\]]+)\]/g)) {
    assertEquals([...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]), [...KIT_ITEMS]);
  }
  const used = new Set([...labels.values()].flat().flatMap((n) => n.split("|")));
  assertEquals([...used].sort(), [...KIT_ITEMS].sort());
});

Deno.test("odd ones out: labels a name rule would get wrong", () => {
  const want: Record<string, string[]> = {
    "bench press": ["barbell", "rack", "bench"],
    "bench dips": [],
    "push-up": [],
    "pull-up": ["pull_up_bar"],
    "squat": ["barbell", "rack"],
    "deadlift": ["barbell"],
    "dumbbell floor press": ["dumbbells"],
    "dumbbell bench press": ["dumbbells", "bench"],
    "goblet squat": ["dumbbells|kettlebell"],
    "suspended row": ["straps"],
    "face pull": ["cable|bands"],
    "squats - with bands": ["bands"],
    // From the steps in the catalog: the name alone misleads.
    "body tricep press": ["barbell", "rack"],
    "hyperextensions with no hyperextension bench": ["bench"],
    "weighted squat": ["bench", "special"],
    "wind sprints": ["pull_up_bar"],
    "flutter kicks": ["bench"],
    "seated leg tucks": ["bench"],
    "dumbbell lying pronation": ["dumbbells", "bench"],
    "reverse flyes": ["dumbbells", "bench"],
    "hip lift with band": ["bands", "rack|dumbbells"],
    "single-leg high box squat": ["box", "rack"],
    "car drivers": ["plates"],
    "tennis": [],
  };
  for (const [name, needs] of Object.entries(want)) assertEquals(labels.get(name), needs, name);
});

Deno.test("the check: all needs, either of two, not known, gym", () => {
  assertEquals(kitMissing(["barbell", "rack", "bench"], ["barbell", "bench"]), ["rack"]);
  assertEquals(kitAllows(["dumbbells|kettlebell"], ["kettlebell"]), true);
  assertEquals(kitAllows(["dumbbells|kettlebell"], ["bands"]), false);
  assertEquals(kitAllows([], []), true);
  assertEquals(kitAllows(["plates"], ["barbell"]), true);
  // Not labelled (made by the person, or invented) or kit not known: never hidden.
  for (const needs of [null, undefined]) assertEquals(kitAllows(needs, []), true);
  for (const kit of [null, undefined, ["gym"]]) assertEquals(kitAllows(["special"], kit), true);
  assertEquals(kitWord("dumbbells|kettlebell"), "dumbbells or kettlebell");
  assertEquals(kitWord("pull_up_bar"), "pull-up bar");
});

Deno.test("changes to the list", () => {
  assertEquals(changeKit(["dumbbells"], { add: ["bands"], remove: ["bench"] }), ["bands", "dumbbells"]);
  assertEquals(changeKit(null, { add: ["bands"] }), null);
  assertEquals(changeKit(null, { all: [] }), []);
  assertEquals(changeKit(["gym"], { remove: ["gym"] }), null);
  assertEquals(changeKit(["gym"], { remove: ["gym"], add: ["bands"] }), ["bands"]);
  assertEquals(changeKit(["gym"], { remove: ["rack"] })?.includes("bench"), true);
  assertEquals(changeKit(["gym"], { remove: ["rack"] })?.includes("rack"), false);
  assertEquals(readKitChange({ add: ["bands", "sofa"], remove: "bench" }), { add: ["bands"] });
  assertEquals(readKitChange({ all: ["sofa"] }), null);
  assertEquals(readKitChange({ all: [] }), { all: [] });
  for (const v of [null, {}, "bands", { add: [] }]) assertEquals(readKitChange(v), null);
  assertEquals(readKit("gym"), null);
});

const note = (value: string, more: Record<string, unknown> = {}) => ({ category: "equipment", key: "kit", value, ...more });

Deno.test("the first list: the sign-up answer and clear words", () => {
  const none = (w: string) => kitFromWords(prefsWithPlace("bodyweight", w));
  const home = (w: string) => kitFromWords(prefsWithPlace("home", w));
  assertEquals(kitFromWords(prefsWithPlace("gym", "no machines please")), ["gym"]);
  assertEquals(none(""), []);
  assertEquals(home(""), ["dumbbells"]);
  assertEquals(none("I also have a pull-up bar"), ["pull_up_bar"]);
  assertEquals(home("dumbbells, a bench and a pull up bar"), ["bench", "dumbbells", "pull_up_bar"]);
  assertEquals(home("I have kettlebells but no dumbbells"), ["kettlebell"]);
  assertEquals(home("No barbell, bench or rack"), ["dumbbells"]);
  assertEquals(home("I don't have a bench. I have bands."), ["bands", "dumbbells"]);
  assertEquals(none("I want to do bench press and buy dumbbells later"), []);
  assertEquals(none("I hate machines"), []);
  assertEquals(none("I ride my bike on weekends"), []);
  assertEquals(none("I have an exercise bike"), ["cardio_machine"]);
  assertEquals(none("I joined a gym"), ["gym"]);
  // Something, but not what: nothing is hidden.
  assertEquals(none("I have a home gym"), null);
  assertEquals(none("I have some weights"), null);
});

Deno.test("no sign-up answer: only when the words are clear", () => {
  for (const t of [null, "", "Home", "I like supersets", "dumbbells", "I prefer only dumbbells", "Dumbbells at home on weekdays, gym on weekends", "full home gym with a rack"]) {
    assertEquals(kitFromWords(t), null, String(t));
  }
  assertEquals(kitFromWords("No equipment, 20 minutes"), []);
  assertEquals(kitFromWords("No equipment except resistance bands"), ["bands"]);
  assertEquals(kitFromWords("I only have dumbbells and a bench"), ["bench", "dumbbells"]);
  assertEquals(kitFromWords("I train at the gym"), ["gym"]);
});

Deno.test("Drona's lasting notes change it, in order; a note for now does not", () => {
  const none = prefsWithPlace("bodyweight", "");
  const from = (p: string | null, ...m: unknown[]) => kitFromWords(p, m);
  assertEquals(from(none, note("bought resistance bands")), ["bands"]);
  assertEquals(from(none, note("sold the bench", { noted: "2026-12-10" }), note("has dumbbells and a bench", { noted: "2026-12-01" })), ["dumbbells"]);
  assertEquals(from(none, note("hotel gym this week", { kind: "for_now" })), []);
  assertEquals(from(none, note("trains at the gym now", { category: "schedule" })), ["gym"]);
  assertEquals(from(prefsWithPlace("gym", ""), note("the gym has no rack"))?.includes("gym"), true);
  assertEquals(from(prefsWithPlace("gym", ""), note("left the gym")), null);
  assertEquals(from(prefsWithPlace("gym", ""), note("now only has bands at home")), ["bands"]);
  assertEquals(from(none, note("some stuff in the garage")), null);
  assertEquals(from(none, note("likes machines", { category: "preference" })), []);
});

Deno.test("kit named for one request", () => {
  assertEquals(kitNamed("Build it with kettlebells"), ["kettlebell"]);
  assertEquals(kitNamed("make it harder"), []);
});

Deno.test("an exercise asked for by name wins; a refused one does not", () => {
  assertEquals(askedFor("Pull-up", "I want to do pull-ups"), true);
  assertEquals(askedFor("Bench Press", "I love bench press."), true);
  assertEquals(askedFor("Bench Press", "no bench press please"), false);
  assertEquals(askedFor("Hip Thrust", "I hate burpees. Add hip thrusts"), true);
  assertEquals(askedFor("Squat", "I like squats"), false);
  assertEquals(askedFor("Cable Crossover", "chest"), false);
  assertEquals(askedFor("Deadlift", ""), false);
});

Deno.test("only the plain sign-up answer is saved unasked; a list read out of free text is not", () => {
  const saved = (prefs: string, memory?: unknown) => fromSignUpAnswer(prefs, kitFromWords(prefs, memory));
  for (const place of ["gym", "home", "bodyweight"] as const) assertEquals(saved(prefsWithPlace(place, "I like mornings")!), true);
  assertEquals(saved(prefsWithPlace("home", "I have a bench")!), false);
  assertEquals(saved("Only dumbbells at home"), false);
  assertEquals(saved(prefsWithPlace("home", "")!, [{ category: "equipment", value: "Bought bands" }]), false);
  assertEquals(saved("I like mornings"), false);
});

Deno.test("a list with only unknown names is not known, not nothing", () => {
  assertEquals(readKit(["sofa"]), null);
  assertEquals(readKit([]), []);
  assertEquals(readKit(["sofa", "bench"]), ["bench"]);
});

Deno.test("common misspellings count: a missed word would hide what they own", () => {
  assertEquals(kitFromWords("At home: rower, dumbells"), ["cardio_machine", "dumbbells"]);
  for (const w of ["dumbell", "dumbel", "dumbbels", "dumb bells", "dumb-bells"]) assertEquals(kitFromWords(`Home, ${w}`), ["dumbbells"], w);
  assertEquals(kitFromWords("Home, barbel and kettlebel"), ["barbell", "kettlebell"]);
  assertEquals(kitFromWords("Home with zero equipment"), []);
});
