// deno test --allow-all supabase/functions/_shared/cardioPush.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { cardioWords, decideCardio } from "./cardioPush.ts";

const f = (goal: number, done: number, done_today = false) => ({ week: "2026-12-14", goal, done, done_today });

Deno.test("sent only while one or two sessions are open and today has none", () => {
  assertEquals(decideCardio(f(2, 1)), "send");
  assertEquals(decideCardio(f(2, 0)), "send");
  assertEquals(decideCardio(f(2, 2)), "goal_met");
  assertEquals(decideCardio(f(2, 3)), "goal_met");
  assertEquals(decideCardio(f(3, 2, true)), "done_today");
  assertEquals(decideCardio(f(4, 1)), "too_many_left");
});

Deno.test("the words: true counts, any day counts, never missed or behind", () => {
  assertEquals(cardioWords(f(2, 1)).title, "One cardio session left this week");
  assertEquals(cardioWords(f(3, 1)).title, "2 cardio sessions left this week");
  assertEquals(cardioWords(f(2, 1)).body.startsWith("1 of 2 done. "), true);
  assertEquals(cardioWords(f(1, 0)).body.startsWith("A walk"), true);
  for (const x of [f(1, 0), f(2, 0), f(3, 1), f(5, 4)]) {
    const w = cardioWords(x);
    assertEquals(/miss|behind|late|fail|should|—/i.test(`${w.title} ${w.body}`), false);
    assertEquals(/any day/.test(w.body), true);
  }
});
