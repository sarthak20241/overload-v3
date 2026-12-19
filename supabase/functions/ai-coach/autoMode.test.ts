// Auto (.planning/auto-food-mode-plan.md): one Quick call, then each line takes
// its own path. A plain food never reaches the catalog or the web; a branded
// one is looked up as Precise does, and only it.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { mergeAutoLines, type ParseMealDeps, type ParseProgress, resolveParseTier, rowQuickItem, runParseMeal } from "./parseMeal.ts";
import { foodAutoFor, parseModeOf, tierSelectedOf } from "./foodIntent.ts";

const line = (name: string, brand: string | null, over: Record<string, unknown> = {}) => ({
  name, brand, quantity: 1, unit: "serving", prep: null, typed_weight: null,
  label_applies: false, label_serving_g: null, label_serving_kcal: null, label_pieces_per_serving: null,
  est_kcal: 200, est_protein_g: 10, est_carb_g: 22.5, est_fat_g: 8, est_total_g: 50, ...over,
});
const ROTI = line("roti", null, { quantity: 2, unit: "piece", est_total_g: 80 });
const BAR = line("protein bar", "Yoga Bar", { unit: "bar" });

const cacheRow = (key: string, name: string, brand: string | null, over: Record<string, unknown> = {}) => ({
  cache_key: key, display_name: name, brand, base_unit: "g",
  kcal: 400, protein_g: 20, carb_g: 50, fat_g: 13.3, fiber_g: 5,
  servings: [], evidence: [], verified: true, ...over,
});

interface Opts {
  items: unknown[];
  cache?: Record<string, unknown>;
  /** What the catalog returns. Default: nothing. */
  catalog?: unknown[];
  /** decide's reply, or a status to fail with. */
  decide?: unknown[] | number;
  /** The saved foods Jev is asked about; it says yes to every one. */
  memory?: unknown[];
  events?: ParseProgress[];
}

function stub(o: Opts) {
  const lookups: string[] = [];
  const calls: any[] = [];
  const deps = {
    anthropicApiKey: "k", model: "m", maxTokens: 100, timeoutMs: 1000, webSearchEnabled: true,
    searchFoods: async (q: string) => { lookups.push(`search:${q}`); return o.catalog ?? []; },
    backfillOffFood: async () => null,
    preciseCacheGet: async (k: string) => { lookups.push(`cache:${k}`); return o.cache?.[k] ?? null; },
    getFoodPer100: async () => null,
    getFoodServings: async () => [],
    onProgress: (p: ParseProgress) => { o.events?.push(p); },
    ...(o.memory
      ? {
        userMemory: { load: async () => ({ entries: o.memory, timeZone: null }) },
        jev: {
          apiKey: "j", timeoutMs: 1000,
          fetchFn: (async () => { throw new Error("no jev in this test"); }) as typeof fetch,
        },
      }
      : {}),
    fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).includes("anthropic")) {
        lookups.push("http");
        return new Response("[]", { status: 200 });
      }
      const body = JSON.parse(String(init!.body));
      calls.push(body);
      const tool = body.tool_choice?.name;
      const reply = (name: string, input: unknown) =>
        new Response(JSON.stringify({ stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "tool_use", name, input }] }), { status: 200 });
      if (tool === "estimate_meal") return reply(tool, { declined: false, meal_type_from_text: null, items: o.items });
      if (tool === "log_meal") {
        if (typeof o.decide === "number") return new Response("no", { status: o.decide });
        return reply(tool, { meal_type: "lunch", items: o.decide ?? [], drona_line: "ok" });
      }
      lookups.push("web");
      return new Response(JSON.stringify({ stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [] }), { status: 200 });
    }) as typeof fetch,
  };
  return { deps: deps as unknown as ParseMealDeps, lookups, calls };
}

const INPUT = {
  text: "lunch", localHour: 13, mealHint: null, mode: "auto" as const,
  recentFoods: [], todayTotals: null, targets: null,
};
const keyOf = async (item: { name: string; brand: string | null }) =>
  (await import("./parseMeal.ts")).itemCacheKey({ ...item, prep: null });

