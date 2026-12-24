// Run with: deno test --allow-all supabase/functions/ai-coach/exaLookup.test.ts
//
// Precise's Exa web lookup. The network is faked at fetch, so these run the
// real client, the real question shapes and the real panel/arithmetic code,
// and count what each step was asked to do.

import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  brandFromPages,
  findPanelText,
  foodLabel,
  isBrandSite,
  matchDecisions,
  namesProduct,
  onBrandSite,
  type PageReport,
  preferBrandSite,
  readingFromReport,
  readReport,
  runExaLookup,
  searchObjective,
  servingSize,
  textForReader,
  type ExaLookupDeps,
} from "./exaLookup.ts";
import { EXA_SEARCH_USD, exaSearch } from "./exa.ts";
import { badLabel, findLabel, type ParseMealDeps, superLookupOne } from "./parseMeal.ts";

// ── Pure helpers ────────────────────────────────────────────────────────────

const PANEL =
  "Nutrition Information (per 100 g): Energy 72 kcal, Protein 3.1 g, Carbohydrate 4.6 g, " +
  "of which sugars 4.6 g, Total Fat 4.5 g, Saturated Fat 2.8 g. Serving size 200 g.";

Deno.test("findPanelText finds the panel inside a long page", () => {
  const page = "Buy now! Free delivery. ".repeat(400) + PANEL + " Reviews and ratings. ".repeat(300);
  const got = findPanelText(page);
  assert(got !== null);
  assert(got!.includes("Energy 72 kcal"));
  assert(got!.includes("Total Fat 4.5 g"));
  assert(got!.length <= 1600);
});

Deno.test("findPanelText ignores marketing that only name-drops protein", () => {
  assertEquals(findPanelText("High protein snack! Packed with protein for your gym day."), null);
  assertEquals(findPanelText(null), null);
});

Deno.test("findPanelText reads prose, short words and Hindi labels, not calories alone", () => {
  assert(findPanelText("A 100 g cup gives you 72 calories, 3.1 g of protein, 4.6 g of carbs and 4.5 g of fat.") !== null);
  assert(findPanelText("Per 100g: 72 cals, 3.1g protein, 4.6g carbohydrate, 4.5g fat") !== null);
  assert(findPanelText("ऊर्जा 72 किलो कैलोरी, प्रोटीन 3.1 ग्राम, कार्बोहाइड्रेट 4.6 ग्राम, वसा 4.5 ग्राम") !== null);
  // Calories with no macros is not a panel: the row needs protein, carbs and fat.
  assertEquals(findPanelText("Amul Masti Dahi has about 72 calories per 100 g."), null);
});

Deno.test("foodLabel does not repeat a brand already in the name", () => {
  assertEquals(foodLabel({ name: "Amul masti dahi", brand: "Amul" }), "Amul masti dahi");
  assertEquals(foodLabel({ name: "rice cake", brand: "Pintola" }), "Pintola rice cake");
  assertEquals(foodLabel({ name: "banana", brand: null }), "banana");
  // Spaced in the user's words, joined on the label.
  assertEquals(foodLabel({ name: "FitZo Protein Bar Vanilla", brand: "Fit Zo" }), "FitZo Protein Bar Vanilla");
});

const report = (over: Partial<PageReport>): PageReport => ({
  page_id: "p1", same_food: true, basis: "per_100g", serving_grams: null, serving_label: null, serving_count: null, serving_unit: null,
  kcal: 72, energy_kj: null, protein_g: 3.1, carb_g: 4.6, fat_g: 4.5, fiber_g: null, brand: null, ...over,
});

Deno.test("readingFromReport keeps a per-100 g panel as printed", () => {
  const r = readingFromReport(report({}), "https://www.bigbasket.com/pd/1");
  assertEquals(r?.per_100, { kcal: 72, protein_g: 3.1, carb_g: 4.6, fat_g: 4.5, fiber_g: null });
  assertEquals(r?.source, "web");
  assertEquals(r?.via, "web_search");
});

Deno.test("readingFromReport converts per serving to per 100 g in code", () => {
  const r = readingFromReport(
    report({ basis: "per_serving", serving_grams: 30, kcal: 150, protein_g: 6, carb_g: 18, fat_g: 6 }),
    "https://example.com/x",
  );
  assertEquals(r?.per_100, { kcal: 500, protein_g: 20, carb_g: 60, fat_g: 20, fiber_g: null });
});

Deno.test("readingFromReport converts a kJ-only label", () => {
  const r = readingFromReport(report({ kcal: null, energy_kj: 418.4 }), "https://example.com/x");
  assertEquals(r?.per_100.kcal, 100);
});

Deno.test("readingFromReport rejects what cannot be a per-100 g panel", () => {
  // Per-pack numbers read as per 100 g.
  assertEquals(readingFromReport(report({ kcal: 2400 }), "https://e.com"), null);
  assertEquals(readingFromReport(report({ protein_g: 60, carb_g: 40, fat_g: 20 }), "https://e.com"), null);
  // A serving with no grams cannot be converted.
  assertEquals(readingFromReport(report({ basis: "per_serving", serving_grams: null }), "https://e.com"), null);
  assertEquals(readingFromReport(report({ same_food: false }), "https://e.com"), null);
  assertEquals(readingFromReport(report({ basis: "none" }), "https://e.com"), null);
});

Deno.test("readingFromReport classifies FatSecret and Open Food Facts pages", () => {
  assertEquals(readingFromReport(report({}), "https://www.fatsecret.co.in/x")?.source, "fatsecret");
  assertEquals(readingFromReport(report({}), "https://world.openfoodfacts.org/p/1")?.source, "off");
});

// ── The whole lookup, network faked ─────────────────────────────────────────

interface Calls {
  search: string[];
  /** The country each search asked Exa to suit. */
  countries: Array<string | null>;
  bodies: any[];
  /** Every other host the lookup called. Exa is the only one it needs. */
  others: string[];
  read: number;
  readPages: string[][];
  readTexts: string[][];
}

const page = (title: string, url: string, highlight: string | null, text: string | null = highlight) => ({
  id: url, title, url, ...(highlight ? { highlights: [highlight] } : {}), ...(text ? { text } : {}),
});
const RIGHT = page("Amul Masti Dahi 400 g", "https://www.bigbasket.com/pd/amul-masti-dahi", "Amul Masti Dahi. " + PANEL, "Amul Masti Dahi product page. " + PANEL);
const WRONG = page("Amul Mishti Doi 100 g", "https://www.blinkit.com/prn/amul-mishti-doi", "Amul Mishti Doi. Energy 150 kcal, Protein 3 g, Carbohydrate 22 g, Fat 4 g per 100 g");

