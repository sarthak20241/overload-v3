// deno test --allow-all supabase/functions/ai-coach/foodBarCoach.test.ts
import { assert, assertEquals, assertFalse } from "jsr:@std/assert@1";
import { type CoachPrompt, type CoachRun, type FoodBarCoachDeps, foodBoxNote, makeFoodBarCoach, asTyped, plainAnswer, todayLine } from "./foodBarCoach.ts";
import { ASK_COACH, asksBesideFood, COACH_FAILED_REPLY, type FoodBarCoach } from "./askCoach.ts";
import { configureFoodBar, replyToFoodBarChat, resolveFoodBarOutcome } from "./foodBar.ts";
import { type FoodAgentDeps, runFoodAgent } from "./foodAgent.ts";

// deno-lint-ignore no-explicit-any
type Json = any;
const text = (t: string) => ({ type: "text", text: t });
const use = (name: string, input: Json = {}, id = name) => ({ type: "tool_use", id, name, input });
const ok = (...content: Json[]) => ({ ok: true as const, data: { content, usage: { input_tokens: 10, output_tokens: 5 } } });

function coachWith(replies: Json[], over: Partial<FoodBarCoachDeps> = {}) {
  const log = { bodies: [] as Json[], tools: [] as string[], prompts: 0, refusals: 0, runs: [] as CoachRun[] };
  const prompt: CoachPrompt = { system: [{ type: "text", text: "CHAT" }], tools: [{ name: "coach_list_logged_meals" }], packs: null, held: null };
  const coach = makeFoodBarCoach({
    refuse: () => { log.refusals++; return Promise.resolve(null); },
    prompt: () => { log.prompts++; return Promise.resolve(prompt); },
    callModel: (b) => { log.bodies.push(structuredClone(b)); return Promise.resolve(replies[log.bodies.length - 1] ?? ok(text("done"))); },
    runTool: (n) => { log.tools.push(n); return Promise.resolve({ rows: 1 }); },
    settings: { model: "sonnet", max_tokens: 100 },
    canShowCards: true, canCreate: true, recentTurns: [], card: [],
    today: () => Promise.resolve({ date: "2026-12-19", kcal: 775, protein_g: 60, kcalGoal: 1775, proteinGoal: 110 }),
    onDone: (r) => { log.runs.push(r); },
    ...over,
  });
  return { coach, log };
}

Deno.test("what is left today is worked out in code", () => {
  assertEquals(todayLine({ date: "2026-12-19", kcal: 775, protein_g: 60, kcalGoal: 1775, proteinGoal: 110 }),
    "(From the app, today 2026-12-19: 775 of 1,775 kcal eaten, 1,000 left; protein 60 of 110 g eaten, 50 left.)");
  assert(todayLine({ date: null, kcal: 2000, protein_g: 0, kcalGoal: 1775, proteinGoal: null })!.includes("225 over; protein 0 g eaten, no goal set"));
  assertEquals(todayLine(null), null);
});

Deno.test("the question gets today's numbers, and the box note comes after the chat's own blocks", async () => {
  const { coach, log } = coachWith([ok(text("Yes, 1,000 kcal left."))]);
  assertEquals(await coach({ question: "so I have 1000 calories left for today?", whole: true }), { text: "Yes, 1,000 kcal left.", card: null });
  assertEquals(log.bodies[0].system[0].text, "CHAT");
  assert(log.bodies[0].system[1].text.startsWith("<food_box>"));
  assert(log.bodies[0].messages[0].content.includes("1,000 left"));
});

Deno.test("the day the app took out of the message reaches the coach", async () => {
  const typed = { text: "Move today’s workout to tomorrow", sent: "Move today’s workout to" };
  const { coach, log } = coachWith([], { typed });
  await coach({ question: typed.sent, whole: true });
  assert(JSON.stringify(log.bodies[0].messages).includes("workout to tomorrow"));
  assert(asTyped("move the session?", typed).includes("to tomorrow"));
  assertEquals(asTyped("q", null), "q");
  assertEquals(asTyped("q", { text: "q", sent: "q" }), "q");
});

Deno.test("nothing is read before the call, and only once however often it is asked", async () => {
  const { coach, log } = coachWith([]);
  assertEquals([log.prompts, log.refusals], [0, 0]);
  await coach({ question: "a", whole: false });
  await coach({ question: "b", whole: true });
  assertEquals([log.prompts, log.refusals], [1, 1]);
});

Deno.test("refused: the line is the answer, with no context read and no model call", async () => {
  const { coach, log } = coachWith([], { refuse: () => Promise.resolve("Enough for today.") });
  assertEquals((await coach({ question: "a", whole: true }))?.text, "Enough for today.");
  assertEquals([log.prompts, log.bodies.length, log.runs[0].turns], [0, 0, 0]);
});

