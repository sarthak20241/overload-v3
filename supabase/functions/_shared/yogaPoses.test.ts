// deno test --allow-all supabase/functions/_shared/yogaPoses.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { isYoga, isYogaSearch, TWO_SIDED_POSES, YOGA_POSES, YOGA_SEARCH_FILTER } from "./yogaPoses.ts";
import { YOGA_FLOWS } from "../../../lib/warmup.ts";

Deno.test("the catalog rows are the app's poses, each one once", async () => {
  const sql = (await Promise.all(["20261221120000_yoga_pose_rows", "20261222120000_yoga_pose_rows_2"]
    .map((f) => Deno.readTextFile(new URL(`../../migrations/${f}.sql`, import.meta.url))))).join("\n");
  const rows = [...sql.matchAll(/^  \('((?:[^']|'')+)'\),?$/gm)].map((m) => m[1].replaceAll("''", "'"));
  assertEquals(rows, [...YOGA_POSES]);
});

Deno.test("two-sided poses are the ones the app's flows hold on each side", () => {
  const each = new Set(YOGA_FLOWS.flat().filter((m) => m.dose.includes("each side")).map((m) => m.name));
  assertEquals([...each].sort(), [...TWO_SIDED_POSES].sort());
});

Deno.test("a search for yoga finds every pose; other searches are not changed", () => {
  for (const q of ["yoga", "Yoga pose", "yoga flow"]) assert(isYogaSearch(q), q);
  for (const q of ["row", "yogurt", "twist"]) assert(!isYogaSearch(q), q);
  for (const p of YOGA_POSES) assert(YOGA_SEARCH_FILTER.includes(`"${p}"`), p);
});

Deno.test("a pose is yoga also without the word in its name", () => {
  for (const n of ["Cat-Cow", " child's pose ", "Yoga Flow"]) assert(isYoga(n), n);
  for (const n of ["Plank", "", null, "Russian Twist"]) assert(!isYoga(n), String(n));
});