function fakeNet(opts: {
  searches?: Array<{ status?: number; results?: any[] }>;
  /** Exa's yes for one result. null = a refusal. */
  yes?: (r: { title: string }) => number | null;
  cost?: number;
}, calls: Calls): typeof fetch {
  let searchIdx = 0;
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (u !== "https://api.exa.ai/search") {
      calls.others.push(u);
      throw new Error(`unexpected fetch ${u}`);
    }
    calls.search.push(body.query);
    calls.countries.push(body.userLocation ?? null);
    calls.bodies.push(body);
    const s = opts.searches?.[searchIdx++] ?? { results: [] };
    if (s.status && s.status !== 200) return Response.json({ error: "nope" }, { status: s.status });
    const results = s.results ?? [];
    // Every question asked is answered, by place in the results, as Exa does.
    const answers: Record<string, unknown> = {};
    for (const key of Object.keys(body.decisions?.questions ?? {})) {
      const r = results[Number(key.slice(1)) - 1];
      const noul = !r ? 0.01 : opts.yes ? opts.yes(r) : 0.95;
      answers[key] = noul === null ? { type: "refusal" } : { type: "noul", noul };
    }
    return Response.json({
      requestId: "x", results,
      ...(body.decisions ? { decisions: { answers } } : {}),
      ...(opts.cost === undefined ? {} : { costDollars: { total: opts.cost } }),
    });
  }) as typeof fetch;
}

/** The reader: reports every page it was shown as a per-100 g panel read off
 *  its own text, so a page it should never have seen shows up in the numbers. */
function reader(calls: Calls) {
  return async (payload: Record<string, unknown>) => {
    calls.read++;
    const msg = JSON.parse((payload.messages as Array<{ content: string }>)[0].content);
    calls.readPages.push(msg.pages.map((p: { site: string }) => p.site));
    calls.readTexts.push(msg.pages.map((p: { text: string }) => p.text));
    return {
      content: [{
        type: "tool_use",
        name: "report_page_panels",
        input: {
          pages: msg.pages.map((p: { page_id: string; text: string }) => {
            const kcal = Number(/Energy (\d+) kcal/.exec(p.text)?.[1] ?? NaN);
            return {
              page_id: p.page_id, same_food: true, basis: "per_100g", serving_grams: 200,
              serving_label: "1 cup (200 g)", kcal, protein_g: 3, carb_g: 5, fat_g: 4, fiber_g: null,
            };
          }),
        },
      }],
    };
  };
}

function lookupDeps(fetchFn: typeof fetch, calls: Calls): ExaLookupDeps {
  return {
    exa: { apiKey: "exa-test", timeoutMs: 3000, fetchFn },
    country: "IN",
    model: "m",
    callModel: reader(calls),
  };
}

const newCalls = (): Calls => ({ search: [], countries: [], bodies: [], others: [], read: 0, readPages: [], readTexts: [] });
const DAHI = { name: "masti dahi", brand: "Amul" };

Deno.test("Exa's judgement drops the wrong product before the reader ever sees it", async () => {
  const calls = newCalls();
  const net = fakeNet({
    // The wrong product first: an answer read one place off would pick it.
    searches: [{ results: [WRONG, RIGHT] }],
    yes: (r) => (r.title.includes("Masti") ? 0.93 : 0.08),
    cost: 0.007,
  }, calls);
  const out = await runExaLookup(lookupDeps(net, calls), DAHI);
  assertEquals(out.unavailable, false);
  assertEquals(calls.readPages, [["bigbasket.com"]]);
  assertEquals(out.finding?.readings.map((r) => r.per_100.kcal), [72]);
  assertEquals(out.finding?.serving_grams, 200);
  assertEquals(out.usd, 0.007);
  // One request found and judged the pages. No page fetch, no call to Jev.
  assertEquals(calls.search.length, 1);
  assertEquals(calls.others, []);
});

Deno.test("a result with no url keeps its place, so the answers never shift by one", async () => {
  const calls = newCalls();
  const net = fakeNet({
    searches: [{ results: [{ ...WRONG, url: "" }, RIGHT, WRONG] }],
    yes: (r) => (r.title.includes("Masti") ? 0.93 : 0.08),
  }, calls);
  await runExaLookup(lookupDeps(net, calls), DAHI);
  assertEquals(calls.readPages, [["bigbasket.com"]]);
});

Deno.test("an Exa outage is reported as unavailable, so the caller can fall back", async () => {
  const calls = newCalls();
  const out = await runExaLookup(lookupDeps(fakeNet({ searches: [{ status: 401 }] }, calls), calls), DAHI);
  assertEquals(out.unavailable, true);
  assertEquals(out.finding, null);
  assertEquals(out.usd, 0);
  assertEquals(calls.read, 0);
});

Deno.test("out of credits is an outage too, and is named in the trace", async () => {
  const calls = newCalls();
  const out = await runExaLookup(lookupDeps(fakeNet({ searches: [{ status: 402 }] }, calls), calls), DAHI);
  assertEquals(out.unavailable, true);
  assertEquals((out.steps[0].result as { failure: string }).failure, "out_of_credits");
});

Deno.test("credits running out on the second search still falls back", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [WRONG] }, { status: 402 }], yes: () => 0.1 }, calls);
  const out = await runExaLookup(lookupDeps(net, calls), DAHI);
  assertEquals(calls.search.length, 2);
  assertEquals(out.unavailable, true);
  assertEquals(out.finding, null);
});

Deno.test("no relevant page on the first search runs the second, and stops there", async () => {
  const calls = newCalls();
  const net = fakeNet({
    // The second search returns the page already judged, and first: only the
    // new one counts, under its own answer.
    searches: [{ results: [WRONG] }, { results: [WRONG, RIGHT] }],
    yes: (r) => (r.title.includes("Masti") ? 0.9 : 0.1),
  }, calls);
  const out = await runExaLookup(lookupDeps(net, calls), DAHI);
  assertEquals(calls.search.length, 2);
  assertEquals(out.usd, 2 * EXA_SEARCH_USD);
  assertEquals(calls.readPages, [["bigbasket.com"]]);
  assertEquals(out.finding?.readings.length, 1);
});

Deno.test("found nothing is an answer, not an outage", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [WRONG] }, { results: [] }], yes: () => 0.1 }, calls);
  const out = await runExaLookup(lookupDeps(net, calls), DAHI);
  assertEquals(out.unavailable, false);
  assertEquals(out.searchedNoLabel, true);
  assertEquals(out.finding, null);
  assertEquals(calls.read, 0);
});

Deno.test("Exa could not judge (every answer a refusal): the reader still gets the pages", async () => {
  const calls = newCalls();
  const out = await runExaLookup(lookupDeps(fakeNet({ searches: [{ results: [RIGHT] }], yes: () => null }, calls), calls), DAHI);
  assertEquals(out.unavailable, false);
  assertEquals(out.finding?.readings.length, 1);
  assert(out.steps.some((s) => s.tool === "web_relevance" && (s.input as { mode: string }).mode === "fallback"));
});

Deno.test("one refusal among answers is a no for that page, not a fallback for all", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [WRONG, RIGHT] }], yes: (r) => (r.title.includes("Masti") ? 0.9 : null) }, calls);
  await runExaLookup(lookupDeps(net, calls), DAHI);
  assertEquals(calls.readPages, [["bigbasket.com"]]);
});

