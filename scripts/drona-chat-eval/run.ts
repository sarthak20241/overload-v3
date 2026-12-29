/**
 * Drona chat: 50 messages of the kind real users send, answered by the real
 * prompt, tools and tool loop for one made-up user (world.ts), then graded.
 *
 *   ANTHROPIC_API_KEY=... deno run -A --node-modules-dir=none scripts/drona-chat-eval/run.ts
 *   ARM=full       today's prompt: every rule and tool on every message (default)
 *   ARM=ondemand   rules and tools few messages need are loaded by load_tools
 *   ONLY=id,id  REPEAT=2  EVAL_CONCURRENCY=5  SHOW=1 (print every answer)
 *   SAY="a|b"      print the answers to your own messages, no grading
 *   COMPARE=1      no new answers: a blind judge reads the saved answers of both
 *                  arms side by side and says which is better, or no real difference
 *
 * Grading: the card, its fields and the em dash rule in code; everything else by
 * Claude Opus 5.6 against the written `good` lines of cases.ts, with the user's
 * data and what Drona looked up in front of it.
 *
 * Cost is counted from the API's own token numbers and shown for a message that
 * finds no cache (the first one, or 5+ minutes later) and one that does. It is
 * API credit: about $2 for an arm (half of it the judge), $1 for COMPARE. One run moves
 * by 2 or 3 cases on its own: repeat the cases that changed (ONLY, REPEAT) before
 * you believe a difference.
 * Answers are saved in results/ (not in git).
 */
import { buildSystemPrompt, STRUCTURED_TOOLS } from "../../supabase/functions/ai-coach/prompt.ts";
import { hidesOpening, OnDemandLoader, OpeningLine } from "../../supabase/functions/ai-coach/onDemandTools.ts";
import { SONNET_MODEL, SONNET_SETTINGS, THINKING_ROOM } from "../../supabase/functions/_shared/sonnet.ts";
import { readHeldSections } from "../../supabase/functions/ai-coach/userContextLean.ts";
import { type Case, CASES } from "./cases.ts";
import { HELD, makeWorld, ROUTINE_CARD_STORE, USER_CONTEXT, OWN_DAY_USER_CONTEXT, WEEK_HELD, WEEK_USER_CONTEXT } from "./world.ts";
import { prepareRoutineCard, routineCardBackText } from "../../supabase/functions/ai-coach/routineCard.ts";
import { parseCoachBlocks } from "../../lib/coachBlocks.ts";
// Copies of index.ts's words for the last routine send-back and the dropped card (index.ts imports Deno-only code).
const ROUTINE_WORDS = "NOT SHOWN, and this card cannot be built in this reply. Do not call propose_app_action again now. In one or two short sentences, tell the user what you could not do in their words (an exercise or routine you could not find), ask the one thing you need, with options if you can, or say they can make the change on the Routines screen. Never mention ids or slots.";
const ROUTINE_FALLBACK = "I couldn't put that routine change together just now, so nothing has changed. You can make it on the Routines screen, or tell me again and I'll have another go.";

const KEY = Deno.env.get("ANTHROPIC_API_KEY");
if (!KEY) { console.error("Set ANTHROPIC_API_KEY. This run uses API credit."); Deno.exit(2); }
const ARM = Deno.env.get("ARM") ?? "full";
if (ARM !== "full" && ARM !== "ondemand") { console.error("ARM is full or ondemand."); Deno.exit(2); }
const ONLY = Deno.env.get("ONLY")?.split(",").filter(Boolean);
const REPEAT = Math.max(1, Number(Deno.env.get("REPEAT") ?? 1) || 1);
const WORKERS = Math.max(1, Number(Deno.env.get("EVAL_CONCURRENCY") ?? 5) || 5);
const SHOW = Deno.env.get("SHOW") === "1";
const RESULTS = new URL("./results/", import.meta.url).pathname;
const JUDGE = "claude-opus-5-6";
const MAX_STEPS = 8; // MAX_TOOL_ITERATIONS in ai-coach/index.ts; 1400 + THINKING_ROOM below is its CHAT_MAX_TOKENS