Deno.test("reads run, and their results go back to the model", async () => {
  const { coach, log } = coachWith([ok(use("coach_list_logged_meals")), ok(text("Legs today."))]);
  assertEquals((await coach({ question: "what do I train", whole: true }))?.text, "Legs today.");
  assertEquals(log.tools, ["coach_list_logged_meals"]);
  assertEquals(log.bodies[1].messages.at(-1).content[0].type, "tool_result");
});

Deno.test("a change is a card and is never run", async () => {
  const { coach, log } = coachWith([ok(text("This moves legs to tomorrow."), use("change_schedule", { days: [] }))]);
  assertEquals(await coach({ question: "move today to tomorrow", whole: true }),
    { text: "This moves legs to tomorrow.", card: { name: "change_schedule", input: { days: [] } } });
  assertEquals(log.tools, []);
});

Deno.test("no card where it cannot be shown: an old app, or food in the same message", async () => {
  for (const [over, whole] of [[{ canShowCards: false }, true], [{}, false]] as const) {
    const { coach, log } = coachWith([ok(use("propose_targets", { calories: 1800 })), ok(text("Ask me in chat."))], over);
    assertEquals(await coach({ question: "set 1800", whole }), { text: "Ask me in chat.", card: null });
    assert(log.bodies[1].messages.at(-1).content[0].is_error);
  }
  const { coach } = coachWith([ok(use("create_custom_food", { name: "Shake" }))], { canShowCards: false });
  assertEquals((await coach({ question: "save my shake", whole: true }))?.card?.name, "create_custom_food");
  assert(foodBoxNote({ canShowCards: false, canCreate: false }, true).includes("Drona's chat"));
});

Deno.test("a failed call or a thrown read is null, never a throw", async () => {
  assertEquals(await coachWith([{ ok: false, status: 500, body: "x" }]).coach({ question: "a", whole: true }), null);
  assertEquals(await coachWith([], { prompt: () => Promise.reject(new Error("db")) }).coach({ question: "a", whole: true }), null);
  const loop = coachWith(Array.from({ length: 9 }, () => ok(use("coach_list_logged_meals"))));
  assertEquals(await loop.coach({ question: "a", whole: true }), null);
  assertEquals(loop.log.bodies.length, 6);
  assertEquals(loop.log.bodies.map((b) => b.tool_choice?.type ?? null), [null, null, null, null, null, "none"]);
});

Deno.test("plain words only, and no claim of a change that did not happen", () => {
  assertEquals(plainAnswer("**1,000** kcal left [1].\n```stats\n{}\n```\n- Eat well — now"), "1,000 kcal left.\n\nEat well, now");
  assertEquals(plainAnswer("I've updated your target. It needs your tap."), "It needs your tap.");
  assertEquals(plainAnswer("You have logged 775 kcal today."), "You have logged 775 kcal today.");
  assert(plainAnswer("Word word. ".repeat(200)).length <= 900);
});

// ── Who calls it ────────────────────────────────────────────────────────────

function box(replies: Json[]) {
  const bodies: Json[] = [];
  configureFoodBar({
    intentMode: "on", anthropicApiKey: "k", parseModel: "haiku", agentModel: "sonnet", jev: null,
    callAnthropic: (b: Json) => { bodies.push(structuredClone(b)); return Promise.resolve(replies[bodies.length - 1]); },
  });
  return bodies;
}
const fake = (a: Awaited<ReturnType<FoodBarCoach>>) => {
  const asks: Json[] = [];
  return { asks, coach: ((q) => { asks.push(q); return Promise.resolve(a); }) as FoodBarCoach };
};

Deno.test("the short reply hands over the user's own words", async () => {
  box([ok(text("Let me check."), use(ASK_COACH, { question: "calories?" }))]);
  const f = fake({ text: "1,000 left.", card: { name: "propose_targets", input: {} } });
  const r = await replyToFoodBarChat("so I have 1000 calories left for today?", true, null, [], undefined, f.coach);
  assertEquals([r.reply, r.coach, r.card?.name], ["1,000 left.", true, "propose_targets"]);
  assertEquals(f.asks, [{ question: "so I have 1000 calories left for today?", whole: true }]);
});

Deno.test("a greeting never reaches the coach, and a failed coach says so", async () => {
  box([ok(text("Morning!"))]);
  const f = fake(null);
  assertEquals((await replyToFoodBarChat("good morning", true, null, [], undefined, f.coach)).reply, "Morning!");
  assertEquals(f.asks.length, 0);
  box([ok(use(ASK_COACH))]);
  assertEquals((await replyToFoodBarChat("my plan?", true, null, [], undefined, f.coach)).reply, COACH_FAILED_REPLY);
});

Deno.test("no coach: no tool and the old prompt", async () => {
  const bodies = box([ok(text("Hi"))]);
  await replyToFoodBarChat("hi", true);
  assertFalse("tools" in bodies[0]);
  assertFalse(bodies[0].system.includes(ASK_COACH));
});

