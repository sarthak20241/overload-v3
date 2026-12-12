// The web judges see the food as it was eaten, and the Precise cache keeps a
// cooked serving apart from the dry product (live, 2026-10-18: a cooked katori
// of dal was logged from a raw-dal panel, and that panel was cached under the
// bare name for every later cooked katori).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { eatenLabel, itemCacheKey } from "./parseMeal.ts";
import { excerptQuery, matchDecisions, searchQueries } from "./exaLookup.ts";

Deno.test("the line as eaten carries amount, unit and preparation", () => {
  assertEquals(
    eatenLabel({ name: "Arhar dal", quantity: 1, unit: "katori", prep: "cooked" }),
    "1 katori cooked Arhar dal",
  );
  // A preparation already in the name is not said twice.
  assertEquals(eatenLabel({ name: "boiled chana", quantity: 100, unit: "g", prep: "boiled" }), "100 g boiled chana");
  assertEquals(eatenLabel({ name: "ramen", quantity: 3, unit: "fork", prep: null }), "3 fork ramen");
  // Whole words only: "raw" is not already in "strawberry".
  assertEquals(eatenLabel({ name: "strawberry", quantity: 100, unit: "g", prep: "raw" }), "100 g raw strawberry");
});

Deno.test("a cooked serving and the dry product are different cache rows", () => {
  const cooked = itemCacheKey({ name: "Arhar dal", brand: null, prep: "cooked" });
  const plain = itemCacheKey({ name: "Arhar dal", brand: null, prep: null });
  assert(cooked !== plain, `${cooked} should differ from ${plain}`);
  assertEquals(cooked, itemCacheKey({ name: "cooked arhar dal", brand: null, prep: "cooked" }));
});

Deno.test("the search names the preparation", () => {
  const qs = searchQueries({ name: "Arhar dal", brand: null, prep: "cooked" });
  assert(qs.every((q) => q.toLowerCase().startsWith("cooked arhar dal")), qs.join(" | "));
  // A brand stays in front of the prepared food.
  const branded = searchQueries({ name: "arhar dal", brand: "Tata Sampann", prep: "cooked" });
  assert(branded.every((q) => q.startsWith("Tata Sampann cooked arhar dal")), branded.join(" | "));
  // No preparation: the queries are as before.
  assert(searchQueries({ name: "Arhar dal", brand: null }).every((q) => q.startsWith("Arhar dal")));
});

Deno.test("Exa judges pages against the food as eaten, and only when it is known", () => {
  const eaten = { name: "Arhar dal", brand: null, prep: "cooked", eaten: "1 katori cooked Arhar dal" };
  const withIt = matchDecisions(eaten, 1);
  assert(/"as_eaten":"1 katori cooked Arhar dal"/.test(withIt.decisionPrompt) && /dry or raw/.test(withIt.decisionPrompt), withIt.decisionPrompt);
  assert(/numbers as well as the words/.test(withIt.decisionPrompt));
  assert(String(withIt.questions.r1.instructions).includes("cooked Arhar dal"));
  const without = matchDecisions({ name: "Arhar dal", brand: null }, 1).decisionPrompt;
  assert(!/as_eaten/.test(without), without);
  // The excerpts are picked for the cooked food too, not its dry packet.
  assert(excerptQuery(eaten).startsWith("cooked Arhar dal"));
});

Deno.test("one question per result, each naming its own place", () => {
  const { questions } = matchDecisions({ name: "masti dahi", brand: "Amul" }, 3);
  assertEquals(Object.keys(questions), ["r1", "r2", "r3"]);
  assert(String(questions.r3.instructions).includes("search result 3 "));
});
