import { assertEquals } from "jsr:@std/assert@1";
import { coachTopicContext, insightTopic, todayEditTopic } from "../../../lib/coachTopic.ts";
import { inputOf, saveUserInput } from "./userInputs.ts";

const msg = (role: string, content: unknown) => ({ role, content });

Deno.test("a chat message is the last thing they typed, with its mode", () => {
  const messages = [msg("user", "hi"), msg("assistant", "Hey."), msg("user", "  no legs this week ")];
  assertEquals(inputOf({ messages }), { place: "chat", words: "no legs this week" });
  assertEquals(inputOf({ mode: "refine_plan", messages })?.place, "refine_plan");
  assertEquals(inputOf({ force_tool: "generate_workout", messages })?.place, "generate_workout");
});

Deno.test("the change today box gives their words; a chat opened from a card gives none", () => {
  const box = coachTopicContext(todayEditTopic({ name: "Legs", exerciseCount: 6 }, "my knee hurts"));
  assertEquals(inputOf({ opened_by_app: true, messages: [msg("user", box)] }), { place: "change_today", words: "my knee hurts" });
  const card = coachTopicContext(insightTopic({ title: "Back is behind", body: "Two weeks.", coachPrompt: "Fix it?" }));
  assertEquals(inputOf({ opened_by_app: true, messages: [msg("user", card)] }), null);
});

Deno.test("food, a photo with no words, files in chat and a visitor's change", () => {
  assertEquals(inputOf({ mode: "parse_meal", text: "2 eggs" }), { place: "food", words: "2 eggs" });
  assertEquals(inputOf({ mode: "parse_meal", images: [{}] }), { place: "food", words: "[1 file]" });
  assertEquals(inputOf({ attachments: [{}, {}], messages: [msg("user", "my scan")] }), { place: "chat", words: "[2 files] my scan" });
  assertEquals(inputOf({ mode: "onboarding_edit", change: "no running" }), { place: "onboarding_edit", words: "no running" });
});

Deno.test("a broken body says nothing and never throws", () => {
  for (const b of [null, undefined, 3, {}, { messages: "x" }, { messages: [null] }, { messages: [msg("user", [1])] }, { mode: "parse_meal" }]) {
    assertEquals(inputOf(b), null);
  }
});

Deno.test("a failed save is tried again, and never throws", async () => {
  const run = async (answers: Array<"ok" | "error" | "throw">) => {
    const rows: unknown[] = [];
    let n = 0;
    const db = { from: () => ({ upsert: (row: unknown) => {
      const a = answers[n++];
      if (a === "throw") throw new Error("down");
      if (a === "ok") rows.push(row);
      return Promise.resolve({ error: a === "error" ? { message: "no" } : null });
    } }) };
    const saved = await saveUserInput(db, { traceId: "t1", userId: "u1", input: { place: "chat", words: "hi there" } });
    return { saved, rows };
  };
  const row = { trace_id: "t1", user_id: "u1", place: "chat", words: "hi there" };
  assertEquals(await run(["ok"]), { saved: true, rows: [row] });
  assertEquals(await run(["throw", "ok"]), { saved: true, rows: [row] });
  assertEquals(await run(["error", "throw"]), { saved: false, rows: [] });
});

// The handler cannot run in a test (it needs the network), so its order is
// read from the source: the words are kept before anything can refuse them.
Deno.test("the handler keeps the words before the food branch, the access gate and the limits", async () => {
  const src = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  const kept = src.indexOf("keepAlive(saveUserInput(admin, { traceId: trace.id, userId, input: said }))");
  assertEquals(kept > 0, true);
  for (const later of ['if ((body as Record<string, unknown>).mode === "parse_meal") {', '"get_coach_access_status",\n    );', '.rpc("try_reserve_ai_coach_slot"']) {
    const at = src.indexOf(later, kept);
    assertEquals(at > kept, true, later);
  }
  assertEquals(src.indexOf('place: "onboarding_edit", words: change') < src.indexOf('admin.rpc("reserve_anon_edit_slot"'), true);
});

Deno.test("a chat name we do not know counts as chat", () => {
  const messages = [{ role: "user", content: "hi" }];
  assertEquals(inputOf({ mode: "x; drop", messages }), { place: "chat", words: "hi" });
  assertEquals(inputOf({ mode: "change_today", messages })?.words, "hi");
  assertEquals(inputOf({ mode: "refine_plan", messages })?.place, "refine_plan");
});