Deno.test("auto, all plain: the cache is read, the catalog and the web are not", async () => {
  const s = stub({ items: [ROTI] });
  const r = await runParseMeal(s.deps, INPUT);
  assertEquals(s.lookups, [`cache:${await keyOf({ name: "roti", brand: null })}`]);
  assertEquals(s.calls.length, 1);
  assertEquals(r.parsed!.items.map((i) => [i.food_name, i.kcal, i.source]), [["roti", 200, "estimate"]]);
  assertEquals(r.tier, "fast");
  assertEquals(r.parsed!.items[0].numbers_tier, undefined);
});

Deno.test("auto, a plain cache hit serves the row at the line's weight, as precise numbers", async () => {
  const key = await keyOf({ name: "roti", brand: null });
  const s = stub({ items: [ROTI], cache: { [key]: cacheRow(key, "Roti", null) } });
  const [roti] = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assertEquals([roti.grams, roti.kcal, roti.numbers_tier, roti.food_id], [80, 320, "precise", null]);
});

// "medium" is what Precise gives a row with no catalog id too (verifyItems).
Deno.test("auto, branded cache hit: no web, no decide, the row's own serving sets the weight", async () => {
  const key = await keyOf({ name: "protein bar", brand: "Yoga Bar" });
  const s = stub({
    items: [{ ...BAR, quantity: 2 }],
    cache: { [key]: cacheRow(key, "Yoga Bar protein bar", "Yoga Bar", { servings: [{ label: "1 bar (60 g)", grams: 60, is_default: true }] }) },
  });
  const [bar] = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assertEquals(s.lookups.filter((l) => !l.startsWith("cache:")), []);
  assertEquals(s.calls.length, 1);
  assertEquals([bar.grams, bar.kcal, bar.numbers_tier, bar.confidence], [120, 480, "precise", "medium"]);
});

Deno.test("auto, mixed: only the branded food is looked up, and each line has its own tier and place", async () => {
  const key = await keyOf({ name: "protein bar", brand: "Yoga Bar" });
  const s = stub({ items: [ROTI, BAR, line("banana", null)], cache: { [key]: cacheRow(key, "Yoga Bar protein bar", "Yoga Bar") } });
  const items = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assertEquals(items.map((i) => i.numbers_tier ?? "fast"), ["fast", "precise", "fast"]);
  assertEquals(items.map((i) => i.food_name), ["roti", "Yoga Bar protein bar", "banana"]);
  assertEquals(s.lookups.some((l) => l.startsWith("search:") || l === "web"), false);
});

Deno.test("auto, a branded food no source has is searched for, then is an estimate with no decide call", async () => {
  const s = stub({ items: [ROTI, BAR] });
  const items = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assert(s.lookups.includes("web"));
  assertEquals(s.lookups.some((l) => l.startsWith("search:") && l.includes("roti")), false);
  assertEquals(s.calls.some((c) => c.tool_choice?.name === "log_meal"), false);
  assertEquals(items.map((i) => [i.source, i.kcal, i.numbers_tier]), [["estimate", 200, undefined], ["estimate", 200, undefined]]);
});

const CATALOG = [{
  food_id: "row-1", name: "Yoga Bar protein bar", brand: "Yoga Bar", base_unit: "g",
  kcal: 400, protein_g: 20, carb_g: 50, fat_g: 13.3, fiber_g: null, servings: [], source: "catalog",
}];
const DECIDED = {
  food_id: "row-1", food_name: "Yoga Bar protein bar", quantity: 1, serving_label: "bar", grams: 60,
  kcal: 240, protein_g: 12, carb_g: 30, fat_g: 8, source: "catalog", confidence: "high",
};

Deno.test("auto, unconfirmed rows go to decide, which sees only that food", async () => {
  // decide also writes a roti nobody asked it about: it must not land twice.
  const s = stub({ items: [ROTI, BAR, line("banana", null)], catalog: CATALOG, decide: [{ ...DECIDED, food_id: null, food_name: "roti", source: "estimate" }, DECIDED] });
  const r = await runParseMeal(s.deps, INPUT);
  const asked = JSON.parse(s.calls.find((c) => c.tool_choice?.name === "log_meal")!.messages[0].content);
  assertEquals(asked.items.map((i: { name: string }) => i.name), ["protein bar"]);
  assertEquals(asked.user_text.includes("roti"), false);
  assertEquals(r.parsed!.items.map((i) => i.food_name), ["roti", "Yoga Bar protein bar", "banana"]);
  assertEquals(r.parsed!.items.map((i) => i.numbers_tier ?? "fast"), ["fast", "precise", "fast"]);
});

