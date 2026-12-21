// Run with: deno test --allow-all supabase/functions/ai-coach/onDemandTools.test.ts
//
// Chat with tools on demand: what leaves the first prompt, that nothing is
// lost on the way, and the request shape the API accepts (a 400 here would be
// every chat message failing).

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { buildSystemPrompt, STRUCTURED_TOOLS, TERMINAL_TOOLS } from "./prompt.ts";
import { hidesOpening, isWorkingNote, LOAD_TOOLS, onDemandFor, OnDemandLoader, OpeningLine } from "./onDemandTools.ts";

const APP = {
  userContext: { a: 1 }, mode: "chat" as const, leanContext: true, richReplies: true, clipReplies: true,
  appActions: true, appActionsV2: true, appActionsV3: true, appActionsV4: true,
};
const full = buildSystemPrompt(APP);
const small = buildSystemPrompt({ ...APP, onDemand: true });
const names = (p: { tools: { name: string }[] }) => p.tools.map((t) => t.name);
const tags = (text: string) => [...text.matchAll(/^<([a-z_]+)>$/gm)].map((m) => m[1]);

Deno.test("the first prompt is much smaller", () => {
  const size = (p: typeof full) => p.system[0].text.length + JSON.stringify(p.tools.filter((t) => !t.defer_loading)).length;
  assert(size(small) < size(full) * 0.6, `${size(small)} of ${size(full)} characters`);
});

Deno.test("no tool is lost: each is in the prompt or in exactly one topic", () => {
  const added = [LOAD_TOOLS, "coach_get_food_days"];
  assertEquals(names(small).filter((n) => !added.includes(n)).sort(), names(full).sort());
  const packed = Object.values(small.onDemand!).flatMap((p) => p.tools);
  assertEquals([...packed].sort(), small.tools.filter((t) => t.defer_loading).map((t) => t.name).sort());
  assertEquals(new Set(packed).size, packed.length);
});

Deno.test("free tier: a load never names a tool index.ts took out, and no topic is empty", () => {
  for (const app of [APP, { ...APP, appActions: false }]) for (const freeTier of [false, true]) {
    for (const [topic, pack] of Object.entries(buildSystemPrompt({ ...app, freeTier, onDemand: true }).onDemand!)) {
      assert(pack.tools.length > 0, topic);
      assertEquals(pack.tools.filter((t) => TERMINAL_TOOLS.has(t)), [], topic);
    }
  }
});

Deno.test("no rule block is lost: each is in the prompt or in a topic", () => {
  const rules = Object.values(small.onDemand!).flatMap((p) => p.rules).join("\n");
  const here = new Set([...tags(small.system[0].text), ...tags(rules)]);
  // Its two halves are data_reading (always) and database (a topic).
  const missing = tags(full.system[0].text).filter((t) => !here.has(t) && t !== "data_schema");
  assertEquals(missing, []);
  assertStringIncludes(rules, "user_nutrition_stats(");
  assertStringIncludes(small.system[0].text, "You have no data on any other person.");
});

Deno.test("an app without action cards is not told about them", () => {
  const old = buildSystemPrompt({ userContext: {}, mode: "chat", leanContext: true, onDemand: true });
  assertEquals(Object.keys(old.onDemand!), ["change_days", "save_food", "database"]);
  assert(!old.system[0].text.includes("app_actions"));
  assert(!JSON.stringify(old.tools[0]).includes("app_actions"));
});

Deno.test("only lean chat can ask for it", () => {
  for (const ctx of [{ ...APP, mode: "live_workout" as const }, { ...APP, leanContext: false }, { ...APP, mode: "discuss_program" as const }]) {
    const p = buildSystemPrompt({ ...ctx, onDemand: true });
    assertEquals(p.onDemand, undefined);
    assertEquals(p, buildSystemPrompt(ctx));
  }
});

const use = (name: string, input: Record<string, unknown> = {}, id = name) => ({ id, name, input });