Deno.test("every search says what it is for: the food as eaten, and the maker's page only when there is a maker", async () => {
  const calls = newCalls();
  await runExaLookup(lookupDeps(fakeNet({ searches: [{ results: [RIGHT] }] }, calls), calls), DAHI);
  assert(calls.bodies[0].objective.includes("Amul masti dahi") && calls.bodies[0].objective.includes("maker's own page"));
  const plain = searchObjective({ name: "arhar dal", brand: null, prep: "cooked" });
  assert(plain.includes("cooked arhar dal") && !plain.includes("maker"), plain);
  assert(searchObjective({ name: "x ".repeat(5000), brand: "y ".repeat(5000) }).length <= 4096);
});

Deno.test("a yes for a place with no result is not used", async () => {
  // Seen live 2026-12-12: 3 results came back, and questions 4 to 8 said yes.
  const calls = newCalls();
  const fetchFn = (async () =>
    Response.json({
      results: [WRONG],
      decisions: { answers: { r1: { type: "noul", noul: 0.1 }, r2: { type: "noul", noul: 0.95 }, r8: { type: "noul", noul: 0.9 } } },
    })) as typeof fetch;
  const out = await runExaLookup(lookupDeps(fetchFn, calls), DAHI);
  assertEquals(calls.read, 0);
  assertEquals(out.searchedNoLabel, true);
});

Deno.test("Exa refusing our options shows in the trace, and the reader still gets the pages", async () => {
  const calls = newCalls();
  let n = 0;
  const fetchFn = (async () =>
    n++ === 0 ? Response.json({ error: "userLocation is not valid" }, { status: 400 }) : Response.json({ results: [RIGHT] })) as typeof fetch;
  const out = await runExaLookup(lookupDeps(fetchFn, calls), DAHI);
  assertEquals(out.finding?.readings.length, 1);
  const search = out.steps.find((s) => s.tool === "exa_search")!.result as { options_rejected?: string };
  assert(search.options_rejected?.includes("userLocation"), JSON.stringify(search));
  // A normal search carries no such note.
  const ok = await runExaLookup(lookupDeps(fakeNet({ searches: [{ results: [RIGHT] }] }, newCalls()), newCalls()), DAHI);
  assert(!("options_rejected" in (ok.steps[0].result as object)));
});

// ── The client ──────────────────────────────────────────────────────────────

Deno.test("a rejected option is retried once as a bare search", async () => {
  const bodies: any[] = [];
  const fetchFn = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return bodies.length === 1 ? Response.json({ tag: "INVALID_REQUEST_BODY" }, { status: 400 }) : Response.json({ results: [RIGHT] });
  }) as typeof fetch;
  const r = await exaSearch("q", { country: "IN", objective: "why", decisions: matchDecisions(DAHI, 2) }, { apiKey: "k", timeoutMs: 1000, fetchFn });
  assertEquals(r.ok && r.results.length, 1);
  assertEquals([bodies[0].objective, "decisions" in bodies[0], bodies[0].userLocation], ["why", true, "IN"]);
  assertEquals([bodies.length, "decisions" in bodies[1], "userLocation" in bodies[1], "objective" in bodies[1]], [2, false, false, false]);
});

Deno.test("a burst over the rate limit waits once and answers; a second refusal is an outage", async () => {
  const run = async (statuses: number[]) => {
    let n = 0;
    const fetchFn = (async () => {
      const status = statuses[n++];
      return status === 200 ? Response.json({ results: [RIGHT] }) : new Response("slow down", { status });
    }) as typeof fetch;
    const r = await exaSearch("q", {}, { apiKey: "k", timeoutMs: 3000, fetchFn });
    return [r.ok ? "ok" : r.failure, n];
  };
  assertEquals(await run([429, 200]), ["ok", 2]);
  assertEquals(await run([429, 429]), ["rate_limited", 2]);
  // Not worth a second try: it will say the same.
  assertEquals(await run([402, 200]), ["out_of_credits", 1]);
});

Deno.test("no key: no request is sent", async () => {
  let n = 0;
  const r = await exaSearch("q", {}, { apiKey: "", timeoutMs: 1000, fetchFn: (async () => { n++; return new Response(); }) as typeof fetch });
  assertEquals([r.ok ? "ok" : r.failure, n], ["no_key", 0]);
});

Deno.test("the questions stay inside Exa's limits for the longest food", () => {
  const long = "very ".repeat(200);
  const d = matchDecisions({ name: long, brand: long, eaten: long }, 8);
  assert(d.decisionPrompt.length <= 5000, String(d.decisionPrompt.length));
  const sizes = Object.entries(d.questions).map(([k, q]) => k.length + JSON.stringify(q).length);
  assert(sizes.every((n) => n <= 5000) && sizes.reduce((a, b) => a + b, 0) <= 15000, sizes.join());
});

// ── Wired into Precise (superLookupOne) ─────────────────────────────────────

function preciseDeps(fetchFn: typeof fetch, provider: "anthropic" | "exa"): ParseMealDeps {
  return {
    anthropicApiKey: "k", model: "m", maxTokens: 100, timeoutMs: 1000, webSearchEnabled: true,
    searchFoods: async () => [], backfillOffFood: async () => null, getFoodPer100: async () => null,
    fetchFn,
    webLookup: provider,
    exa: { apiKey: "exa-test", timeoutMs: 1000, fetchFn },
    searchCountry: "india",
  };
}

/** Routes Exa to fakeNet and Anthropic to a canned answer, counting
 *  which Anthropic tool each call carried. */
function preciseNet(exaStatus: number, anthropicTools: string[][], pageBrand: string | null = null): typeof fetch {
  const calls = newCalls();
  const web = fakeNet({ searches: [{ status: exaStatus, results: [RIGHT] }], cost: 0.007 }, calls);
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (!u.includes("anthropic")) return web(url, init);
    const body = JSON.parse(String(init?.body));
    const tools = (body.tools ?? []).map((t: { name: string }) => t.name);
    anthropicTools.push(tools);
    if (tools.includes("report_page_panels")) {
      return Response.json({
        stop_reason: "tool_use",
        usage: { input_tokens: 900, output_tokens: 80 },
        content: [{
          type: "tool_use", name: "report_page_panels",
          input: { pages: [{ page_id: "p1", same_food: true, basis: "per_100g", kcal: 72, protein_g: 3.1, carb_g: 4.6, fat_g: 4.5, brand: pageBrand }] },
        }],
      });
    }
    // The old server-tool lookup.
    return Response.json({
      stop_reason: "tool_use",
      usage: { input_tokens: 20000, output_tokens: 300, server_tool_use: { web_search_requests: 2 } },
      content: [{
        type: "tool_use", name: "report_sources",
        input: {
          results: [{
            for_item: "masti dahi", found: true,
            readings: [{ url: "https://amul.com/x", per_100: { kcal: 70, protein_g: 3, carb_g: 4.5, fat_g: 4.3 } }],
          }],
        },
      }],
    });
  }) as typeof fetch;
}

