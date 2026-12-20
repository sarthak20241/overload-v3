// The food box's way to the rest of the app (ask_coach).
//
// About 97% of what people type in the food box is food. So the box itself
// knows only food, and stays small and fast. The other few percent ask about
// the app ("so I have 1000 calories left for today?", "what do I train today?")
// or want something done in it ("move today's workout to tomorrow"). For those
// the box calls ONE small tool, ask_coach, and this file answers it with
// Drona's chat: the same prompt, the same user context, the same tools and
// rules. Nothing of that is loaded, read or paid for before the call.
//
// Who holds ask_coach: the box's short reply (foodBar.ts replyToFoodBarChat)
// and the food agent (foodAgent.ts). A plain food log runs neither.
//
// A change in the app is a confirm card, as in chat: the tool call IS the card
// and the user's tap is the write. The food box cannot draw Drona's cards, so
// the answer carries the card and the app opens it in Drona's chat.
//
// Pure apart from the injected deps: index.ts runs it with the database, the
// eval with a made-up user.

import { type CardLine, cardLines } from "./foodContext.ts";
import { claimsAction } from "./foodIntent.ts";
import { memoryRefusalOf } from "./memory.ts";
import { historyMessages } from "./foodAgent.ts";
import { OnDemandLoader, type OnDemandPacks } from "./onDemandTools.ts";
import type { CoachAnswer, CoachAsk, FoodBarCoach } from "./askCoach.ts";
import { MEMORY_TOOL_NAMES, STRUCTURED_TOOLS } from "./prompt.ts";
import type { HeldSections } from "./userContextLean.ts";

type Block = { type?: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> };
type CallResult = { ok: true; data: any } | { ok: false; status: number; body: string };

export interface CoachPrompt {
  system: unknown[];
  tools: unknown[];
  packs: OnDemandPacks | null;
  held: HeldSections | null;
}

export interface FoodBarCoachDeps {
  /** The message as typed, and as the app sent it without its day. */
  typed?: { text: string; sent: string } | null;
  /** Access and the message limit, before anything is read. A string: what to
   *  tell the user instead of an answer. */
  refuse(): Promise<string | null>;
  prompt(): Promise<CoachPrompt>;
  callModel(body: Record<string, unknown>, timeoutMs: number): Promise<CallResult>;
  runTool(name: string, input: Record<string, unknown>, held: HeldSections | null): Promise<unknown>;
  /** model, max_tokens and the model's own settings. */
  settings: Record<string, unknown>;
  /** The app can open one of Drona's cards from the food box. */
  canShowCards: boolean;
  /** The app can draw a save card in the food box. */
  canCreate: boolean;
  recentTurns: { role: "user" | "drona"; text: string }[];
  card: CardLine[];
  /** Today's numbers as the Nutrition screen has them. */
  today(): Promise<TodayNumbers | null>;
  onStart?(): void;
  onDone?(run: CoachRun): void;
  now?(): number;
}

export interface TodayNumbers {
  date: string | null;
  kcal: number;
  protein_g: number;
  kcalGoal: number | null;
  proteinGoal: number | null;
}

export interface CoachRun {
  ok: boolean;
  error: string | null;
  turns: number;
  tools: string[];
  card: string | null;
  ms: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
}

export const MAX_COACH_TURNS = 6;
/** All model calls of one answer together. Someone is looking at a food box. */
export const COACH_BUDGET_MS = 45_000;
const CALL_TIMEOUT_MS = 30_000;
const ANSWER_MAX = 900;

const CREATE_TOOLS = new Set(["create_custom_food", "create_custom_meal"]);

/** After the chat's cached blocks, so the cached part is the same as chat's. */
export function foodBoxNote(d: Pick<FoodBarCoachDeps, "canShowCards" | "canCreate">, whole: boolean): string {
  const cards = !whole
    ? "Call no card tool in this reply: the food box is also handling food for the same message, and it shows one thing at a time. When they " +
      "want a change in the app, say in one sentence that they should send that part again on its own."
    : d.canShowCards
    ? "A change is still a card from your tools. The card opens from a button under your reply, so say in one sentence what it will " +
      "change. Nothing has changed yet, so never say it has."
    : "This app version cannot show your cards here" + (d.canCreate ? ", except create_custom_food and create_custom_meal" : "") +
      ". So call no other card tool: for a change in the app, say in one sentence to ask you for it in Drona's chat, where it can be done.";
  return "<food_box>\nThis message was typed in the food logging box on the Nutrition screen, not in chat. " +
    "Answer it in one to three short sentences of plain text, with the number or the fact first. No headings, lists, tables, charts, pictures, " +
    "exercise cards, links, markdown or citations: the box shows only plain words. The line about today from the app is what the Nutrition " +
    "screen shows: use those numbers for what was eaten and what is left today. Food on a card that is not added is not counted in them. Bring them up only when the question is about food or numbers. " +
    `You do not log food in this reply; the box does that when they type what they ate. ${cards}\n</food_box>`;
}

