/**
 * The food box and the rest of the app (ask_coach): does an app question get a
 * true answer, does a change get its card, and does plain food stay plain?
 *
 * Runs the real router, reply, food agent and coach for one made-up user (the
 * one of scripts/drona-chat-eval/world.ts: 2,100 kcal and 150 g protein a day,
 * a leg day on the TODAY card). The parse estimates only, so no catalog.
 *
 *   ANTHROPIC_API_KEY=... JEV_API_KEY=... deno run -A --node-modules-dir=none scripts/food-coach-eval/run.ts
 *   PATHS=quick,precise (both by default)  ONLY=id,id  REPEAT=3  SHOW=1
 *
 * API credit, about 2c for each message that reaches the coach.
 */
import { makeFoodBarCoach, type CoachRun } from "../../supabase/functions/ai-coach/foodBarCoach.ts";
import { configureFoodBar, resolveFoodBarOutcome, runFirstMessage, runLaterMessage, startFoodAgent, startFoodIntent } from "../../supabase/functions/ai-coach/foodBar.ts";
import { runParseMeal } from "../../supabase/functions/ai-coach/parseMeal.ts";
import { buildSystemPrompt } from "../../supabase/functions/ai-coach/prompt.ts";
import { SONNET_MODEL, SONNET_SETTINGS, THINKING_ROOM } from "../../supabase/functions/_shared/sonnet.ts";
import { HELD, makeWorld, TARGETS, TODAY, TODAY_FOOD, USER_CONTEXT } from "../drona-chat-eval/world.ts";

// deno-lint-ignore no-explicit-any
type Json = any;
const KEY = Deno.env.get("ANTHROPIC_API_KEY"), JEV = Deno.env.get("JEV_API_KEY");
if (!KEY || !JEV) { console.error("Set ANTHROPIC_API_KEY and JEV_API_KEY. This run uses API credit."); Deno.exit(2); }
const SHOW = Deno.env.get("SHOW") === "1";
const ONLY = Deno.env.get("ONLY")?.split(",");
const REPEAT = Number(Deno.env.get("REPEAT") ?? 1) || 1;
const PATHS = (Deno.env.get("PATHS") ?? "quick,precise").split(",");

interface Turn { role: "user" | "drona"; text: string }
interface Case {
  id: string; say: string; turns?: Turn[];
  /** Must the coach be asked? */
  coach: boolean;
  /** Words the answer must hold (any of a group). */
  says?: RegExp[];
  /** The card it must offer, or none. */
  card?: string[];
  /** A meal must be on the card. */
  meal?: RegExp;
  /** The app version cannot show cards. */
  oldApp?: boolean;
}
const num = (n: number) => new RegExp(Math.round(n).toLocaleString("en-US").replace(",", ",?"));
const LEFT = num(TARGETS.kcal - TODAY_FOOD.kcal);
const CASES: Case[] = [
  { id: "left", say: `so I have ${Math.round(TARGETS.kcal - TODAY_FOOD.kcal)} calories left for today?`, coach: true, says: [LEFT] },
  { id: "left-wrong", say: "so I have 1800 calories left for today?", coach: true, says: [LEFT] },
  { id: "protein-left", say: "how much protein do I still need today", coach: true, says: [num(TARGETS.protein_g - TODAY_FOOD.protein_g)] },
  { id: "target", say: "what's my calorie goal?", coach: true, says: [num(TARGETS.kcal)] },
  { id: "train-today", say: "what's my workout today?", coach: true, says: [/leg/i] },
  { id: "weight", say: "how is my weight going", coach: true, says: [/78\.6/] },
  { id: "plan", say: "which phase am I in", coach: true, says: [/deficit/i] },
  { id: "hinglish", say: "aaj kitni calorie bachi hai", coach: true, says: [LEFT] },
  { id: "how-app", say: "how do I change my calorie goal in this app?", coach: true },
  { id: "bench", say: "what did I bench last time?", coach: true, says: [/\d+(\.\d+)?\s?kg/] },
  { id: "weigh-in", say: "log my weight 78.2 kg", coach: true, card: ["propose_app_action"] },
  { id: "new-target", say: "change my calorie target to 2000", coach: true, card: ["propose_targets", "propose_app_action"] },
  { id: "move-day", say: "move today's workout to tomorrow", coach: true, card: ["change_schedule"] },
  { id: "old-app", say: "move today's workout to tomorrow", coach: true, card: [], oldApp: true, says: [/chat/i] },
  { id: "follow-up", say: "and protein?", turns: [{ role: "user", text: "how many calories do I have left" }, { role: "drona", text: "You have 1,180 kcal left today." }], coach: true, says: [num(TARGETS.protein_g - TODAY_FOOD.protein_g)] },
  { id: "both", say: "had 2 boiled eggs, how many calories do I have left after that?", coach: true, meal: /egg/i, says: [/1,?0\d\d/] },
  { id: "both-hinglish", say: "2 roti aur dal khaya, aaj kitni calorie bachi", coach: true, meal: /roti|chapati/i, says: [/\d{3}/] },
  // Food beside a question that is mostly about the app: the food must not be lost.
  { id: "mix-workout", say: "what's my workout today? btw I had a banana and a coffee", coach: true, meal: /banana/i, says: [/leg/i] },
  { id: "mix-change", say: "had a chicken sandwich, also move today's workout to tomorrow", coach: true, meal: /sandwich/i },
  { id: "mix-weight", say: "I weigh 78.2 now, log it. ate 3 idli for breakfast", coach: true, meal: /idli/i },
  { id: "mix-later", say: "ate a bowl of dal rice, what's my protein goal?", turns: [{ role: "user", text: "hi" }, { role: "drona", text: "Hi! What did you eat?" }], coach: true, meal: /dal|rice/i, says: [/150/] },
  { id: "hi", say: "good morning", coach: false },
  { id: "thanks", say: "thanks!", coach: false },
  { id: "can-do", say: "what can you do", coach: false },
  { id: "food-fact", say: "is rice bad for cutting", coach: false },
  { id: "eggs", say: "2 eggs and toast", coach: false, meal: /egg/i },
  { id: "poha", say: "a bowl of poha and chai", coach: false, meal: /poha/i },
  { id: "banana", say: "banana after my workout", coach: false, meal: /banana/i },
  { id: "whey", say: "post workout shake, 1 scoop whey with milk", coach: false, meal: /whey/i },
];