const ITEM = { name: "masti dahi", brand: "Amul", quantity: 1, unit: "cup" } as never;

Deno.test("Precise on Exa never calls the server-side web search", async () => {
  const tools: string[][] = [];
  const usage: any[] = [];
  const found = await superLookupOne(preciseDeps(preciseNet(200, tools), "exa"), ITEM, (d) => usage.push(d), () => {});
  assertEquals(found?.kcal !== undefined, true);
  assertEquals(tools, [["report_page_panels"]]);
  assertEquals(usage.some((d) => d.exa_usd === 0.007), true);
});

Deno.test("Precise on Exa falls back to the server-side search when Exa is down", async () => {
  const tools: string[][] = [];
  const steps: string[] = [];
  const found = await superLookupOne(
    preciseDeps(preciseNet(401, tools), "exa"), ITEM, () => {}, () => {}, (s) => steps.push(s.tool),
  );
  assert(found !== null);
  assertEquals(tools, [["web_search", "report_sources"]]);
  assert(steps.includes("web_fallback"));
});

Deno.test("Precise on anthropic is unchanged", async () => {
  const tools: string[][] = [];
  await superLookupOne(preciseDeps(preciseNet(200, tools), "anthropic"), ITEM, () => {}, () => {});
  assertEquals(tools, [["web_search", "report_sources"]]);
});

// ── What the reader is shown ────────────────────────────────────────────────

const FILLER = " Free delivery in 10 minutes. Add to cart. ".repeat(40);

Deno.test("the reader gets Exa's excerpts, not the similar-products box lower on the page", async () => {
  const calls = newCalls();
  const similar = "You may also like: Amul Mishti Doi. Energy 150 kcal, Protein 3 g, Carbohydrate 22 g, " +
    "Total Fat 4 g, Saturated Fat 2.5 g, Trans Fat 0 g, Energy per cup 150 kcal.";
  const r = { ...RIGHT, text: "Amul Masti Dahi 400 g." + FILLER + PANEL + FILLER + similar };
  await runExaLookup(lookupDeps(fakeNet({ searches: [{ results: [r] }] }, calls), calls), DAHI);
  assert(calls.readTexts[0][0].includes("Energy 72 kcal"));
  assert(!calls.readTexts[0][0].includes("Mishti"));
});

Deno.test("excerpts with no panel in them: the panel is cut from the page's own text", () => {
  // Seen live 2026-12-12: Open Food Facts' excerpts held the table's heading only.
  const got = textForReader({ title: "t", url: "u", excerpts: ["| Nutrition facts | As sold for 100 g |"], text: FILLER + PANEL + FILLER });
  assertEquals(got?.from, "page");
  assert(got!.text.includes("Energy 72 kcal"));
  assertEquals(textForReader({ title: "t", url: "u", excerpts: ["Fresh and thick."], text: "Fresh and thick." }), null);
  assertEquals(textForReader({ title: "t", url: "u", excerpts: [], text: null }), null);
});

Deno.test("the line above the panel that says what it is per stays with it", () => {
  const got = textForReader({
    title: "t", url: "u", text: null,
    excerpts: ["Turbo Shake. Nutritional Information per 250 ml", "Energy 141 kcal, Protein 25 g, Carbohydrate 8 g, Total Fat 1 g"],
  });
  assertEquals(got?.from, "excerpt");
  assert(got!.text.includes("per 250 ml") && got!.text.includes("Energy 141 kcal"));
});

Deno.test("a page with no panel anywhere is not sent to the reader", async () => {
  const calls = newCalls();
  const bare = page("Amul Masti Dahi", "https://shop.example.in/dahi", "Amul Masti Dahi, fresh and thick.");
  const out = await runExaLookup(lookupDeps(fakeNet({ searches: [{ results: [bare] }] }, calls), calls), DAHI);
  assertEquals(calls.read, 0);
  assertEquals(out.finding, null);
});

Deno.test("Precise searches in the user's own country, and no country for an unknown zone", async () => {
  const run = async (resolve: () => Promise<string | null>) => {
    const calls = newCalls();
    const net = fakeNet({ searches: [{ results: [RIGHT] }] }, calls);
    const anthropic = (async (url: string | URL | Request, init?: RequestInit) => {
      if (!String(url).includes("anthropic")) return net(url, init);
      return Response.json({
        stop_reason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 },
        content: [{ type: "tool_use", name: "report_page_panels", input: { pages: [] } }],
      });
    }) as typeof fetch;
    const deps = { ...preciseDeps(anthropic, "exa"), searchCountry: "india", resolveSearchCountry: resolve };
    await superLookupOne(deps, ITEM, () => {}, () => {});
    return calls.countries[0];
  };
  assertEquals(await run(async () => "united states"), "US");
  assertEquals(await run(async () => null), null);
});

// ── Brand from the pages ────────────────────────────────────────────────────

Deno.test("the failure this prevents: a brand left inside the name is stored as no brand", () => {
  assertEquals(brandFromPages({ name: "Pintola rice cake", brand: null }, ["Pintola", "Pintola"]), "Pintola");
});

Deno.test("a page brand the user never typed is not stored", () => {
  // "rice cake" asked for no brand; a Pintola page answering it must not brand the row.
  assertEquals(brandFromPages({ name: "rice cake", brand: null }, ["Pintola"]), null);
});

Deno.test("a brand of several words is matched whole, in the page's spelling", () => {
  assertEquals(brandFromPages({ name: "country delight low fat milk", brand: null }, ["Country Delight"]), "Country Delight");
});

Deno.test("the line's own brand is kept over the pages'", () => {
  assertEquals(brandFromPages({ name: "masti dahi", brand: "Amul" }, ["Amul Dairy"]), "Amul");
});

Deno.test("the most common page brand wins", () => {
  assertEquals(brandFromPages({ name: "sunfeast dark fantasy", brand: null }, ["Dark Fantasy", "Sunfeast", "Sunfeast"]), "Sunfeast");
});

Deno.test("Precise writes the pages' brand to the cache when extract left it in the name", async () => {
  const tools: string[][] = [];
  const rows: Array<{ brand: string | null; cache_key: string }> = [];
  const deps = {
    ...preciseDeps(preciseNet(200, tools, "Amul"), "exa"),
    preciseCachePut: async (row: { brand: string | null; cache_key: string }) => { rows.push(row); },
  } as ParseMealDeps;
  const item = { name: "amul masti dahi", brand: null, quantity: 1, unit: "cup" } as never;
  const found = await superLookupOne(deps, item, () => {}, () => {});
  assertEquals(rows.length, 1);
  assertEquals(rows[0].brand, "Amul");
  // And the same brand on this turn's candidate, not only on the cache row.
  assertEquals(found?.brand, "Amul");
  // The key stays on the words as extracted, so the same line still hits.
  assertEquals(rows[0].cache_key, "amul masti dahi");
});