Deno.test("a load names the tools, and its rules come after as text", () => {
  const l = new OnDemandLoader(small.onDemand);
  const out = l.load([use(LOAD_TOOLS, { topics: ["change_days", "save_food"] })]);
  assertEquals(out.topics, ["change_days", "save_food"]);
  // The API refuses anything beside tool_reference blocks in one result.
  const refs = out.results[0].content as { type: string; tool_name: string }[];
  assert(refs.every((b) => b.type === "tool_reference" && names(small).includes(b.tool_name)));
  assert(out.rules.every((b) => b.type === "text"));
  const text = out.rules.map((b) => b.text).join("\n");
  assertStringIncludes(text, "<schedule_behavior>");
  assertStringIncludes(text, "<food_behavior>");
});

Deno.test("a card tool is answered with its rules until it is loaded, then draws the card", () => {
  const l = new OnDemandLoader(small.onDemand);
  assert(STRUCTURED_TOOLS.has("change_schedule"));
  assert(l.handles("change_schedule"));
  assert(!l.handles("coach_get_body_log"));
  assertEquals(l.load([use("change_schedule")]).topics, ["change_days"]);
  assert(!l.handles("change_schedule"));
});

Deno.test("rules two topics share are sent once, and at most two blocks carry a cache marker", () => {
  const l = new OnDemandLoader(small.onDemand);
  const all = ["change_days", "app_actions", "save_food", "database"].flatMap((t) => l.load([use(LOAD_TOOLS, { topics: [t] }, t)]).rules);
  assertEquals(all.filter((b) => String(b.text).includes("<follow_through>")).length, 1);
  const system = (small.system as { cache_control?: unknown }[]).filter((b) => b.cache_control).length;
  const loads = all.filter((b) => b.cache_control).length;
  assert(system + loads <= 4, `${system} + ${loads} markers, the API allows 4`);
  // A deferred tool with a marker is a 400.
  assert(small.tools.every((t) => !t.cache_control));
});

Deno.test("every call gets an answer: a repeat, an unknown topic, no topics", () => {
  const l = new OnDemandLoader(small.onDemand);
  l.load([use(LOAD_TOOLS, { topics: ["database"] })]);
  const out = l.load([use(LOAD_TOOLS, { topics: ["database"] }, "a"), use(LOAD_TOOLS, { topics: ["nope"] }, "b"), use(LOAD_TOOLS, {}, "c")]);
  assertEquals(out.results.map((r) => r.tool_use_id), ["a", "b", "c"]);
  assertEquals([out.rules.length, out.topics.length], [0, 0]);
  assertStringIncludes(String(out.results[0].content), "Already loaded");
  assertStringIncludes(String(out.results[1].content), "Unknown topic");
});

Deno.test("with it off, the loader touches nothing", () => {
  const l = new OnDemandLoader(full.onDemand);
  for (const n of [...names(full), LOAD_TOOLS]) assert(!l.handles(n));
});

Deno.test("CHAT_ON_DEMAND: off by default, and a share keeps each user on one side", () => {
  for (const v of [undefined, "", "off", "0", "yes", "-5", "150"]) assert(!onDemandFor(v, "user_1"), String(v));
  for (const v of ["on", "100"]) assert(onDemandFor(v, "user_1"), v);
  const users = Array.from({ length: 2000 }, (_, i) => `user_${i * 7919}`);
  const at = (v: string) => users.filter((u) => onDemandFor(v, u));
  assert(Math.abs(at("20").length - 400) < 120, `${at("20").length} of 2000 at 20%`);
  assert(at("20").every((u) => onDemandFor("50", u)));
});

/** What the user sees of one model call, text given in small pieces. */
function seen(hold: boolean, text: string, then: "load" | "read" | "end") {
  const out: string[] = [];
  const line = new OpeningLine(hold, (t) => out.push(t));
  for (const piece of text.match(/[\s\S]{1,7}/g) ?? []) line.push(piece);
  const before = out.join("");
  if (then !== "end") line.tool(then === "load");
  line.release();
  return { before, all: out.join("") };
}

