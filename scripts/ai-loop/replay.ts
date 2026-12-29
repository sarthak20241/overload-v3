// Runs today's food agent (foodOne.ts) on the loop's own cases. No API credit:
// the model is the Claude CLI, on the owner's plan, so it needs LOOP_SPEND=plan.
import { dayIn, gradeCase, labelFor, type ReplayCase, type ReplayRun, type ToRead } from "./core.ts";
import { REPO, rpc } from "./store.ts";
import { type FoodOneDeps, ownFoodsFrom, runFoodOne } from "../../supabase/functions/ai-coach/foodOne.ts";
import { todayLabel } from "../../supabase/functions/ai-coach/foodBar.ts";
import { cacheRowToCandidate, isBasisServing, namesAPiece, perOneServing, previousAsParsedItem, servingCount } from "../../supabase/functions/ai-coach/parseMeal.ts";
import { APP_TOPICS } from "../../supabase/functions/ai-coach/foodOneApp.ts";

type Row = Record<string, unknown>;
export const MODEL = "claude-haiku-5-5"; // PARSE_MEAL_MODEL in index.ts

const candidate = (r: Row) => ({
  food_id: String(r.id), name: String(r.name), brand: r.brand ? String(r.brand) : null, base_unit: r.base_unit === "ml" ? "ml" as const : "g" as const,
  kcal: Number(r.kcal ?? 0), protein_g: Number(r.protein_g ?? 0), carb_g: Number(r.carb_g ?? 0), fat_g: Number(r.fat_g ?? 0), fiber_g: r.fiber_g == null ? null : Number(r.fiber_g),
  servings: (Array.isArray(r.servings) ? r.servings as Row[] : []).filter((s) => typeof s?.label === "string" && Number(s.grams) > 0).map((s) => ({ label: String(s.label), grams: Number(s.grams), is_default: !!s.is_default })),
  source: "catalog" as const,
});
// deno-lint-ignore no-explicit-any
const search = async (q: string): Promise<any[]> => (await rpc("search_foods_ranked_with_servings", { q, lim: 3 })).map(candidate);

/** The diary read, from the frozen rows, in the person's own days. */
function diary(c: ReplayCase, input: Record<string, unknown>): unknown {
  const day = (t: number) => dayIn(t, c.input.time_zone);
  const back = Number(input.days_ago ?? 0) || 0;
  const date = typeof input.date === "string" ? input.date : day(Date.parse(c.at) - back * 86_400_000);
  const mine = c.memory.filter((e) => !e.persistent && day(Date.parse(String(e.logged_at))) === date && (!input.meal_type || e.meal_type === input.meal_type));
  const meals = [...new Set(mine.map((e) => String(e.meal_type)))].map((meal_type) => ({
    meal_type, items: mine.filter((e) => e.meal_type === meal_type).map((e) => ({ name: e.food_name, quantity: e.quantity, serving_unit: e.serving_unit, grams: e.grams, kcal: e.kcal, protein_g: e.protein_g, carb_g: e.carb_g, fat_g: e.fat_g })),
  }));
  return { date, meals };
}