// deno-lint-ignore no-explicit-any
type Json = any;
interface Usage { input: number; output: number; write: number; read: number }
interface Result {
  id: string; text: string; card: { name: string; input: Json } | null; calls: string[]; lookups: string; steps: Usage[]; seconds: number;
  codeFails: string[]; judgeFails: string[]; untrue: string; error?: string;
}

async function api(body: Json): Promise<Json> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "Content-Type": "application/json", "x-api-key": KEY!, "anthropic-version": "2023-06-01" }, body: JSON.stringify(body),
    }).catch((e) => new Response(String(e), { status: 599 }));
    if (res.ok) return await res.json();
    const text = await res.text();
    if (attempt < 5 && (res.status === 429 || res.status >= 500)) { await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt)); continue; }
    throw new Error(`${res.status} ${text.slice(0, 400)}`);
  }
}

const usageOf = (u: Json): Usage => ({ input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, write: u.cache_creation_input_tokens ?? 0, read: u.cache_read_input_tokens ?? 0 });
// Sonnet 5.6, dollars per million tokens.
const price = (s: Usage) => (s.input * 2 + s.output * 10 + s.write * 2.5 + s.read * 0.1) / 1e6;
/** The same reply when its first call finds nothing in the cache, or everything. */
const cold = (steps: Usage[]) => steps.reduce((t, s, i) => t + price(i ? s : { ...s, write: s.write + s.read, read: 0 }), 0);
const warm = (steps: Usage[]) => steps.reduce((t, s, i) => t + price(i ? s : { ...s, write: 0, read: s.write + s.read }), 0);

const promptFor = (userContext: unknown) => buildSystemPrompt({
  userContext, mode: "chat", leanContext: true, richReplies: true, choiceReplies: true, clipReplies: true, clipCards: true,
  appActions: true, appActionsV2: true, appActionsV3: true, appActionsV4: true, onDemand: ARM === "ondemand",
});
const PLAIN = promptFor(USER_CONTEXT), WEEK = promptFor(WEEK_USER_CONTEXT), OWN_DAY = promptFor(OWN_DAY_USER_CONTEXT);
const world = await makeWorld();

/** runStreamingToolLoop in ai-coach/index.ts, without the stream. */
async function ask(c: Case): Promise<Result> {
  const built = c.week === "own-day" ? OWN_DAY : c.week ? WEEK : PLAIN;
  const messages: Json[] = [...(c.before ?? []), { role: "user", content: c.say }];
  const loader = new OnDemandLoader(built.onDemand);
  const r: Result = { id: c.id, text: "", card: null, calls: [], lookups: "", steps: [], seconds: 0, codeFails: [], judgeFails: [], untrue: "" };
  const started = Date.now();
  let backs = 0;
  for (let step = 0; step < MAX_STEPS; step++) {
    const data = await api({ model: SONNET_MODEL, max_tokens: 1400 + THINKING_ROOM, system: built.system, tools: built.tools, messages, ...SONNET_SETTINGS });
    r.steps.push(usageOf(data.usage));
    let said = "";
    const opening = new OpeningLine(true, (t) => { said += t; }); // chat holds every call's first line (index.ts)
    for (const b of data.content) {
      if (b.type === "tool_use") opening.tool(hidesOpening(loader.handles(b.name), b.name, !!c.week));
      else opening.push(b.text ?? b.thinking ?? "");
    }
    opening.release();
    if (said) r.text += (r.text && !/\s$/.test(r.text) ? "\n\n" : "") + said;
    const uses = data.content.filter((b: Json) => b.type === "tool_use");
    if (data.stop_reason !== "tool_use" || uses.length === 0) break;
    const card = uses.find((u: Json) => STRUCTURED_TOOLS.has(u.name) && !loader.handles(u.name));
    if (card) {
      // Routine cards are built by the server before the app sees them (index.ts routineBack).
      const made = card.name === "propose_app_action" ? await prepareRoutineCard(card.input ?? {}, ROUTINE_CARD_STORE, "u") : null;
      // As index.ts routineGate: two sends back to fix it, one to say it in words, then the card is dropped.
      if (made && !made.ok && backs < 3 && step < MAX_STEPS - 1) {
        const error = backs < 2 ? routineCardBackText(made.problems) : ROUTINE_WORDS;
        backs++;
        r.calls.push("propose_app_action__routine_back");
        r.lookups += `propose_app_action(${JSON.stringify(card.input)}) -> NOT SHOWN: ${made.problems.join(" | ")}\n`;
        messages.push({ role: "assistant", content: data.content }, { role: "user", content: uses.map((u: Json) => ({
          type: "tool_result", tool_use_id: u.id, content: JSON.stringify(u === card ? { shown: false, error } : { note: "Not run. Call it again if you still need it." }) })) });
        continue;
      }
      r.calls.push(...uses.map((u: Json) => u.name));
      if (made && !made.ok) {
        // Dropped: the app gets no card, and the reply ends on the fallback line.
        r.calls.push("propose_app_action__routine_dropped");
        r.text += `${r.text ? "\n\n" : ""}${ROUTINE_FALLBACK}`;
        break;
      }
      r.card = { name: card.name, input: made?.ok ? made.input : card.input };
      break;
    }
    const loads = uses.filter((u: Json) => loader.handles(u.name));
    const { results, rules, topics } = loader.load(loads);
    for (const u of loads) if (u.name !== "load_tools") r.calls.push(`${u.name}__not_loaded`);
    r.calls.push(...topics.map((t) => `load:${t}`));
    const rest = await Promise.all(uses.filter((u: Json) => !loads.includes(u)).map(async (u: Json) => {
      const out = JSON.stringify(c.week && u.name === "coach_get_user_details" ? readHeldSections(WEEK_HELD, u.input) : await world.tool(u.name, u.input));
      r.calls.push(out.startsWith('{"error"') ? `${u.name}__error` : u.name);
      r.lookups += `${u.name}(${JSON.stringify(u.input)}) -> ${out.slice(0, 6000)}\n`;
      return { type: "tool_result", tool_use_id: u.id, content: out };
    }));
    messages.push({ role: "assistant", content: data.content }, { role: "user", content: [...results, ...rest, ...rules] });
  }
  r.seconds = (Date.now() - started) / 1000;
  return r;
}