// ── A label found but not readable (live 2026-10-23, Epigamia shake) ─────────
//
// Instamart prints "Nutritional Information per 250 ml" above the panel. The
// search we used then held only a snippet that cut the basis off. The reader
// agreed it was the shake, said it could not tell what the numbers were per,
// and the line was guessed at 150 kcal. The user's "check online" ran the
// Anthropic lookup and got 135.

const SHAKE_SNIPPET = page(
  "Epigamia Cookies & Cream Turbo Protein Milkshake - Instamart",
  "https://www.swiggy.com/instamart/item/epigamia-turbo",
  "Energy: 141 kcal · Protein: 25 g · Carbohydrate: 8 g · Total Sugars: 7 g · Added Sugars: 0 g · " +
    "Total Fat: 1 g · Saturated Fat: 0 g · Trans Fat: 0 g",
  null,
);
const SHAKE = { name: "Epigamia cookies and cream protein milkshake", brand: "Epigamia" };

/** A reader that answers every page the same way, recording what it was given. */
function cannedReader(answer: Partial<PageReport>, seen: Array<Record<string, unknown>> = []) {
  return async (payload: Record<string, unknown>) => {
    const msg = JSON.parse((payload.messages as Array<{ content: string }>)[0].content);
    seen.push(...msg.pages);
    return {
      content: [{
        type: "tool_use",
        name: "report_page_panels",
        input: { pages: msg.pages.map((p: { page_id: string }) => ({ ...report(answer), page_id: p.page_id })) },
      }],
    };
  };
}

Deno.test("each way a report can fail has its own reason", () => {
  const u = "https://e.com";
  assertEquals(readReport(report({ same_food: false }), u), { dropped: "not_same_food" });
  assertEquals(readReport(report({ basis: "none" }), u), { dropped: "no_basis" });
  assertEquals(readReport(report({ kcal: null }), u), { dropped: "no_kcal" });
  assertEquals(readReport(report({ basis: "per_serving", serving_grams: null }), u), { dropped: "serving_no_grams" });
  assertEquals(readReport(report({ kcal: 2400 }), u), { dropped: "kcal_too_high" });
  assertEquals(readReport(report({ protein_g: 60, carb_g: 40, fat_g: 20 }), u), { dropped: "macros_over_100" });
  assert("reading" in readReport(report({}), u));
});

Deno.test("the failure this prevents: a snippet cut above its panel is traced, and marked as an unread label", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [SHAKE_SNIPPET] }] }, calls);
  const out = await runExaLookup(
    { ...lookupDeps(net, calls), callModel: cannedReader({ basis: "none", kcal: null, protein_g: null, carb_g: null, fat_g: null }) },
    SHAKE,
  );
  assertEquals(out.finding, null);
  assertEquals(out.unavailable, false);
  assertEquals(out.labelUnread, ["swiggy.com"]);
  const read = out.steps.find((s) => s.tool === "web_read");
  assertEquals((read?.result as { dropped: unknown }).dropped, [{ site: "swiggy.com", why: "no_basis", from: "excerpt" }]);
});

Deno.test("per serving with no grams is an unread label too", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [SHAKE_SNIPPET] }] }, calls);
  const out = await runExaLookup(
    { ...lookupDeps(net, calls), callModel: cannedReader({ basis: "per_serving", serving_grams: null, kcal: 141 }) },
    SHAKE,
  );
  assertEquals(out.labelUnread, ["swiggy.com"]);
});

Deno.test("a page the reader calls another product is not an unread label", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [SHAKE_SNIPPET] }] }, calls);
  const out = await runExaLookup({ ...lookupDeps(net, calls), callModel: cannedReader({ same_food: false }) }, SHAKE);
  assertEquals(out.finding, null);
  assertEquals(out.labelUnread, undefined);
});

Deno.test("the reader sees the page's opening words, so a pack size printed there can fill a serving", async () => {
  const calls = newCalls();
  const shop = {
    ...SHAKE_SNIPPET,
    url: "https://instamart.in/p/epigamia-turbo",
    text: "Epigamia Cookies & Cream Turbo Protein Milkshake 250 ml Rs 99. " + "Explore more. ".repeat(80) +
      "Energy: 141 kcal Protein: 25 g Carbohydrate: 8 g Total Fat: 1 g",
  };
  const seen: Array<Record<string, unknown>> = [];
  const net = fakeNet({ searches: [{ results: [shop] }] }, calls);
  await runExaLookup({ ...lookupDeps(net, calls), callModel: cannedReader({}, seen) }, SHAKE);
  assertEquals(seen.length, 1);
  assert(String(seen[0].top).startsWith("Epigamia Cookies & Cream Turbo Protein Milkshake 250 ml"), String(seen[0].top));
  // A page whose panel already holds its opening words does not send them twice.
  const calls2 = newCalls();
  const seen2: Array<Record<string, unknown>> = [];
  const net2 = fakeNet({ searches: [{ results: [{ ...RIGHT, text: RIGHT.highlights![0] }] }] }, calls2);
  await runExaLookup({ ...lookupDeps(net2, calls2), callModel: cannedReader({}, seen2) }, DAHI);
  assertEquals(seen2[0].top, undefined);
});

/** Exa serves the shake's cut excerpt; the reader cannot read it; the
 *  Anthropic lookup answers with the bottle's label. */
function shakeNet(anthropicTools: string[][], readerSays: Partial<PageReport>): typeof fetch {
  const calls = newCalls();
  const web = fakeNet({ searches: [{ results: [SHAKE_SNIPPET] }] }, calls);
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (!u.includes("anthropic")) return web(url, init);
    const body = JSON.parse(String(init?.body));
    const tools = (body.tools ?? []).map((t: { name: string }) => t.name);
    anthropicTools.push(tools);
    if (tools.includes("report_page_panels")) {
      return Response.json({
        stop_reason: "tool_use",
        usage: { input_tokens: 900, output_tokens: 80 },
        content: [{ type: "tool_use", name: "report_page_panels", input: { pages: [{ ...report(readerSays), page_id: "p1" }] } }],
      });
    }
    return Response.json({
      stop_reason: "tool_use",
      usage: { input_tokens: 20000, output_tokens: 300, server_tool_use: { web_search_requests: 2 } },
      content: [{
        type: "tool_use", name: "report_sources",
        input: {
          results: [{
            for_item: SHAKE.name, found: true,
            readings: [{ url: "https://world.openfoodfacts.org/p/epigamia-turbo", per_100: { kcal: 54, protein_g: 10, carb_g: 3.6, fat_g: 0.1 } }],
          }],
        },
      }],
    });
  }) as typeof fetch;
}

const SHAKE_ITEM = { name: SHAKE.name, brand: "Epigamia", quantity: 1, unit: "bottle" } as never;

Deno.test("a label Exa found but the reader could not read is looked up again on the Anthropic search", async () => {
  const tools: string[][] = [];
  const steps: Array<{ tool: string; input: unknown }> = [];
  const found = await superLookupOne(
    preciseDeps(shakeNet(tools, { basis: "none", kcal: null }), "exa"), SHAKE_ITEM, () => {}, () => {},
    (s) => steps.push({ tool: s.tool, input: s.input }),
  );
  assert(found !== null, "the bottle's label must be found, not guessed");
  assertEquals(tools.at(-1), ["web_search", "report_sources"]);
  const fb = steps.find((s) => s.tool === "web_fallback");
  assertEquals((fb?.input as { from: string; sites: string[] }).from, "exa_unread");
  assertEquals((fb?.input as { sites: string[] }).sites, ["swiggy.com"]);
});