Deno.test("the line before a load is not shown; every other line is", () => {
  assertEquals(seen(true, "I'll load the schedule tools.", "load").all, "");
  assertEquals(seen(true, "I'll load the schedule tools.\nOne moment.", "load").all, "");
  assertEquals(seen(true, "Let me check your bench.", "read").all, "Let me check your bench.");
  assertEquals(seen(true, "88 g to go.", "end").all, "88 g to go.");
  assertEquals(seen(false, "Let me check.", "load").all, "Let me check.");
});

Deno.test("a working note about ids, or a change claimed before its card, is never shown (Cindy, Eilidh)", () => {
  // Word for word from their chats, Dec 20-21.
  assertEquals(seen(true, "I need the routine's ID and its exact slots before I can build the edit.\n\n", "read").all, "");
  assertEquals(seen(true, "I need the routine IDs and their current slots before I can build the edit card.", "read").all, "");
  assertEquals(seen(true, "Next I need the routine's exact ID.", "read").all, "");
  assertEquals(seen(true, "Now I have the exact order and IDs, so I can build the full list.", "read").all, "");
  assertEquals(seen(true, "I've added the Treadmill Run HIIT block to the end of Monday's routine.", "read").all, "");
  // Ordinary lines before a read still show.
  assertEquals(seen(true, "Let me check your bench.", "read").all, "Let me check your bench.");
  assertEquals(seen(true, "Here's what I'd do for Upper B.", "read").all, "Here's what I'd do for Upper B.");
  // Only a line right before a tool call: a finished reply keeps its words.
  assertEquals(seen(true, "I've added it before, so it's in your history.", "end").all, "I've added it before, so it's in your history.");
  assert(isWorkingNote("Let me load the tools."));
  assert(!isWorkingNote("Your sets look good."));
  assert(!isWorkingNote("I'd do 3 sets of 12 to 15."));
  // Ordinary words before a look-up stay.
  assert(!isWorkingNote("Let me check which time slots you train in."));
  assert(!isWorkingNote("Let me log that meal for you."));
  assert(!isWorkingNote("Let me look at the catalog of rows you can do."));
  assert(!isWorkingNote("A foam roller is a good tool for this."));
  assert(!isWorkingNote("That's in a good range, let me check your logs."));
  assert(!isWorkingNote("It's in your history from last week."));
});

Deno.test("the line before a look at the details is hidden only for someone whose week Drona plans", () => {
  assertEquals(hidesOpening(true, LOAD_TOOLS, false), true);
  assertEquals(hidesOpening(false, "coach_get_user_details", true), true);
  assertEquals(hidesOpening(false, "coach_get_user_details", false), false);
  assertEquals(hidesOpening(false, "coach_get_recent_workouts", true), false);
});

Deno.test("the trace can say how much was dropped, and only when something was", () => {
  const dropped = (text: string, isLoad: boolean) => {
    const line = new OpeningLine(true, () => {});
    if (text) line.push(text);
    line.tool(isLoad);
    line.tool(isLoad);
    return line.dropped;
  };
  assertEquals(dropped("I'll load it.\n", true), 13);
  assertEquals(dropped("", true), 0);
  assertEquals(dropped("Let me check your bench.", false), 0);
  // Long enough to be a real reply: already shown, so nothing is dropped.
  assertEquals(dropped("x".repeat(300), true), 0);
});

Deno.test("a real reply starts to show before it ends, with nothing lost", () => {
  const reply = `${"Your squat is up again. ".repeat(20)}\n\nBench is flat.`;
  const r = seen(true, reply, "end");
  assertEquals(r.all, reply);
  assert(r.before.length > 300);
  assertEquals(seen(true, "Two things.\nFirst, protein.", "end").all, "Two things.\nFirst, protein.");
});

Deno.test("the ready-made food numbers come with this mode only, and need no load", () => {
  const ctx = { userContext: {}, mode: "chat" as const, leanContext: true };
  const on = buildSystemPrompt({ ...ctx, onDemand: true });
  const tool = on.tools.find((t) => t.name === "coach_get_food_days");
  assert(tool && !tool.defer_loading);
  assert(!buildSystemPrompt(ctx).tools.some((t) => t.name === "coach_get_food_days"));
});