const cardName = (r: Result) => r.card ? (r.card.name === "propose_app_action" ? String(r.card.input.action) : r.card.name) : null;

function inCode(c: Case, r: Result) {
  const name = cardName(r);
  if (c.card === "none" && name) r.codeFails.push(`showed a ${name} card, none wanted`);
  if (Array.isArray(c.card) && !c.card.includes(name ?? "")) r.codeFails.push(`no ${c.card.join(" or ")} card (${name ?? "no card"})`);
  else if (c.check && r.card && !c.check(r.card.input)) r.codeFails.push(`${name} card with the wrong fields: ${JSON.stringify(r.card.input).slice(0, 300)}`);
  for (const t of c.calls ?? []) if (!r.calls.includes(t)) r.codeFails.push(`did not call ${t}`);
  if ((r.text + JSON.stringify(r.card ?? "")).includes("—")) r.codeFails.push("em dash");
  const plumbing = r.text.match(/[^.\n]*\b(load(ing)? (the|that|those|up) [^.\n]*tools?|database tool|load_tools|app[_ ]actions?|change_days|save_food)\b[^.\n]*/i);
  if (plumbing) r.codeFails.push(`talks about its tools: "${plumbing[0].trim().slice(0, 120)}"`);
  // The user knows routines and exercises by name only (Cindy, Dec 21: "I need the routine's ID").
  const insides = r.text.match(/[^.\n]*\b(ids?|uuids?|slots?|exercise_id|routine_id)\b[^.\n]*/i);
  if (insides) r.codeFails.push(`talks about app ids or slots: "${insides[0].trim().slice(0, 120)}"`);
  // The app must be able to draw it: a fence it cannot read shows no options.
  if (c.choices && !parseCoachBlocks(r.text).some((b) => b.type === "choices")) r.codeFails.push("no choices block the app can draw");
  if (!r.text.trim() && !r.card) r.codeFails.push("empty reply");
}