Deno.test("a miss on another product is still an answer: no second provider is paid", async () => {
  const tools: string[][] = [];
  const steps: string[] = [];
  await superLookupOne(
    preciseDeps(shakeNet(tools, { same_food: false }), "exa"), SHAKE_ITEM, () => {}, () => {}, (s) => steps.push(s.tool),
  );
  assert(!tools.some((t) => t.includes("web_search")), JSON.stringify(tools));
  assert(!steps.includes("web_fallback"));
});

// ── The brand's own site (2026-11-07) ───────────────────────────────────────
// A protein bread: the search returned the maker's own pages, Jev scored them 0.08
// to 0.52 and they were dropped, and only a database page was read (15.2 g
// protein per 100 g, the label about 22 g). The brand's site must never rank
// below a third-party site for that brand's product.

Deno.test("isBrandSite: the brand's words run together are the host's name", () => {
  assertEquals(isBrandSite("https://www.thehealthfactory.in/products/protein-bread", "Health Factory"), true);
  assertEquals(isBrandSite("https://milkymist.com/yogurt", "Milky Mist"), true);
  assertEquals(isBrandSite("https://shop.amul.com/products/x", "Amul"), true);
  assertEquals(isBrandSite("https://www.myprotein.co.in/p/1", "MyProtein"), true);
  // Shops and databases are never a brand's site, whatever they list.
  assertEquals(isBrandSite("https://www.fatsecret.co.in/calories-nutrition/the-health-factory/protein-bread", "Health Factory"), false);
  assertEquals(isBrandSite("https://www.bigbasket.com/pd/1/the-health-factory-protein-bread", "Health Factory"), false);
  // No brand, a short brand, another brand.
  assertEquals(isBrandSite("https://www.thehealthfactory.in/x", null), false);
  assertEquals(isBrandSite("https://www.abc.in/x", "ABC"), false);
  assertEquals(isBrandSite("https://www.milkymist.com/x", "Health Factory"), false);
});

Deno.test("preferBrandSite: the brand's own reading wins when there is one", () => {
  const db = { brandSite: false, kcal: 242 };
  const own = { brandSite: true, kcal: 242 };
  assertEquals(preferBrandSite([db, own]), [own]);
  assertEquals(preferBrandSite([db]), [db]);
});

Deno.test("namesProduct: a brand's page counts only when it names this product", () => {
  assertEquals(namesProduct(MAKER, BREAD), true);
  assertEquals(namesProduct({ title: "Zero Maida Bread Whole Wheat 350g", url: "https://www.thehealthfactory.in/products/zero-maida-bread" }, BREAD), false);
  // The link can name it when the title does not.
  assertEquals(namesProduct({ title: "Shop", url: "https://www.thehealthfactory.in/products/protein-breads" }, BREAD), true);
});

Deno.test("the brand's page Exa is sure is another product is not read", async () => {
  const calls = newCalls();
  const net = fakeNet({
    searches: [{ results: [DATABASE, MAKER] }],
    yes: (r) => (r.title.startsWith("Calories") ? 0.87 : 0.05),
  }, calls);
  await runExaLookup(lookupDeps(net, calls), BREAD);
  assertEquals(calls.readPages, [["fatsecret.co.in"]]);
});

const BREAD = { name: "protein bread", brand: "Health Factory" };
const BREAD_PANEL = "Nutrition information per 100 g: Energy 242 kcal, Protein 22 g, Carbohydrate 30 g, Fat 3.4 g.";
const MAKER = page(
  "Protein Bread - (Multi Protein)",
  "https://www.thehealthfactory.in/products/protein-bread-multi-protein",
  "Protein Bread - (Multi Protein). " + BREAD_PANEL,
);
const DATABASE = page(
  "Calories in The Health Factory Protein Bread",
  "https://www.fatsecret.co.in/calories-nutrition/the-health-factory/protein-bread/1-serving",
  "The Health Factory Protein Bread. Energy 242 kcal, Protein 15.2 g, Carbohydrate 41.5 g, Fat 1.7 g per 100 g",
);

Deno.test("the maker's page scored low is read, and its label is the answer", async () => {
  const calls = newCalls();
  const net = fakeNet({
    searches: [{ results: [DATABASE, MAKER] }],
    // Scores as seen live: the database page high, the maker's 0.4.
    yes: (r) => (r.title.startsWith("Calories") ? 0.87 : 0.4),
  }, calls);
  const out = await runExaLookup(lookupDeps(net, calls), BREAD);
  // Read, and first: never below the third-party page.
  assertEquals(calls.readPages[0][0], "thehealthfactory.in");
  assertEquals(out.finding?.readings.map((r) => !!r.ref?.includes("thehealthfactory.in")), [true]);
});

Deno.test("no brand on the food: no site is lifted", async () => {
  const calls = newCalls();
  const net = fakeNet({
    searches: [{ results: [DATABASE, MAKER] }],
    yes: (r) => (r.title.startsWith("Calories") ? 0.87 : 0.4),
  }, calls);
  await runExaLookup(lookupDeps(net, calls), { name: "protein bread", brand: null });
  assertEquals(calls.readPages, [["fatsecret.co.in"]]);
});

Deno.test("onBrandSite: with no brand, the name's first words can be the brand (find_label's card name)", () => {
  assertEquals(onBrandSite(MAKER, { name: "Health Factory protein bread", brand: null }), true);
  // A plain food: no first words are a host, nothing is lifted.
  assertEquals(onBrandSite(MAKER, { name: "protein bread", brand: null }), false);
  // The rest of the name must still be named by the page.
  assertEquals(onBrandSite(MAKER, { name: "Health Factory multigrain bun", brand: null }), false);
});

Deno.test("the reader's serving count and piece word reach the finding", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [RIGHT] }] }, calls);
  const deps = lookupDeps(net, calls);
  deps.callModel = async (payload) => {
    const msg = JSON.parse((payload.messages as Array<{ content: string }>)[0].content);
    return {
      content: [{
        type: "tool_use", name: "report_page_panels",
        input: {
          pages: msg.pages.map((p: { page_id: string }) => ({
            page_id: p.page_id, same_food: true, basis: "per_100g", serving_label: "1 serving (50 g)", serving_grams: 50,
            serving_count: 2, serving_unit: "Slices", kcal: 72, protein_g: 3, carb_g: 5, fat_g: 4,
          })),
        },
      }],
    };
  };
  const out = await runExaLookup(deps, DAHI);
  assertEquals([out.finding?.serving_count, out.finding?.serving_unit], [2, "slices"]);
});

// ── The second look for a photo's branded food (webSecondLook) ──────────────