export function depsFor(c: ReplayCase, callModel: FoodOneDeps["callModel"]): FoodOneDeps {
  return {
    model: MODEL, callModel,
    // The app waits 400 ms beside its database; from here a search needs longer.
    hintMs: 4000,
    // The CLI is slower than the app's own call, so its time says nothing about the app.
    totalMs: 600_000,
    // deno-lint-ignore no-explicit-any
    ownFoods: () => Promise.resolve(ownFoodsFrom(c.memory as any, "fast", false, new Date(c.at))),
    searchText: search,
    searchCatalog: async (name) => [
      ...await search(name),
      // deno-lint-ignore no-explicit-any
      ...(await rpc("precise_cache_candidates", { p_query: name, p_embedding: null, lim: 2 })).map((r) => cacheRowToCandidate(r as any)),
    ],
    findLabel: (p) => {
      const r = labelFor(c.labels as { asked: string; row?: unknown }[], p.name)?.row as Row | null | undefined;
      if (!r) return Promise.resolve(null);
      // The serving and the piece, as findLabel in parseMeal.ts takes them.
      // deno-lint-ignore no-explicit-any
      const serving = cacheRowToCandidate(r as any).servings.find((x) => x.grams > 0 && !isBasisServing(x)) ?? null;
      const one = serving ? perOneServing(serving) : null;
      return Promise.resolve({
        name: String(r.display_name), brand: r.brand ? String(r.brand) : null, base_unit: r.base_unit === "ml" ? "ml" as const : "g" as const,
        per_100: { kcal: Number(r.kcal), protein_g: Number(r.protein_g), carb_g: Number(r.carb_g), fat_g: Number(r.fat_g), fiber_g: null },
        serving, piece: one && one !== serving ? one : serving && namesAPiece(serving) && servingCount(serving.label, serving.grams)?.count === 1 ? serving : null,
        verified: r.verified === true,
      });
    },
    readDiary: (i) => Promise.resolve(diary(c, i)),
    savedMeals: () => Promise.resolve([]),
    app: { topics: APP_TOPICS.map((t) => ({ id: t.id, about: t.about })), read: () => Promise.resolve({ note: "Not kept in this replay." }) },
  };
}

export async function runCase(c: ReplayCase, callModel: FoodOneDeps["callModel"]): Promise<{ bad: string[]; got: string; read: Pick<ToRead, "app_said" | "app_card"> | null }> {
  const card = c.input.card;
  const out = await runFoodOne({
    text: c.input.text, mode: c.input.mode, defaultMeal: c.input.meal as "lunch", today: todayLabel(c.input.local_date), recentTurns: c.input.recent_turns,
    // deno-lint-ignore no-explicit-any
    card: card.length ? card as any : null, cardItems: card.length ? card.map((i) => previousAsParsedItem({ food_id: null, ...i } as any)) : null,
  }, depsFor(c, callModel));
  const items = out.kind === "log" ? out.result.parsed?.items ?? [] : [];
  const got = out.kind === "log" ? items.map((i) => `${i.food_name} ${i.grams} g ${Math.round(i.kcal)} kcal (${i.source})`).join("; ") : out.kind === "reply" ? `"${out.text.slice(0, 140)}"` : out.kind === "failed" ? `failed: ${out.reason}` : out.kind;
  const bad = gradeCase(c, { kind: out.kind, items }, card.length > 0);
  const said = out.kind === "reply" ? out.text : out.kind === "log" ? out.result.parsed?.drona_line ?? out.result.declined?.message ?? "" : "";
  return { bad, got, read: !bad.length && c.want.read ? { app_said: said, app_card: out.kind === "log" ? items.map((i) => ({ food_name: i.food_name, grams: i.grams, kcal: Math.round(i.kcal) })) : null } : null };
}

export async function cliModel(): Promise<FoodOneDeps["callModel"]> {
  const { makeClaudeCliFetch } = await import("../parse-meal-eval/claude-cli-fetch.ts");
  const f = makeClaudeCliFetch(MODEL, { modelFromBody: true });
  return async (body) => {
    const res = await f("https://api.anthropic.com/v1/messages", { method: "POST", body: JSON.stringify(body) });
    return res.ok ? { ok: true, data: await res.json() } : { ok: false, status: res.status, body: (await res.text()).slice(0, 300) };
  };
}

/** The code of THIS folder, your changes included: that is what a replay runs.
 *  (A cause pack names `origin/main`, the code that people get.) */
export function codeNow(): string {
  const git = (...a: string[]) => new TextDecoder().decode(new Deno.Command("git", { args: ["-C", REPO, ...a] }).outputSync().stdout).trim();
  return git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "--", "supabase/functions") ? "+changes" : "");
}