Deno.test("auto, a failed decide call costs no food: that line is an estimate", async () => {
  const s = stub({ items: [ROTI, BAR], catalog: CATALOG, decide: 400 });
  const items = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assertEquals(items.map((i) => [i.food_name, i.source]), [["roti", "estimate"], ["Yoga Bar protein bar", "estimate"]]);
});

Deno.test("auto paints the rows first, with no number on a branded one, then one fill", async () => {
  const events: ParseProgress[] = [];
  await runParseMeal(stub({ items: [ROTI, BAR], catalog: CATALOG, decide: [DECIDED], events }).deps, INPUT);
  assertEquals(events.map((e) => e.kind), ["items", "fill"]);
  const first = events[0] as Extract<ParseProgress, { kind: "items" }>;
  assertEquals(first.items.map((i) => i.est_kcal), [200, null]);
});

// A saved food whose alias is the line's own words answers with no model call.
const saved = (name: string, tier: string) => ({
  food_name: name, food_id: null, grams: 100, quantity: 1, serving_label: "100 g",
  kcal: 999, protein_g: 10, carb_g: 10, fat_g: 10, fiber_g: null,
  source: "estimate", tier, note: null, logged_at: new Date().toISOString(),
  confirmed_aliases: [name.toLowerCase()],
});

Deno.test("auto, memory: a Quick guess answers a plain line but never a branded one", async () => {
  const served = async (item: unknown, name: string, tier: string, text = INPUT.text) => {
    const s = stub({ items: [item], memory: [saved(name, tier)] });
    const r = await runParseMeal(s.deps, { ...INPUT, text });
    return r.tool_calls.includes("user_memory_match");
  };
  assertEquals(await served(ROTI, "roti", "fast"), true);
  assertEquals(await served(BAR, "Yoga Bar protein bar", "fast"), false);
  assertEquals(await served(BAR, "Yoga Bar protein bar", "precise"), true);
  // "My usual" asks for the food as it was logged, whatever its tier.
  assertEquals(await served(BAR, "Yoga Bar protein bar", "fast", "my usual yoga bar protein bar"), true);
});

Deno.test("auto, the user's own total on a branded food: nothing is looked up", async () => {
  const s = stub({ items: [{ ...BAR, stated: { kcal: 250, basis: "total" } }] });
  const [bar] = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assertEquals(s.lookups, []);
  assertEquals(bar.kcal, 250);
});

Deno.test("rowQuickItem: typed weight, then the row's serving, then the model's weight, else nothing", () => {
  const cand = { food_id: "x", name: "Bar", brand: null, base_unit: "g", kcal: 400, protein_g: 20, carb_g: 50, fat_g: 13, fiber_g: null, servings: [{ label: "1 bar", grams: 60, is_default: true }], source: "catalog" } as never;
  const it = (o: Record<string, unknown>) => ({ name: "bar", brand: "Y", quantity: 2, unit: "bar", prep: null, est: { kcal: 1, protein_g: 1, carb_g: 1, fat_g: 1, total_g: 70 }, ...o }) as never;
  assertEquals(rowQuickItem(cand, it({ quantity: 45, unit: "g" }))!.grams, 45);
  assertEquals(rowQuickItem(cand, it({ typedGrams: 50 }))!.grams, 50);
  assertEquals(rowQuickItem(cand, it({}))!.grams, 120);
  assertEquals(rowQuickItem(cand, it({ unit: "pack" }))!.grams, 70);
  // The pack's serving when the model's weight agrees (146 near 170), never
  // when it does not (3 crackers are not 3 servings of 14.4 g).
  const serving = (grams: number) => ({ ...(cand as Record<string, unknown>), servings: [{ label: `1 serving (${grams} g)`, grams }] }) as never;
  const est = (total_g: number) => ({ kcal: 1, protein_g: 1, carb_g: 1, fat_g: 1, total_g });
  assertEquals(rowQuickItem(serving(146), it({ quantity: 1, unit: "serving", est: est(170) }))!.grams, 146);
  assertEquals(rowQuickItem(serving(14.4), it({ quantity: 3, unit: "piece", est: est(12) }))!.grams, 12);
  assertEquals(rowQuickItem(cand, it({ unit: "pack", est: null })), null);
});