/** Exa finds no page; the server-side search answers with `sources`. */
function emptyExaNet(systems: string[], sources: unknown[] | null): typeof fetch {
  const web = fakeNet({ searches: [{ results: [] }], cost: 0.007 }, newCalls());
  return (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).includes("anthropic")) return web(url, init);
    const body = JSON.parse(String(init?.body));
    const isSources = (body.tools ?? []).some((t: { name: string }) => t.name === "report_sources");
    if (!isSources) return Response.json({ stop_reason: "end_turn", usage: {}, content: [] });
    systems.push(body.system);
    return Response.json({
      stop_reason: "tool_use",
      usage: { input_tokens: 1, output_tokens: 1, server_tool_use: { web_search_requests: 1 } },
      content: [{
        type: "tool_use", name: "report_sources",
        input: { results: [{ for_item: "masti dahi", found: !!sources, readings: sources ?? [] }] },
      }],
    });
  }) as typeof fetch;
}
const SOURCE = { url: "https://amul.com/x", per_100: { kcal: 70, protein_g: 3, carb_g: 4.5, fat_g: 4.3 } };

Deno.test("second look: a photo's branded food Exa has no label for goes to the server-side search", async () => {
  const systems: string[] = [];
  const steps: string[] = [];
  const usage: any[] = [];
  const deps = { ...preciseDeps(emptyExaNet(systems, [SOURCE]), "exa"), webSecondLook: { left: 3 } };
  const found = await superLookupOne(deps, ITEM, (d) => usage.push(d), () => {}, (s) => steps.push(s.tool));
  assertEquals(found?.kcal, 70);
  assertEquals(systems.length, 1);
  // The same product only: a similar one must not be saved under this brand.
  assert(systems[0].includes("same product of that same brand"));
  assert(steps.includes("web_second_look"));
  assert(usage.some((d) => d.usage?.server_tool_use?.web_search_requests === 1));
});

Deno.test("second look: not for a typed meal, and not for a food with no brand", async () => {
  const systems: string[] = [];
  const base = preciseDeps(emptyExaNet(systems, [SOURCE]), "exa");
  assertEquals(await superLookupOne(base, ITEM, () => {}, () => {}), null);
  const plain = { name: "masti dahi", brand: null, quantity: 1, unit: "cup" } as never;
  assertEquals(await superLookupOne({ ...base, webSecondLook: { left: 3 } }, plain, () => {}, () => {}), null);
  assertEquals(systems.length, 0);
});

Deno.test("second look: nothing found there either is still no label", async () => {
  const systems: string[] = [];
  const deps = { ...preciseDeps(emptyExaNet(systems, null), "exa"), webSecondLook: { left: 3 } };
  assertEquals(await superLookupOne(deps, ITEM, () => {}, () => {}), null);
  assertEquals(systems.length, 1);
});

Deno.test("second look: a failed or aborted search is no label, never an error", async () => {
  const ok = emptyExaNet([], null);
  const failing = (fail: () => Response) => (async (url: string | URL | Request, init?: RequestInit) => {
    const sources = String(url).includes("anthropic") && String(init?.body).includes("report_sources");
    return sources ? fail() : ok(url, init);
  }) as typeof fetch;
  for (const fail of [
    () => new Response("no credit", { status: 400 }),
    () => { throw new DOMException("aborted", "AbortError"); },
  ]) {
    const deps = { ...preciseDeps(failing(fail), "exa"), webSecondLook: { left: 3 } };
    assertEquals(await superLookupOne(deps, ITEM, () => {}, () => {}), null);
  }
});

Deno.test("second look: one meal gets only so many", async () => {
  const systems: string[] = [];
  const deps = { ...preciseDeps(emptyExaNet(systems, null), "exa"), webSecondLook: { left: 2 } };
  await Promise.all([1, 2, 3, 4].map(() => superLookupOne(deps, ITEM, () => {}, () => {})));
  assertEquals(systems.length, 2);
});

Deno.test("a cup size is a serving weight: Tall (12 fl oz), 240 kcal is read, not thrown away (live 2026-12-23)", async () => {
  const calls = newCalls();
  const net = fakeNet({ searches: [{ results: [SHAKE_SNIPPET] }] }, calls);
  const out = await runExaLookup(
    { ...lookupDeps(net, calls), callModel: cannedReader({ basis: "per_serving", serving_grams: null, serving_label: "Tall (12 fl oz)", kcal: 240, protein_g: 23, carb_g: 26, fat_g: 4.5 }) },
    SHAKE,
  );
  const r = out.finding?.readings[0].per_100;
  assertEquals([r?.kcal, r?.protein_g], [67.6, 6.5]);
  assertEquals(out.finding?.serving_grams, 354.9);
});

Deno.test("servingSize: a size printed in the serving's words, in g or ml", () => {
  assertEquals(servingSize("1 bottle (250 ml)", "Orange juice"), 250);
  assertEquals(servingSize("Grande, 16 fl. oz.", "Costa latte"), 473.2);
  assertEquals(servingSize("1 bar (1.76 oz)"), 49.9);
  assertEquals(servingSize("0.5 l", "Cola"), 500);
  assertEquals(servingSize("1 cup"), null);
  assertEquals(servingSize("2 slices"), null);
  assertEquals(servingSize(null), null);
});

Deno.test("Starbucks sells its cups by name: Tall and Grande have one size, another shop's do not", () => {
  assertEquals(servingSize("Tall", "Starbucks vanilla latte"), 354.9);
  assertEquals(servingSize("Grande hot", "starbucks latte"), 473.2);
  assertEquals(servingSize("Tall", "Costa latte"), null);
  // A cup's size is a drink's: ice cream in it weighs half.
  assertEquals(servingSize("Tall", "Starbucks coffee ice cream"), null);
  assertEquals(servingSize("Tall, 1 tbsp", "Starbucks latte"), null);
  // Venti is 20 fl oz hot and 24 cold: not one size, so not guessed.
  assertEquals(servingSize("Venti", "Starbucks latte"), null);
});

Deno.test("badLabel: the live wrong rows are refused, and labels that are right are kept", () => {
  const p = (kcal: number, protein_g: number, carb_g: number, fat_g: number, fiber_g: number | null = null) => ({ kcal, protein_g, carb_g, fat_g, fiber_g });
  // Two blogs 165 and 390: the middle was saved for everybody (2026-12-23).
  assert(badLabel("Starbucks vanilla protein latte", p(277.5, 19.8, 13.3, 6.5), [165, 390])?.includes("disagree"));
  assert(badLabel("Burger King peri peri fries", p(83.9, 6, 50.7, 13.9), [83.9])?.includes("macros"));
  // Fibre is most of the husk; beer's calories are alcohol; a sugar-free sweet's carbs are polyols.
  assertEquals(badLabel("Psyllium husk", p(206, 2, 9, 0.5, 78), [206]), null);
  assertEquals(badLabel("Kingfisher beer", p(43, 0.5, 3.6, 0), [43]), null);
  assertEquals(badLabel("Sugar free gummies", p(180, 0, 80, 0), [180]), null);
  // Few calories stated, and macros that give many: no more right than the rest.
  assert(badLabel("Whey isolate", p(20, 30, 0, 0), [20])?.includes("macros"));
  assertEquals(badLabel("Cucumber", p(15, 0.7, 3.6, 0.1), [15]), null);
  assertEquals(badLabel("Shirataki noodles", p(9, 0, 3, 0, 3), [9]), null);
  // Two sites a little apart, as real labels are.
  assertEquals(badLabel("Dairy Milk Silk", p(448, 7, 56, 22.5), [353.3, 543]), null);
});

