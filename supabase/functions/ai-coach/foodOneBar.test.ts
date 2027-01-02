// Run with: deno test --allow-all supabase/functions/ai-coach/foodOneBar.test.ts
//
// FOOD_ONE_AGENT in the food box (foodBar.ts runOneMessage): what the handler
// gets back from the one agent, and when it gets null and runs today's path.
//   - a card, a reply and a save card each map to the food box's own outcome
//   - a failed run, a thrown run and a cut card are null: today's path answers
//   - the model is Haiku (the parse model), never the agent's Sonnet
//   - tokens are counted once: on the card's result, or on the food_one row
//   - the free tier has no web label lookup

import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import { configureFoodBar, type FoodBarUsageRow, runOneMessage } from "./foodBar.ts";
import type { CardLine } from "./foodContext.ts";
import type { ParseMealDeps, PreviousItem } from "./parseMeal.ts";

type Use = { name: string; input: Record<string, unknown> };

function configure(script: Use[][] | "throw" | null, bodies: Record<string, unknown>[] = []) {
  let n = 0;
  configureFoodBar({
    intentMode: "on",
    anthropicApiKey: "test",
    parseModel: "haiku",
    agentModel: "sonnet",
    jev: null,
    callAnthropic: (async (b: Record<string, unknown>) => {
      bodies.push(JSON.parse(JSON.stringify(b)));
      if (script === "throw") throw new Error("network");
      if (!script) return { ok: false, status: 500, body: "down" };
      const uses = script[Math.min(n, script.length - 1)];
      n++;
      return {
        ok: true,
        data: {
          usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 800 },
          content: uses.map((u, i) => ({ type: "tool_use", id: `t${n}_${i}`, name: u.name, input: u.input })),
        },
      };
    }) as never,
  });
  return bodies;
}

const guava = {
  name: "Guava", quantity: 300, unit: "g", grams: 300, amount_assumed: false,
  source: "estimate", ref: null, per: "100g", kcal: 68, protein_g: 2.6, carb_g: 14.3, fat_g: 1,
};

function args(over: Partial<Parameters<typeof runOneMessage>[0]> = {}, rows: FoodBarUsageRow[] = []): Parameters<typeof runOneMessage>[0] {
  return {
    text: "300 gram guava", mealHint: null, localHour: 16, localDate: "2026-12-20", mode: "fast",
    recentTurns: [], pendingMeal: null, card: null,
    savedMealsP: Promise.resolve([]),
    readDiary: () => Promise.resolve({}),
    searchText: () => Promise.resolve([]),
    parseDeps: () => ({ searchFoods: () => Promise.resolve([]) }) as unknown as ParseMealDeps,
    web: true, supportsCreate: true,
    logUsage: (r) => rows.push(r),
    userId: "user_test",
    ...over,
  };
}

const line: CardLine = { food_name: "Roti", quantity: 2, serving_label: "roti", grams: 80, kcal: 240, protein_g: 8, carb_g: 44, fat_g: 4 };
const prev: PreviousItem = { food_id: null, food_name: "Roti", quantity: 2, serving_label: "roti", grams: 80, kcal: 240, protein_g: 8, carb_g: 44, fat_g: 4, source: "estimate", meal_type: "lunch" };

Deno.test("a plain log: one Haiku call, a log outcome, and the card's numbers are code's", async () => {
  const bodies = configure([[{ name: "log_meal", input: { lines: [guava] } }]]);
  const rows: FoodBarUsageRow[] = [];
  const got = await runOneMessage(args({}, rows));
  assert(got);
  assertEquals(bodies.length, 1);
  assertEquals(bodies[0].model, "haiku");
  assertEquals(got.outcome.action, "log");
  assertEquals(got.outcome.planned, "agent");
  assertEquals(got.result.parsed?.items[0].kcal, 204);
  assertEquals(got.result.parsed?.meal_type, "snack");
  assertEquals(got.firstParse, null);
});

Deno.test("tokens are counted once: on the card's result, and the food_one row carries none", async () => {
  configure([[{ name: "log_meal", input: { lines: [guava] } }]]);
  const rows: FoodBarUsageRow[] = [];
  const got = await runOneMessage(args({}, rows));
  assertEquals(got?.result.usage.input_tokens, 1000);
  assertEquals(got?.result.usage.cache_read_input_tokens, 800);
  const row = rows.find((r) => r.pipeline === "food_one")!;
  assertEquals([row.input_tokens, row.output_tokens, row.cache_read_tokens], [0, 0, 0]);
  assertEquals(row.metadata?.tokens_on, "parse_meal");
  assertEquals(row.status, "success");
});

Deno.test("a reply has no card to carry its tokens, so the food_one row counts them", async () => {
  configure([[{ name: "reply", input: { text: "Yes, guava is a good pick." } }]]);
  const rows: FoodBarUsageRow[] = [];
  const got = await runOneMessage(args({ text: "is guava good?" }, rows));
  assertEquals(got?.outcome.action, "reply");
  assertEquals(got?.outcome.reply, "Yes, guava is a good pick.");
  assertEquals(got?.result.parsed, null);
  assertEquals(got?.result.usage.input_tokens, 0);
  const row = rows.find((r) => r.pipeline === "food_one")!;
  assertEquals([row.input_tokens, row.output_tokens, row.cache_read_tokens], [1000, 50, 800]);
});