Deno.test("auto, a branded food is looked up without a preparation the user never wrote", async () => {
  const maggi = { ...line("noodles", "Maggi"), prep: "cooked" };
  const keys = async (text: string) => {
    const s = stub({ items: [maggi, { ...line("rice", null), prep: "cooked" }] });
    await runParseMeal(s.deps, { ...INPUT, text });
    return s.lookups.filter((l) => l.startsWith("cache:")).sort();
  };
  const { itemCacheKey } = await import("./parseMeal.ts");
  const key = (name: string, brand: string | null, prep: string | null) => `cache:${itemCacheKey({ name, brand, prep })}`;
  assertEquals(await keys("maggi and rice"), [key("noodles", "Maggi", null), key("rice", null, "cooked")].sort());
  assertEquals(await keys("cooked maggi and rice"), [key("noodles", "Maggi", "cooked"), key("rice", null, "cooked")].sort());
});

Deno.test("auto, a row of another form: a plain food keeps its estimate, a branded one asks decide for the amount", async () => {
  // Cooked dal, 80 kcal per 100 g, against a raw row of 340.
  const dalKey = await keyOf({ name: "dal", brand: null });
  const dal = line("dal", null, { unit: "katori", est_kcal: 120, est_protein_g: 7, est_carb_g: 18, est_fat_g: 2, est_total_g: 150 });
  const plain = stub({ items: [dal], cache: { [dalKey]: cacheRow(dalKey, "Dal", null, { kcal: 340 }) } });
  const [d] = (await runParseMeal(plain.deps, INPUT)).parsed!.items;
  assertEquals([d.kcal, d.source, d.numbers_tier], [120, "estimate", undefined]);

  // One packet as a 300 g bowl against the dry pack's 400 kcal per 100 g.
  const key = await keyOf({ name: "noodles", brand: "Maggi" });
  const bowl = line("noodles", "Maggi", { unit: "packet", est_kcal: 330, est_protein_g: 8, est_carb_g: 45, est_fat_g: 13, est_total_g: 300 });
  const row = cacheRow(key, "Maggi noodles", "Maggi");
  const decide = [{ ...DECIDED, food_id: `fs:pc_${key}`, food_name: "Maggi noodles", serving_label: "packet", grams: 70 }];
  const s = stub({ items: [bowl], cache: { [key]: row }, decide });
  const [m] = (await runParseMeal(s.deps, INPUT)).parsed!.items;
  assertEquals(s.calls.filter((c) => c.tool_choice?.name === "log_meal").length, 1);
  assertEquals([m.grams, m.kcal], [70, 280]);

  // A typed weight is the user's: no guess, no decide call. The row's number is
  // far from the call's own, so the line says it is unsure.
  const typed = stub({ items: [{ ...bowl, quantity: 70, unit: "g" }], cache: { [key]: row } });
  const [t] = (await runParseMeal(typed.deps, INPUT)).parsed!.items;
  assertEquals([typed.calls.length, t.grams, t.kcal, t.confidence], [1, 70, 280, "low"]);
});

Deno.test("mergeAutoLines: two foods of one brand each keep their own place", () => {
  const l = (food_name: string) => ({ food_name }) as never;
  const out = mergeAutoLines([null, l("roti"), null], [
    { idx: 0, resolved: { name: "oats", candidates: [] } as never },
    { idx: 2, resolved: { name: "muesli", candidates: [] } as never },
  ], [l("Yoga Bar muesli"), l("Yoga Bar oats")]);
  assertEquals(out.map((i) => i.food_name), ["Yoga Bar oats", "roti", "Yoga Bar muesli"]);
});

Deno.test("the switch: off is Quick, never Thorough; a follow-up runs as Quick's does", () => {
  const on = { fast: true, superOn: true, auto: true };
  assertEquals(parseModeOf("auto", on), "auto");
  assertEquals(parseModeOf("auto", { ...on, auto: false }), "fast");
  assertEquals(parseModeOf("auto", { ...on, superOn: false }), "fast");
  assertEquals(parseModeOf("auto", { ...on, fast: false }), null);
  assertEquals([parseModeOf("fast", on), parseModeOf("super", on), parseModeOf(undefined, on)], ["fast", "super", null]);
  assertEquals(resolveParseTier("auto", false), "fast");
  assertEquals(resolveParseTier("auto", true), "thorough");
  assertEquals(tierSelectedOf({ speed: "auto" }), "auto");
  assertEquals([undefined, "", "off", "on", "user_a, user_b"].map((v) => foodAutoFor(v, "user_b")), [false, false, false, true, true]);
});