Deno.test("a plain food log makes no extra model call", async () => {
  const bodies = box([]);
  const f = fake(null);
  const o = await resolveFoodBarOutcome({
    result: { parsed: { items: [{}] }, declined: null } as Json,
    intentP: Promise.resolve({ intent: "log", confidence: 0.9, source: "jev" } as Json),
    supportsCreate: true, text: "2 eggs", mealHint: null, coach: f.coach,
  });
  assertEquals([o.action, bodies.length, f.asks.length], ["log", 0, 0]);
});

Deno.test("food and a question in Quick: the meal stays, its line answers", async () => {
  box([]);
  const f = fake({ text: "About 856 kcal left after the eggs.", card: null });
  const result = { parsed: { items: [{ food_name: "Egg", kcal: 144, protein_g: 12 }], drona_line: "Eggs." }, declined: null } as Json;
  const o = await resolveFoodBarOutcome({
    result, intentP: Promise.resolve({ intent: "log", confidence: 0.9, source: "jev" } as Json),
    supportsCreate: true, text: "2 eggs, how many calories left?", mealHint: null, coach: f.coach,
  });
  assertEquals([o.action, result.parsed.items.length, result.parsed.drona_line], ["log", 1, "About 856 kcal left after the eggs."]);
  assertEquals(f.asks[0].whole, false);
  for (const t of ["I weigh 78.2 now, log it. ate 3 idli", "I weigh 78 kg today, had 2 eggs", "had a pizza, am I over?", "2 eggs, what should I train today?", "post gym shake, how much protein left?", "had dal, did I hit my macros?", "2 samosas, did that put me over?", "had idli, move today’s workout to friday", "chicken rice, and move today's workout to friday"]) assert(asksBesideFood(t), t);
  for (const t of ["I weighed the rice, 150g cooked", "I weighed 150g cooked rice", "my weight watchers bar", "post gym shake, how much protein?", "pre-workout scoop, how many calories?", "how many calories in my meal plan bar?", "had a planned snack, how many macros?", "how much protein in a workout shake?", "my weight gain shake, 1 scoop", "2 rotis, dal and a planned snack", "100g target brand granola", "enough dal for one bowl", "had rice over dal, how much is that?", "I weighed about 80 g oats", "I weighed it, 80g oats", "change my dal to 2 bowls", "2 eggs and toast", "poha, not sure how much", "half a left over pizza", "is dal makhani 300 kcal?", "2 rotis, how many calories?", "gym shake, 1 scoop whey", "how much protein in 100g tofu?", "paneer tikka 200g?"]) assertFalse(asksBesideFood(t), t);
});

function agent(replies: Json[], coach: FoodBarCoach | undefined, input: Json = {}, over: Json = {}) {
  const bodies: Json[] = [];
  const deps = {
    model: "sonnet", coach,
    callModel: (b: Json) => { bodies.push(structuredClone(b)); return Promise.resolve(replies[bodies.length - 1]); },
    readDiary: () => Promise.resolve([]), savedMeals: () => Promise.resolve([]),
    parseFood: () => Promise.resolve({
      parsed: { meal_type: "snack", items: [{ food_name: "Egg", quantity: 1, serving_label: "egg", grams: 50, kcal: 72, protein_g: 6, carb_g: 0, fat_g: 5 }], drona_line: "Egg.", corrects_previous: false },
      declined: null, usage: {}, tool_calls: [], steps: [], iterations: 1,
    }),
    ...over,
  } as unknown as FoodAgentDeps;
  return { bodies, run: runFoodAgent({ text: "add an egg, and how many calories left?", defaultMeal: "snack", ...input }, deps) };
}

Deno.test("agent: a message only for the app ends with the coach's answer", async () => {
  const f = fake({ text: "Legs.", card: null });
  const a = agent([ok(use(ASK_COACH, { question: "q", whole_message: true }))], f.coach, { text: "what do I train today?" });
  const o = await a.run;
  assertEquals([o.kind, (o as Json).text, (o as Json).coach], ["reply", "Legs.", true]);
  assertEquals(f.asks, [{ question: "what do I train today?", whole: true }]);
});

for (const later of [false, true]) {
  Deno.test(`agent: food and a question in one message does both (later ${later})`, async () => {
    const f = fake({ text: "1,000 kcal left.", card: null });
    const log = use("log_food", { text: "an egg", summary: "Egg. 1,000 kcal left before it." });
    const a = agent([ok(use(ASK_COACH, { question: "calories left?", whole_message: true }), log), ok(log)], f.coach, { later });
    const o = await a.run;
    assertEquals(o.kind, "log");
    assertEquals(f.asks, [{ question: "calories left?", whole: false }]);
    assert(JSON.stringify(a.bodies[1].messages).includes("1,000 kcal left."));
  });
}