Deno.test("the app coach's answer reaches the app as the coach's: its words, and the change it offers", async () => {
  configure([[{ name: "ask_coach", input: { question: "set my calories to 2000", whole_message: true } }]]);
  const coach = () => Promise.resolve({ text: "2,000 kcal a day, when you confirm.", card: { name: "set_targets", input: { kcal: 2000 } } });
  const got = await runOneMessage(args({ text: "set my calories to 2000", coach }));
  assertEquals([got?.outcome.action, got?.outcome.reply, got?.outcome.coach, got?.outcome.coachCard?.name], ["reply", "2,000 kcal a day, when you confirm.", true, "set_targets"]);
});

Deno.test("a save card maps to the create outcome", async () => {
  configure([[{ name: "save_card_as_meal", input: { name: "Lunch", log_now: false, summary: "Lunch, 1 item. Want it in My Meals?" } }]]);
  const got = await runOneMessage(args({ text: "save this as lunch", card: { lines: [line], total: 1, previousItems: [prev] } }));
  assertEquals(got?.outcome.action, "create");
  assertEquals(got?.outcome.create?.tool, "create_custom_meal");
  assertEquals(got?.outcome.cardOpen, true);
});

Deno.test("a card on screen: the app's own numbers are what an edit rescales", async () => {
  configure([[{ name: "edit_line", input: { line: "L1", quantity: 3 } }]]);
  const got = await runOneMessage(args({ text: "make it 3", card: { lines: [line], total: 1, previousItems: [prev] } }));
  const it = got?.result.parsed?.items[0];
  assertEquals([it?.quantity, it?.grams, it?.kcal, it?.meal_type], [3, 120, 360, "lunch"]);
  assertEquals(got?.result.parsed?.corrects_previous, true);
});

Deno.test("a failed model call is null, so the handler runs today's path", async () => {
  configure(null);
  const rows: FoodBarUsageRow[] = [];
  assertEquals(await runOneMessage(args({}, rows)), null);
  assertEquals(rows.find((r) => r.pipeline === "food_one")?.status, "error");
});

Deno.test("a model call that throws is null, never an error to the person, and the try is on record", async () => {
  configure("throw");
  const rows: FoodBarUsageRow[] = [];
  assertEquals(await runOneMessage(args({}, rows)), null);
  const row = rows.find((r) => r.pipeline === "food_one");
  assertEquals([row?.status, row?.metadata?.kind, row?.metadata?.tokens_on], ["error", "failed", "this_row"]);
});

Deno.test("a card the app cut short is never reworked: null, and no model call", async () => {
  const bodies = configure([[{ name: "edit_line", input: { line: "L1", quantity: 3 } }]]);
  const cut = await runOneMessage(args({ card: { lines: [line], total: 5, previousItems: [prev] } }));
  assertEquals(cut, null);
  const uneven = await runOneMessage(args({ card: { lines: [line, line], total: 2, previousItems: [prev] } }));
  assertEquals(uneven, null);
  assertEquals(bodies.length, 0);
});

Deno.test("the free tier has lookup_food, but no web read behind it", async () => {
  let asked = 0;
  const bodies = configure([
    [{ name: "lookup_food", input: { name: "protein bar", brand: "X", web: true } }],
    [{ name: "log_meal", input: { lines: [guava] } }],
  ]);
  const got = await runOneMessage(args({
    web: false,
    parseDeps: () => ({ searchFoods: () => { asked++; return Promise.resolve([]); } }) as unknown as ParseMealDeps,
  }));
  assertEquals(got?.outcome.action, "log");
  assertEquals(asked, 1);
  assert(JSON.stringify(bodies[1].messages).includes("not available for this account"));
  assert(JSON.stringify(bodies[0].messages).includes("Web labels are not available"));
});

Deno.test("an app build that cannot draw a save card is not offered the save tools", async () => {
  const bodies = configure([[{ name: "log_meal", input: { lines: [guava] } }]]);
  await runOneMessage(args({ supportsCreate: false }));
  const names = (bodies[0].tools as { name: string }[]).map((t) => t.name);
  assertFalse(names.includes("save_card_as_meal"));
  assert(names.includes("log_meal"));
});

Deno.test("a question Drona asked is handed to the agent with the answer", async () => {
  const bodies = configure([[{ name: "log_meal", input: { lines: [guava] } }]]);
  await runOneMessage(args({ text: "2", pendingMeal: { status: "awaiting_clarification", text: "dosa", question: "How many dosas?" } }));
  assert(JSON.stringify(bodies[0].messages).includes("How many dosas?"));
});

Deno.test("a caller that gives no mode gets Quick: no lookup that costs money unless the person asks", async () => {
  const bodies = configure([[{ name: "log_meal", input: { lines: [guava] } }]]);
  await runOneMessage(args({ mode: null }));
  assert(JSON.stringify(bodies[0].messages).includes("Mode: Quick"));
});

Deno.test("a German app gets one language block after the others; an English app sends what it sent before", async () => {
  const systemOf = async (language?: string) => {
    const bodies = configure([[{ name: "log_meal", input: { lines: [guava] } }]]);
    await runOneMessage({ ...args({}, []), ...(language ? { language } : {}) });
    return bodies[0].system as { text: string; cache_control?: unknown }[];
  };
  const english = await systemOf();
  const german = await systemOf("de");
  assertEquals(german.slice(0, english.length), english);
  assertEquals(german.length, english.length + 1);
  assert(/German/.test(german[german.length - 1].text));
});