const n = (x: number) => Math.round(x).toLocaleString("en-US");

/** What is left is arithmetic, so code does it. */
export function todayLine(t: TodayNumbers | null): string | null {
  if (!t) return null;
  const part = (eaten: number, goal: number | null, unit: string) => {
    if (goal == null || !(goal > 0)) return `${n(eaten)} ${unit} eaten, no goal set`;
    const left = Math.round(goal) - Math.round(eaten);
    return `${n(eaten)} of ${n(goal)} ${unit} eaten, ${left >= 0 ? `${n(left)} left` : `${n(-left)} over`}`;
  };
  return `(From the app, today${t.date ? ` ${t.date}` : ""}: ${part(t.kcal, t.kcalGoal, "kcal")}; protein ${part(t.protein_g, t.proteinGoal, "g")}.)`;
}

/** Plain words for a small box: no fences, marks or citations, and no claim
 *  that something was done when nothing was. */
export function plainAnswer(raw: string, opts: { savedMemory?: boolean } = {}): string {
  let t = raw
    .replace(/```[\s\S]*?(?:```|$)/g, " ")
    .replace(/\[([^\]]+)\]\((?:[^)]*)\)/g, "$1")
    .replace(/\s*\[\d+\]/g, "")
    .replace(/^[ \t]{0,3}(?:#{1,6}|[-*•])\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s*—\s*/g, ", ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!opts.savedMemory && claimsAction(t)) {
    t = t.split(/(?<=[.!?])\s+/).filter((s) => !claimsAction(s)).join(" ").trim() || NOTHING_YET;
  }
  if (t.length <= ANSWER_MAX) return t;
  const cut = t.slice(0, ANSWER_MAX);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf(".\n"));
  return end > ANSWER_MAX / 2 ? cut.slice(0, end + 1) : `${cut.trimEnd()}...`;
}

/** All the answer said was a claim of a change, and nothing changed. */
const NOTHING_YET = "Nothing has changed yet.";
const CARD_LINE = "Here it is. Check it, then confirm.";

/** The app takes the day out of a message before it sends it ("2 eggs for
 *  tomorrow" -> "2 eggs"), and a request to the coach needs that day. So the
 *  words as typed go over in place of the cut ones. */
export function asTyped(question: string, typed?: { text: string; sent: string } | null): string {
  if (!typed?.text || typed.text === typed.sent) return question;
  return typed.sent && question.includes(typed.sent)
    ? question.replace(typed.sent, () => typed.text)
    : `${question}\n(Their message as they typed it: ${typed.text})`;
}

/** One coach per food box message: access and context are read at most once,
 *  however often the agent asks. */
export function makeFoodBarCoach(deps: FoodBarCoachDeps): FoodBarCoach {
  let ready: Promise<{ refused: string } | { prompt: CoachPrompt; today: TodayNumbers | null }> | null = null;
  const open = async () => {
    const refused = await deps.refuse();
    if (refused) return { refused };
    const [prompt, today] = await Promise.all([deps.prompt(), deps.today().catch(() => null)]);
    return { prompt, today };
  };
  return async (ask) => {
    const now = deps.now ?? Date.now;
    const t0 = now();
    const run: CoachRun = {
      ok: false, error: null, turns: 0, tools: [], card: null, ms: 0,
      input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0,
    };
    const end = (a: CoachAnswer | null, error: string | null = null) => {
      run.ok = a !== null && !error;
      run.error = error;
      run.card = a?.card?.name ?? null;
      run.ms = now() - t0;
      try { deps.onDone?.(run); } catch { /* trace only */ }
      return a;
    };
    try {
      try { deps.onStart?.(); } catch { /* a label only */ }
      const o = await (ready ??= open());
      if ("refused" in o) return end({ text: o.refused, card: null }, "refused");
      return await answer(ask, deps, o.prompt, o.today, run, () => COACH_BUDGET_MS - (now() - t0), end);
    } catch (e) {
      return end(null, `threw:${String(e).slice(0, 160)}`);
    }
  };
}