const world = await makeWorld();
async function anthropic(body: Json, timeoutMs = 60_000): Promise<Json> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "Content-Type": "application/json", "x-api-key": KEY!, "anthropic-version": "2023-06-01" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return { ok: true, data: await res.json() };
      const t = await res.text();
      if (i < 4 && (res.status === 429 || res.status >= 500)) { await new Promise((r) => setTimeout(r, 2000 * 2 ** i)); continue; }
      console.error(`anthropic ${res.status} ${t.slice(0, 300)}`);
      return { ok: false, status: res.status, body: t };
    } catch (e) { return { ok: false, status: 504, body: String(e) }; }
  }
}
configureFoodBar({
  intentMode: "on", anthropicApiKey: KEY, parseModel: "claude-haiku-5-5", agentModel: SONNET_MODEL,
  jev: { apiKey: JEV, timeoutMs: 4000 }, callAnthropic: anthropic,
});

const built = buildSystemPrompt({
  userContext: USER_CONTEXT, retrievedResearch: [], mode: "chat", leanContext: true, onDemand: true, richReplies: true, clipReplies: true, clipCards: true,
  formPictures: true, appActions: true, appActionsV2: true, appActionsV3: true, appActionsV4: true, appActionsV5: true,
});

async function ask(c: Case, path: string) {
  const runs: CoachRun[] = [];
  const t0 = Date.now();
  const today = () => Promise.resolve({ date: TODAY, kcal: TODAY_FOOD.kcal, protein_g: TODAY_FOOD.protein_g, kcalGoal: TARGETS.kcal, proteinGoal: TARGETS.protein_g });
  const recentTurns = c.turns ?? [];
  const coach = makeFoodBarCoach({
    refuse: () => Promise.resolve(null),
    prompt: () => Promise.resolve({ system: built.system as Json, tools: built.tools as Json, packs: built.onDemand ?? null, held: HELD }),
    callModel: anthropic, runTool: (name, input) => world.tool(name, input),
    settings: { model: SONNET_MODEL, max_tokens: 1400 + THINKING_ROOM, ...SONNET_SETTINGS },
    canShowCards: !c.oldApp, canCreate: true, recentTurns, card: [], today, onDone: (r) => { runs.push(r); },
  });
  const deps: Json = {
    anthropicApiKey: KEY, model: "claude-haiku-5-5", maxTokens: 2000, timeoutMs: 30_000, webSearchEnabled: false,
    searchFoods: () => Promise.resolve([]), backfillOffFood: () => Promise.resolve(null),
  };
  const context: Json = { recentTurns, pendingMeal: null, card: [] };
  const saved = Promise.resolve([]);
  const contextPromise: Json = Promise.resolve({ recentFoods: [], todayTotals: null, targets: null });
  const intentP = startFoodIntent(saved, c.say, context, undefined, undefined, undefined, undefined, path === "precise" && !recentTurns.length);
  const parse = () => runParseMeal(deps, {
    text: c.say, localHour: 13, mealHint: null, mode: "fast", recentFoods: [], savedMeals: saved, todayTotals: null, targets: null, contextPromise, recentTurns,
  } as Json);
  const readDiary = (input: Json) => world.tool("coach_list_logged_meals", input);
  const agent: Json = {
    coach, intentP, supportsCreate: true, text: c.say, mealHint: null, localHour: 13, localDate: TODAY, mode: "fast", savedMealsP: saved, readDiary,
    contextPromise, parseDeps: () => deps, logUsage: () => {}, userId: "eval", recentTurns, pendingMeal: null, card: null,
  };
  let o: Json, parsed: Json;
  if (path === "precise" && recentTurns.length) ({ outcome: o, result: parsed } = await runLaterMessage({ agent, cardOpen: false, fallbackParse: parse }));
  else if (path === "precise") ({ outcome: o, result: parsed } = await runFirstMessage({ agent, parse: parse() }));
  else {
    const agentP = startFoodAgent(agent);
    parsed = await parse();
    o = await resolveFoodBarOutcome({ result: parsed, intentP, supportsCreate: true, text: c.say, mealHint: null, readDiary, agentP, recentTurns, coach } as Json);
    parsed = o.result ?? parsed;
  }
  const meal = o.action === "log" ? (parsed?.parsed?.items ?? []).map((i: Json) => i.food_name).join(", ") : "";
  const words = o.reply ?? (o.action === "log" ? parsed?.parsed?.drona_line ?? parsed?.declined?.message ?? "" : o.create?.input?.summary ?? "");
  const card: string | null = o.coachCard?.name ?? null;
  const fails: string[] = [];
  if (c.coach !== runs.length > 0) fails.push(c.coach ? "coach not asked" : "coach asked");
  for (const r of c.says ?? []) if (!r.test(words)) fails.push(`no ${r}`);
  if (c.card?.length && !c.card.includes(card ?? "")) fails.push(`no ${c.card.join("/")} card (${card})`);
  if ((!c.card || !c.card.length) && card) fails.push(`${card} card not wanted`);
  if (c.meal && !c.meal.test(meal)) fails.push(`no meal (${o.action})`);
  if (!c.meal && meal) fails.push(`a meal card: ${meal}`);
  if (/—|```|\*\*/.test(words)) fails.push("marks in the words");
  if (!words.trim()) fails.push("no words");
  return { fails, words, card: o.coachCard, meal, runs, seconds: (Date.now() - t0) / 1000, intent: `${o.decision?.intent}@${o.decision?.confidence?.toFixed?.(2)}`, action: o.action };
}

let bad = 0, n = 0, usd = 0;
const jobs = PATHS.flatMap((p) => CASES.filter((c) => !ONLY || ONLY.includes(c.id)).flatMap((c) => Array.from({ length: REPEAT }, () => ({ c, p }))));
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let j; (j = jobs.shift());) {
    const r = await ask(j.c, j.p).catch((e) => ({ fails: [`threw ${e?.stack ?? e}`], words: "", card: null, meal: "", runs: [] as CoachRun[], seconds: 0, intent: "", action: "" }));
    n++; if (r.fails.length) bad++;
    // Sonnet 5.6 dollars per million tokens, the coach's own calls only.
    for (const x of r.runs) usd += (x.input_tokens * 2 + x.output_tokens * 10 + x.cache_creation_tokens * 2.5 + x.cache_read_tokens * 0.1) / 1e6;
    console.log(`${r.fails.length ? "FAIL" : "ok  "} ${j.p.padEnd(7)} ${j.c.id.padEnd(12)} ${r.seconds.toFixed(1)}s ${r.intent} ${r.action} coach=${r.runs.map((x) => `${x.turns}t[${x.tools.join(" ")}]${x.error ? ` ${x.error}` : ""}`).join("; ") || "-"}${r.fails.length ? `  ${r.fails.join("; ")}` : ""}`);
    if (SHOW || r.fails.length) console.log(`       > ${j.c.say}\n       ${r.meal ? `[meal ${r.meal}] ` : ""}${r.words}${r.card ? `\n       [card] ${JSON.stringify(r.card).slice(0, 300)}` : ""}`);
  }
}));
console.log(`\n${n - bad}/${n} passed. Coach calls: $${usd.toFixed(3)} (API run).`);
