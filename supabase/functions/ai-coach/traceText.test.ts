// coach_traces keeps the whole user message and the whole reply, not only the
// 200-character previews (migration 20261202100000_coach_traces_full_text).
import { assertEquals } from "jsr:@std/assert@1";
import { coachTopicContext, insightTopic, todayEditTopic } from "../../../lib/coachTopic.ts";
import { boxWords, FULL_TEXT_MAX_CHARS, PREVIEW_MAX_CHARS, setTraceResponse, setTraceUserMessage } from "./traceText.ts";

type T = {
  last_user_message_preview: string | null;
  response_preview: string | null;
  user_message?: string | null;
  response_text?: string | null;
};
const blank = (): T => ({ last_user_message_preview: null, response_preview: null });

Deno.test("a long user message keeps every letter beside its preview", () => {
  const t = blank();
  const said = "I ate ".repeat(150); // 900 letters
  setTraceUserMessage(t, said);
  assertEquals(t.user_message, said);
  assertEquals(t.last_user_message_preview, said.slice(0, PREVIEW_MAX_CHARS));
});

Deno.test("a long reply keeps every letter beside its preview", () => {
  const t = blank();
  const reply = "Drona says hi. ".repeat(100); // 1500 letters
  setTraceResponse(t, reply);
  assertEquals(t.response_text, reply);
  assertEquals(t.response_preview, reply.slice(0, PREVIEW_MAX_CHARS));
});

Deno.test("no text clears both fields", () => {
  const t = blank();
  setTraceUserMessage(t, "x");
  setTraceUserMessage(t, null);
  setTraceResponse(t, undefined);
  assertEquals([t.user_message, t.last_user_message_preview, t.response_text, t.response_preview], [null, null, null, null]);
});

Deno.test("a runaway text stops at the safety cap", () => {
  const t = blank();
  setTraceResponse(t, "a".repeat(FULL_TEXT_MAX_CHARS + 50));
  assertEquals(t.response_text?.length, FULL_TEXT_MAX_CHARS);
});

Deno.test("the change today box: what they typed is theirs, the rest of the hidden turn is not", () => {
  const box = (typed: string) => boxWords(coachTopicContext(todayEditTopic({ name: "Legs", exerciseCount: 6 }, typed)));
  assertEquals(box('my knee hurts, no "squats" today'), "my knee hurts, no 'squats' today");
  assertEquals(box("   "), null);
  const card = insightTopic({ title: "Back is behind", body: "Two weeks with no rows.", coachPrompt: "Want to fix it?" });
  assertEquals(boxWords(coachTopicContext(card)), null);
  assertEquals(boxWords(undefined), null);
});