Deno.test("a refused label is not served and not saved for everybody, and the trace says why", async () => {
  const run = async (panel: Record<string, unknown>) => {
    const saved: unknown[] = [];
    const steps: string[] = [];
    const deps = preciseDeps(shakeNet([], { basis: "per_100g", ...panel }), "exa");
    deps.preciseCachePut = (async (row: unknown) => { saved.push(row); return null; }) as unknown as ParseMealDeps["preciseCachePut"];
    const found = await superLookupOne(deps, SHAKE_ITEM, () => {}, () => {}, (s) => steps.push(s.tool));
    return [found !== null, saved.length, steps.includes("label_rejected")];
  };
  assertEquals(await run({ kcal: 83.9, protein_g: 6, carb_g: 50.7, fat_g: 13.9 }), [false, 0, true]);
  assertEquals(await run({ kcal: 56, protein_g: 10, carb_g: 3.2, fat_g: 0.4 }), [true, 1, false]);
});

Deno.test("a page with half a label: not a label, but what it said and which pages came back are handed on", async () => {
  const look = (panel: Record<string, unknown>) =>
    findLabel(preciseDeps(shakeNet([], { basis: "per_100g", ...panel }), "exa"), SHAKE_ITEM as { name: string; brand: string | null });
  const half = await look({ kcal: 56, protein_g: 10, carb_g: null, fat_g: null });
  assertEquals(half.label, null);
  assertEquals(half.partial?.no_label, "no source stated carbohydrate");
  assertEquals(half.partial?.readings.map((r) => [r.kcal, r.protein_g, r.carb_g, r.fat_g]), [[56, 10, null, null]]);
  assert((half.partial?.pages.length ?? 0) > 0);
  // A refused label is handed on the same way, with the reason.
  const bad = await look({ kcal: 83.9, protein_g: 6, carb_g: 50.7, fat_g: 13.9 });
  assertEquals(bad.label, null);
  assert(bad.partial?.no_label.includes("macros"));
  // A full label needs nothing beside it.
  const full = await look({ kcal: 56, protein_g: 10, carb_g: 3.2, fat_g: 0.4 });
  assertEquals([full.label !== null, full.partial], [true, undefined]);
});

Deno.test("a right label with much fibre is not refused: fibre inside the carbs at 2 kcal per g", () => {
  const psyllium = { kcal: 190, protein_g: 2, carb_g: 88, fat_g: 0.5, fiber_g: 80 };
  assertEquals(badLabel("Psyllium husk", psyllium, [190]), null);
  // The same numbers with no fibre to explain them are still refused.
  assertEquals(badLabel("Biscuit", { ...psyllium, fiber_g: 2 }, [190]) !== null, true);
});

Deno.test("a spoon's volume is not its weight: 15 ml of honey is 21 g, of oil 14 g", () => {
  for (const l of ["1 tbsp (15 ml)", "1 tablespoon (0.5 fl oz)", "2 tsp (10 ml)", "1 teaspoon 5ml"]) assertEquals(servingSize(l, "Honey"), null, l);
  // Printed grams are a weight, and a cup of a drink is still read.
  assertEquals(servingSize("1 tbsp (21 g)", "Honey"), 21);
  assertEquals(servingSize("1 cup (240 ml)", "Orange juice"), 240);
});

Deno.test("a volume is a weight only for a drink: 100 ml of ice cream is about 55 g", () => {
  for (const food of ["Vanilla ice cream", "Coffee ice cream", "Olive oil", "Honey", "Condensed milk", "Coffee syrup", "Popcorn"]) assertEquals(servingSize("1 cup (240 ml)", food), null, food);
  for (const food of ["Starbucks vanilla sweet cream cold brew", "Iced coffee", "Mango lassi", "Cookies and cream protein milkshake", "Coke"]) assertEquals(servingSize("1 cup (240 ml)", food), 240, food);
  assertEquals(servingSize("1 scoop (100 ml, 55 g)", "Vanilla ice cream"), 55);
});

Deno.test("what a drink is made from is not a drink: a cup of tea is 240 g, its leaves are not", () => {
  for (const food of ["Chai masala", "Everest tea masala", "Tea bags", "Green tea leaves", "Coffee beans", "Lemonade mix", "Instant coffee", "Nescafe instant coffee granules", "Cold coffee premix", "Oat milk powder"]) assertEquals(servingSize("1 cup (240 ml)", food), null, food);
  for (const food of ["Masala chai", "Masala tea", "Mixed fruit juice", "Oat milk", "Green tea", "Instant coffee latte"]) assertEquals(servingSize("1 cup (240 ml)", food), 240, food);
});

Deno.test("a fraction is read whole, never by its bottom number", () => {
  assertEquals(servingSize("1 cookie (1/2 oz)"), 14.2);
  assertEquals(servingSize("1 bar (1 1/2 oz)"), 42.5);
  assertEquals(servingSize("1 bar (1½ oz)"), 42.5);
  assertEquals(servingSize("1 piece (¾ oz)"), 21.3);
  assertEquals(servingSize("1 bar (1.76 oz)"), 49.9);
  // Not a fraction anybody prints: not guessed.
  assertEquals(servingSize("12/355 ml", "Cola"), null);
  assertEquals(servingSize("1/12 cake (55 g)"), 55);
  assertEquals(servingSize("3/5 oz"), null);
  assertEquals(servingSize("1/2 cup (120 ml)", "Orange juice"), 120);
  // A decimal is read whole too, or not at all.
  assertEquals(servingSize("1 piece (.5 oz)"), 14.2);
  assertEquals(servingSize("1 piece (0.5 oz)"), 14.2);
  assertEquals(servingSize("1 bar (1,76 oz)"), null);
});

Deno.test("what is added to a drink does not change what it is, and a shop's name does not make a muffin a drink", () => {
  for (const food of ["Costa latte with vanilla syrup", "Iced coffee with ice cream", "Starbucks strawberry refresher", "Hot chocolate", "Chocolate milk", "Coconut water"]) assertEquals(servingSize("Medium (16 fl oz)", food), 473.2, food);
  for (const food of ["Starbucks blueberry muffin", "Coffee syrup", "Coffee ice cream", "Porridge with milk", "Cookies with milk", "Milk, condensed", "Shake Shack burger", "Water chestnuts", "Beer-battered fish", "Milk bread", "Milk powder", "Milk chocolate"]) assertEquals(servingSize("1 (12 fl oz)", food), null, food);
});
