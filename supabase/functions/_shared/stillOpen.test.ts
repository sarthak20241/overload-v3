import { assert, assertEquals } from "jsr:@std/assert@1";
import { stillOpen, stillOpenPush } from "./stillOpen.ts";
import { workoutWords } from "./workoutPush.ts";

const mon = new Date(2026, 11, 14, 12);
const on = (d: number) => new Date(2026, 11, d, 9);

Deno.test("nothing is open on the day it is due, or with no due day", () => {
  assertEquals(stillOpen(mon, [], on(14)), null);
  assertEquals(stillOpen(undefined, [], on(15)), null);
});

Deno.test("the day after a rest set by hand", () => {
  assertEquals(stillOpen(mon, ["2026-12-14"], on(15)), { due: "2026-12-14", late: 1, rested: true, first: true });
});

Deno.test("two rests by hand: the first day back is still the first day", () => {
  assertEquals(stillOpen(mon, ["2026-12-14", "2026-12-15"], on(16)), { due: "2026-12-14", late: 2, rested: true, first: true });
});

Deno.test("a day that went by with no word: said once by the reminder, gone after three days", () => {
  assertEquals(stillOpen(mon, [], on(15))?.first, true);
  assertEquals(stillOpen(mon, [], on(16)), { due: "2026-12-14", late: 2, rested: false, first: false });
  assert(stillOpen(mon, [], on(17)));
  assertEquals(stillOpen(mon, [], on(18)), null);
});

Deno.test("the reminder takes the words, and only when the pick is marked", () => {
  const s = { session: "Push A", exercises: 6, lift: null, unit: "kg" };
  assertEquals(workoutWords({ ...s, still_open: true }, false, "2026-12-15"), stillOpenPush("Push A"));
  assertEquals(workoutWords(s, false, "2026-12-15").title, "Today: Push A");
  assertEquals(workoutWords({ ...s, still_open: true }, true, "2026-12-15").title, "Your first session is ready");
});