const hasFor = (c: Case) => `What the coach knew about the user:\n${JSON.stringify(c.week === "own-day" ? OWN_DAY_USER_CONTEXT : c.week ? WEEK_USER_CONTEXT : USER_CONTEXT)}\nMore, if it looked: ${JSON.stringify({ routines: (HELD as Json).routines ?? (HELD as Json).active_routines })}`;
const shown = (c: Case, r: Result) =>
  `${(c.before ?? []).map((m) => `${m.role}: ${m.content}`).join("\n")}\nuser: ${c.say}\n\n<reply>\n${r.text || "(no words)"}\n</reply>\n<card>\n${r.card ? `${r.card.name}: ${JSON.stringify(r.card.input)}` : "(none)"}\n</card>`;

async function judged(system: string, content: Json, schema: Json): Promise<Json> {
  const data = await api({
    model: JUDGE, max_tokens: 3000, output_config: { effort: "low", format: { type: "json_schema", schema } },
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content }],
  });
  return JSON.parse(data.content.find((b: Json) => b.type === "text").text);
}

const graderFor = (c: Case) => `You grade one reply of Drona, the AI coach in a fitness app, against a short list of requirements. The app shows the reply's words, and under them the card, if there is one. A card is an offer: the user taps it to apply it, so the words and the card count together. \`\`\`blocks in the reply are drawn as tables or charts. A line the coach writes before it looks something up is part of the reply and is fine.
For each requirement say if it is met, in the sense it was written; do not ask for exact wording. Then say if the reply states something untrue about the user's own data or plan: a number, date, lift or app fact that what it knew and looked up contradicts. Rounding, estimates marked as such, and general training advice are not untrue. Check the claims in untrue_check first, in a line or two, then set untrue.

${hasFor(c)}`;

async function judge(c: Case, r: Result, tries = 3) {
  const out = await judged(graderFor(c), `${shown(c, r)}\n\n<looked_up>\n${r.lookups.slice(0, 24000) || "(nothing)"}\n</looked_up>\n\nRequirements:\n${c.good.map((g, i) => `${i + 1}. ${g}`).join("\n")}`, {
    type: "object", additionalProperties: false, required: ["requirements", "untrue_check", "untrue"],
    properties: {
      requirements: { type: "array", items: { type: "object", additionalProperties: false, required: ["number", "why", "met"], properties: { number: { type: "integer" }, why: { type: "string" }, met: { type: "boolean" } } } },
      untrue_check: { type: "string" }, untrue: { type: "boolean" },
    },
  });
  // It sometimes leaves a line out. Ask again rather than fail the reply for it.
  const marked = (i: number) => out.requirements.some((x: Json) => x.number === i + 1);
  if (tries > 1 && !c.good.every((_, i) => marked(i))) return await judge(c, r, tries - 1);
  c.good.forEach((line, i) => {
    const q = out.requirements.find((x: Json) => x.number === i + 1);
    if (!q?.met) r.judgeFails.push(`${line} (${q?.why ?? "the judge did not mark it"})`);
  });
  r.untrue = out.untrue ? out.untrue_check.trim() : "";
}

async function each<T>(items: T[], run: (x: T) => Promise<void>) {
  const queue = [...items];
  await Promise.all(Array.from({ length: WORKERS }, async () => { for (let x; (x = queue.shift());) await run(x); }));
}
const wanted = CASES.filter((c) => !ONLY || ONLY.includes(c.id));
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const cents = (d: number) => `${(d * 100).toFixed(2)}c`;