async function answer(
  ask: CoachAsk,
  deps: FoodBarCoachDeps,
  prompt: CoachPrompt,
  today: TodayNumbers | null,
  run: CoachRun,
  msLeft: () => number,
  end: (a: CoachAnswer | null, error?: string | null) => CoachAnswer | null,
): Promise<CoachAnswer | null> {
  const loader = new OnDemandLoader(prompt.packs);
  const system = [...prompt.system, { type: "text", text: foodBoxNote(deps, ask.whole) }];
  const lead = [
    todayLine(today),
    deps.card.length ? `(Meal card on screen, not added to the diary yet:\n${cardLines(deps.card, { macros: true }).join("\n")})` : null,
  ].filter(Boolean);
  const messages: unknown[] = historyMessages(deps.recentTurns, [...lead, asTyped(ask.question, deps.typed)].join("\n"));
  const allowed = (name: string) => ask.whole && (deps.canShowCards || (deps.canCreate && CREATE_TOOLS.has(name)));
  let savedMemory = false;

  for (let turn = 1; turn <= MAX_COACH_TURNS; turn++) {
    const last = turn === MAX_COACH_TURNS || msLeft() < 12_000;
    if (msLeft() < 2_000) return end(null, "out_of_time");
    const res = await deps.callModel({
      ...deps.settings,
      system,
      tools: prompt.tools,
      // The tools stay in the request (the cached part must not change), but the
      // last step has to be words: a call here would be an empty answer.
      ...(last && prompt.tools.length ? { tool_choice: { type: "none" } } : {}),
      messages: last
        ? [...messages, { role: "system", content: "Last step: answer the user now in plain words with what you have. No more lookups." }]
        : messages,
    }, Math.min(CALL_TIMEOUT_MS, msLeft()));
    if (!res.ok) return end(null, `http_${res.status}`);
    run.turns = turn;
    const u = res.data?.usage ?? {};
    run.input_tokens += u.input_tokens ?? 0;
    run.output_tokens += u.output_tokens ?? 0;
    run.cache_read_tokens += u.cache_read_input_tokens ?? 0;
    run.cache_creation_tokens += u.cache_creation_input_tokens ?? 0;

    const blocks = (res.data?.content ?? []) as Block[];
    const raw = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
    const uses = blocks.filter((b) => b.type === "tool_use");
    const isCard = (b: Block) => STRUCTURED_TOOLS.has(b.name ?? "") && !loader.handles(b.name);
    const runTools = (list: Block[]) => Promise.all(list.map(async (b) => {
      run.tools.push(b.name ?? "");
      let out: unknown;
      try { out = await deps.runTool(b.name ?? "", b.input ?? {}, prompt.held); } catch (e) { out = { error: String(e).slice(0, 200) }; }
      if (MEMORY_TOOL_NAMES.has(b.name ?? "") && !(out as { error?: unknown } | null)?.error && !memoryRefusalOf(b.name ?? "", out)) savedMemory = true;
      return { type: "tool_result", tool_use_id: b.id ?? "", content: JSON.stringify(out ?? null) };
    }));

    const card = uses.find((b) => isCard(b) && allowed(b.name ?? ""));
    if (card) {
      // A fact saved in the same turn as the card still has to be saved.
      await runTools(uses.filter((b) => MEMORY_TOOL_NAMES.has(b.name ?? "")));
      run.tools.push(card.name ?? "");
      const said = plainAnswer(raw, { savedMemory });
      return end({ text: said && said !== NOTHING_YET ? said : CARD_LINE, card: { name: card.name!, input: card.input ?? {} } });
    }
    if (!uses.length || last) {
      const text = plainAnswer(raw, { savedMemory });
      return text ? end({ text, card: null }) : end(null, "empty_reply");
    }
    // Sorted before the load: loading changes what handles() says, and a call
    // made without its rules must not also run in this turn.
    const loadUses = uses.filter((b) => loader.handles(b.name));
    const rest = uses.filter((b) => !loadUses.includes(b));
    const loads = loader.load(loadUses);
    run.tools.push(...loads.topics.map((t) => `load_tools:${t}`));
    const blocked = rest.filter((b) => isCard(b)).map((b) => ({
      type: "tool_result", tool_use_id: b.id ?? "", is_error: true, content: "No card can be shown for this reply. Follow the food_box rules.",
    }));
    const done = await runTools(rest.filter((b) => !isCard(b) && b.name !== "load_tools"));
    messages.push({ role: "assistant", content: blocks }, { role: "user", content: [...loads.results, ...blocked, ...done, ...loads.rules] });
  }
  return end(null, "no_answer");
}