Deno.test("agent: food still open on the last turn is not lost to the answer", async () => {
  const ask = ok(use(ASK_COACH, { question: "calories left?", whole_message: false }));
  const f = fake({ text: "1,000 kcal left.", card: null });
  const o = await agent(Array(6).fill(ask), f.coach, { later: true }).run as Json;
  assertEquals([o.kind, o.answered, o.result.parsed.items.length, o.result.parsed.drona_line], ["log", true, 1, "1,000 kcal left."]);
  assertEquals(f.asks.at(-1).whole, false);
  // Beside a card: the answer, no change card, and the truth about the meal card.
  const g = fake({ text: "1,000 kcal left.", card: null });
  const card = [{ food_name: "Dal", quantity: 1, serving_label: "bowl", grams: 200, kcal: 200, protein_g: 10, carb_g: 30, fat_g: 4 }];
  const r = await agent(Array(6).fill(ask), g.coach, { later: true, card }).run as Json;
  assertEquals([r.kind, r.text, g.asks.at(-1).whole], ["reply", "1,000 kcal left. The meal card is as it was.", false]);
});

Deno.test("agent: foods parsed earlier are kept when the whole message finds none", async () => {
  const ask = ok(use(ASK_COACH, { question: "calories left?", whole_message: false }));
  const food = (t: string) => ok(use("parse_food", { text: t }));
  const item = (n: string) => ({ food_name: n, quantity: 1, serving_label: "x", grams: 50, kcal: 72, protein_g: 6, carb_g: 0, fat_g: 5 });
  for (const whole of ["none", "throws"]) {
    const f = fake({ text: "1,000 kcal left.", card: null });
    const o = await agent([food("egg"), food("toast"), ask, ask, ask, ask], f.coach, { later: true }, {
      parseFood: (t: string) => {
        if (t !== "egg" && t !== "toast" && whole === "throws") return Promise.reject(new Error("down"));
        const items = t === "egg" || t === "toast" ? [item(t)] : [];
        return Promise.resolve({ parsed: items.length ? { meal_type: "snack", items, drona_line: "", corrects_previous: false } : null, declined: null, usage: {}, tool_calls: [], steps: [], iterations: 1 });
      },
    }).run as Json;
    assertEquals([o.kind, o.result?.parsed.items.map((i: Json) => i.food_name)], ["log", ["egg", "toast"]]);
  }
});

Deno.test("out of diary reads with no answer written: the coach answers", async () => {
  const read = ok(use("coach_list_logged_meals"));
  box(Array(6).fill(read));
  const f = fake({ text: "You ate 775 kcal.", card: null });
  const r = await replyToFoodBarChat("what did I eat?", true, () => Promise.resolve([]) as Json, [], undefined, f.coach);
  assertEquals([r.reply, f.asks.length], ["You ate 775 kcal.", 1]);
});

Deno.test("a tool called before its rules are loaded does not run in that turn", async () => {
  const packs = { change_days: { tools: ["change_schedule", "coach_query_sql"], rules: ["RULES"] } } as Json;
  const { coach, log } = coachWith([ok(use("change_schedule"), use("coach_query_sql")), ok(text("Done reading."))], {
    prompt: () => Promise.resolve({ system: [], tools: [], packs, held: null }),
  });
  await coach({ question: "move it", whole: true });
  assertEquals(log.tools, []);
  const results = log.bodies[1].messages.at(-1).content.filter((c: Json) => c.type === "tool_result");
  assertEquals(results.map((c: Json) => c.tool_use_id), ["change_schedule", "coach_query_sql"]);
});

Deno.test("a fact the database refused is not called saved", async () => {
  for (const [saved, said] of [[true, true], [false, false]]) {
    const { coach } = coachWith([ok(use("remember_fact")), ok(text("I've saved that preference."))], { runTool: () => Promise.resolve({ saved }) });
    assertEquals((await coach({ question: "q", whole: true }))!.text.includes("saved"), said);
  }
});

Deno.test("agent: no coach, no tool and no rule", async () => {
  const a = agent([ok(use("reply", { text: "Hi" }))], undefined);
  await a.run;
  assertFalse(JSON.stringify(a.bodies[0]).includes(ASK_COACH));
});

Deno.test("agent: the coach rule comes before the food rules, never last", async () => {
  for (const later of [false, true]) {
    const a = agent([ok(use("reply", { text: "Hi" }))], fake({ text: "", card: null }).coach, { later });
    await a.run;
    const sys = JSON.stringify(a.bodies[0].system);
    const note = sys.indexOf("call ask_coach"), food = sys.indexOf("You are Coach Drona inside the food logging box");
    assert(note >= 0 && note < food, `later=${later}: note at ${note}, food rules at ${food}`);
  }
});