/** A print of the food code on disk: the gate checks that the code it keeps is
 *  the code that was replayed. */
export async function codePrint(): Promise<string> {
  const files: string[] = [];
  const walk = (dir: string) => { for (const e of Deno.readDirSync(dir)) e.isDirectory ? walk(`${dir}/${e.name}`) : /\.(ts|json)$/.test(e.name) && !e.name.endsWith(".test.ts") && files.push(`${dir}/${e.name}`); };
  for (const d of ["ai-coach", "_shared"]) walk(`${REPO}supabase/functions/${d}`);
  const text = files.sort().map((f) => `${f.slice(REPO.length)}\n${Deno.readTextFileSync(f)}`).join("\n");
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].slice(0, 6).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Two at a time: more, and the CLI calls start to time out. A call that never
 *  reached the model is run again; it is not the agent's fault, and it must not
 *  be counted as one. */
export async function replay(cases: ReplayCase[], label: string, repeat: number, callModel: FoodOneDeps["callModel"], say: (s: string) => void): Promise<{ run: ReplayRun; reads: ToRead[] }> {
  const sha = codeNow(), code = await codePrint(); // Before the first call: an edit during the run is not in it.
  const reads: ToRead[] = [];
  const results: ReplayRun["results"] = cases.map((c) => ({ id: c.id, set: c.set, role: c.role, issues: c.issues, passed: 0, of: repeat, bad: [] }));
  const jobs = cases.flatMap((c, i) => Array.from({ length: repeat }, () => ({ c, i })));
  const once = async (c: ReplayCase) => {
    for (let attempt = 1;; attempt++) {
      let broken = "";
      const r = await runCase(c, async (body, ...rest) => {
        // A CLI that cannot start or runs out of time throws. That is not the agent's fault either.
        const res = await callModel(body, ...rest).catch((e) => ({ ok: false as const, status: 0, body: String(e) }));
        if (!res.ok) broken = `${res.status} ${res.body ?? ""}`.slice(0, 200);
        return res;
      });
      if (!broken) return r;
      if (attempt === 3) throw new Error(`the model could not be reached 3 times (${broken}). This run does not count.`);
    }
  };
  const worker = async () => {
    for (let j = jobs.shift(); j; j = jobs.shift()) {
      const r = await once(j.c);
      if (r.bad.length) results[j.i].bad.push(...r.bad);
      else if (r.read) {
        results[j.i].to_read = (results[j.i].to_read ?? 0) + 1;
        reads.push({ ref: crypto.randomUUID().slice(0, 8), case: j.c.id, text: j.c.input.text, card: j.c.input.card.map((x) => ({ food_name: x.food_name, grams: x.grams, kcal: x.kcal })), right_reply: j.c.want.right_reply, first_fault: j.c.want.first_fault, ...r.read });
      } else results[j.i].passed++;
      // A held-back case says only pass or fail: its words would teach the fix.
      say(`${r.bad.length ? "FAIL" : r.read ? "read" : "ok  "} ${j.c.id} ${j.c.set}${j.c.set === "held" ? "" : `  ${r.got}${r.bad.length ? `\n       ${r.bad.join("; ")}` : ""}`}`);
    }
  };
  await Promise.all([worker(), worker()]);
  for (const r of results) if (r.set === "held") r.bad = [];
  return { run: { label, at: new Date().toISOString(), sha, code, repeat, results }, reads: reads.sort((a, b) => a.ref.localeCompare(b.ref)) };
}

/** What the model would be sent, with no model call: is the case whole? */
export async function dryCase(c: ReplayCase): Promise<{ chars: number; user: string }> {
  let body = "";
  await runCase(c, (b) => { body ||= JSON.stringify((b as { messages: unknown }).messages); return Promise.resolve({ ok: false, status: 0, body: "dry" }); });
  return { chars: body.length, user: body };
}
