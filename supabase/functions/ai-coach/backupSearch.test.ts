// Run with: deno test --allow-all supabase/functions/ai-coach/backupSearch.test.ts
// The web search Gemini uses in Claude's place, with a fake Exa. Both of the
// food box's own web lookups run through it here, end to end.
// deno-lint-ignore-file no-explicit-any
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { withClaudeBackup } from "../_shared/claudeBackup.ts";
import { backupSearch } from "./backupSearch.ts";
import { type ParseMealDeps, runSuperLookup } from "./parseMeal.ts";

const page = { title: "Epigamia Greek Yogurt", url: "https://epigamia.com/greek", highlights: ["Nutrition per 100 g: Energy 75 kcal, Protein 9 g, Carbohydrate 5 g, Fat 2 g"], text: "" };
const exa = (body: unknown, status = 200) => ((() => Promise.resolve(Response.json(body, { status }))) as any);

Deno.test("the pages go to the model with their url and their label", async () => {
  const s = await backupSearch("epigamia", { apiKey: "k", timeoutMs: 1000, fetchFn: exa({ results: [page], costDollars: { total: 0.007 } }) });
  assertStringIncludes(s!.text, "https://epigamia.com/greek");
  assertStringIncludes(s!.text, "75 kcal");
  assertEquals(s!.usd, 0.007);
});

Deno.test("Exa down is null; no pages says so", async () => {
  assertEquals(await backupSearch("x", { apiKey: "k", timeoutMs: 1000, fetchFn: exa({}, 402) }), null);
  assertEquals((await backupSearch("x", { apiKey: "k", timeoutMs: 1000, fetchFn: exa({ results: [] }) }))!.text, "No pages found.");
});

Deno.test("Claude down: the food box's web lookup still finds the label", async () => {
  let turn = 0;
  const real = ((url: string) => {
    if (url.includes("anthropic")) return Promise.resolve(new Response("overloaded", { status: 529 }));
    const part = turn++ === 0
      ? { functionCall: { name: "web_search", args: { query: "epigamia greek yogurt nutrition per 100g" } } }
      : { functionCall: { name: "report_sources", args: { results: [{ for_item: "Greek yogurt", found: true, readings: [{ url: page.url, per_100: { kcal: 75, protein_g: 9, carb_g: 5, fat_g: 2 } }] }] } } };
    return Promise.resolve(Response.json({ candidates: [{ content: { parts: [part] }, finishReason: "STOP" }] }));
  }) as any;
  const fetchFn = withClaudeBackup(real, { geminiKey: "k", search: (q) => backupSearch(q, { apiKey: "k", timeoutMs: 1000, fetchFn: exa({ results: [page] }) }) });
  const deps = { anthropicApiKey: "a", model: "claude-haiku-5-5", timeoutMs: 5000, fetchFn } as unknown as ParseMealDeps;
  const found = await runSuperLookup(deps, [{ name: "Greek yogurt", brand: "Epigamia", quantity: 1, unit: "cup", prep: null }], () => {}, () => {});
  const r = found!.get("Greek yogurt")!.readings[0] as any;
  assertEquals([r.per100?.kcal ?? r.per_100?.kcal ?? r.kcal, r.ref ?? r.url], [75, page.url]);
});