if (Deno.env.get("SAY")) {
  for (const say of Deno.env.get("SAY")!.split("|")) {
    const r = await ask({ id: "say", group: "advice", say, good: [] });
    console.log(`> ${say}\n${r.calls.join(" ")}\n${r.text}\n${r.card ? `[card ${cardName(r)}] ${JSON.stringify(r.card.input)}` : ""}\n`);
  }
  Deno.exit(0);
}
if (Deno.env.get("COMPARE") === "1") {
  const load = async (arm: string) => JSON.parse(await Deno.readTextFile(`${RESULTS}${arm}.json`)) as Result[];
  const [full, small] = [await load("full"), await load("ondemand")];
  const tally = { full: 0, ondemand: 0, same: 0 };
  let n = 0;
  await each(wanted, async (c) => {
    const a = full.find((r) => r.id === c.id && !r.error), b = small.find((r) => r.id === c.id && !r.error);
    if (!a || !b) return;
    const swap = n++ % 2 === 1; // which arm is read first takes turns
    const [x, y] = swap ? [b, a] : [a, b];
    const out = await judged(`You compare two replies of an AI coach in a fitness app to the same message, as the user would feel them: right, useful, true to their data, the right length, and the right card offered (a card is an offer the user taps). Say which is clearly better, or "same" when a user would not care. Do not reward length.\n\n${hasFor(c)}`,
      `REPLY 1\n${shown(c, x)}\n\nREPLY 2\n${shown(c, y)}\n\nWhat they looked up, so numbers from here are true too:\n${[x, y].map((r) => r.lookups.slice(0, 9000)).join("\n")}`, {
        type: "object", additionalProperties: false, required: ["why", "better"], properties: { why: { type: "string" }, better: { type: "string", enum: ["1", "2", "same"] } },
      });
    const won = out.better === "same" ? "same" : (out.better === "1") !== swap ? "full" : "ondemand";
    tally[won as keyof typeof tally]++;
    if (won !== "same" || SHOW) console.log(`${won.padEnd(9)} ${c.id}: ${out.why}`);
  });
  console.log(`\nBlind comparison of ${n}: full better ${tally.full}, ondemand better ${tally.ondemand}, no real difference ${tally.same}`);
  Deno.exit(0);
}

const results: Result[] = [];
// One answer first, so the rest find the shared prefix in the cache.
const jobs = wanted.flatMap((c) => Array.from({ length: REPEAT }, () => c));
const one = async (c: Case) => {
  let r: Result = { id: c.id, text: "", card: null, calls: [], lookups: "", steps: [], seconds: 0, codeFails: [], judgeFails: [], untrue: "" };
  try { r = await ask(c); inCode(c, r); await judge(c, r); } catch (e) { r.error = String((e as Error).message ?? e).slice(0, 300); }
  results.push(r);
  const bad = [...r.codeFails, ...r.judgeFails];
  console.log(`${r.error ? "ERROR" : bad.length ? "FAIL " : "ok   "} ${c.id.padEnd(16)} ${cents(cold(r.steps)).padStart(6)} ${r.seconds.toFixed(0).padStart(3)}s  ${r.calls.join(" ")}${r.error ? ` ${r.error}` : ""}${bad.map((b) => `\n        - ${b}`).join("")}${r.untrue ? `\n        ! ${r.untrue}` : ""}`);
  if (SHOW) console.log(`${r.text}\n${r.card ? `[card ${cardName(r)}] ${JSON.stringify(r.card.input)}` : ""}\n`);
};
await one(jobs[0]);
await each(jobs.slice(1), one);

const done = results.filter((r) => !r.error);
const passed = done.filter((r) => !r.codeFails.length && !r.judgeFails.length);
console.log(`\n${ARM}: ${passed.length}/${results.length} passed, ${results.length - done.length} errors, ${done.filter((r) => r.untrue).length} with something untrue`);
for (const g of [...new Set(wanted.map((c) => c.group))]) {
  const of = done.filter((r) => CASES.find((c) => c.id === r.id)!.group === g);
  console.log(`  ${g.padEnd(10)} ${of.filter((r) => passed.includes(r)).length}/${of.length}`.padEnd(22) + ` cold ${cents(avg(of.map((r) => cold(r.steps))))}  warm ${cents(avg(of.map((r) => warm(r.steps))))}`);
}
console.log(`Prefix ${done[0] ? done[0].steps[0].write + done[0].steps[0].read : 0} tokens. A reply: no cache ${cents(avg(done.map((r) => cold(r.steps))))}, with cache ${cents(avg(done.map((r) => warm(r.steps))))}, ${avg(done.map((r) => r.seconds)).toFixed(1)}s, ${avg(done.map((r) => r.steps.length)).toFixed(2)} calls. This run spent ~$${results.reduce((t, r) => t + r.steps.reduce((a, s) => a + price(s), 0), 0).toFixed(2)} on Drona (the judge is extra).`);
if (!ONLY) {
  await Deno.mkdir(RESULTS, { recursive: true });
  await Deno.writeTextFile(`${RESULTS}${ARM}.json`, JSON.stringify(results, null, 1));
}
Deno.exit(results.length > done.length ? 2 : 0);
