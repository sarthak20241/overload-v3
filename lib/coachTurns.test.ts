// Run with: deno test --allow-all lib/coachTurns.test.ts
//
// A reply that was only a card has no words. It is kept in the chat now
// (lib/chatCards), so it must never go to the model: an empty turn is refused
// and every later message in that chat would fail.

import { assertEquals } from "jsr:@std/assert@1";
import { sentTurns } from "./coachTurns.ts";

Deno.test("a reply with no words (a card only) is not sent", () => {
  const out = sentTurns([
    { id: "u1", role: "user", content: "move today to pull" },
    { id: "a1", role: "assistant", content: "" },
    { id: "u2", role: "user", content: "thanks, and tomorrow?" },
  ], { maxTurns: 20 });
  assertEquals(out, [
    { role: "user", content: "move today to pull" },
    { role: "user", content: "thanks, and tomorrow?" },
  ]);
});

Deno.test("a reply of spaces only is not sent either; real turns are untouched", () => {
  const out = sentTurns([
    { id: "u1", role: "user", content: "hi" },
    { id: "a1", role: "assistant", content: "  \n" },
    { id: "a2", role: "assistant", content: "Hello." },
    { id: "u2", role: "user", content: "ok" },
  ], { maxTurns: 20 });
  assertEquals(out.map((t) => t.content), ["hi", "Hello.", "ok"]);
});
