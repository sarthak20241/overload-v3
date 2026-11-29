// Read-aloud in Drona AI chat: which reply is read, with no phone.
//
//   deno test --allow-all lib/readAloud.test.ts
//
// Only a reply that arrives while the user is there is read, and it is read
// as it streams. A reply already on screen (chat opened, history loaded,
// read-aloud just turned on) is never read.

import { assertEquals } from "jsr:@std/assert@1";
import { readAloudStart, readAloudStep, readAloudTurnedOn } from "./readAloud.ts";

const base = { on: true, lastRole: "assistant", failed: false, micActive: false, stopped: false };

Deno.test("read-aloud: the reply on screen when the chat opens is not read", () => {
  const st = readAloudStart();
  assertEquals(readAloudStep(st, { ...base, loading: false, lastId: "old" }), "none");
});

Deno.test("read-aloud: a new reply is read as it streams, and once more when done", () => {
  const st = readAloudStart();
  readAloudStep(st, { ...base, loading: false, lastId: "old" });
  // A new reply starts clean: the voice is reset, then fed.
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "new" }), "restart");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "new" }), "feed");
  assertEquals(readAloudStep(st, { ...base, loading: false, lastId: "new" }), "feed");
});

Deno.test("read-aloud: turning it on mid-reply leaves that reply; the next is read", () => {
  const st = readAloudStart();
  readAloudTurnedOn(st, "streaming");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "streaming" }), "none");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "next" }), "restart");
});

Deno.test("read-aloud: a new question while Drona still talks stops the old voice and starts the new reply clean", () => {
  const st = readAloudStart();
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "first" }), "restart");
  assertEquals(readAloudStep(st, { ...base, loading: false, lastId: "first" }), "feed");
  // The user asks again: their own message is last while Drona's voice plays.
  assertEquals(readAloudStep(st, { ...base, lastRole: "user", loading: true, lastId: "q2" }), "reset");
  assertEquals(readAloudStep(st, { ...base, lastRole: "user", loading: true, lastId: "q2" }), "none", "once");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "second" }), "restart");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "second" }), "feed");
});

Deno.test("read-aloud: off, or not Drona's turn, reads nothing", () => {
  const st = readAloudStart();
  assertEquals(readAloudStep(st, { ...base, on: false, loading: true, lastId: "a" }), "none");
  assertEquals(readAloudStep(st, { ...base, lastRole: "user", loading: true, lastId: "u" }), "none");
});

Deno.test("read-aloud: Stop, an error or the mic silences the reply once, not on every update", () => {
  for (const cut of [{ stopped: true }, { failed: true, loading: false }, { micActive: true }]) {
    const st = readAloudStart();
    assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "r" }), "restart");
    const input = { ...base, loading: true, lastId: "r", ...cut };
    assertEquals(readAloudStep(st, input), "reset", JSON.stringify(cut));
    assertEquals(readAloudStep(st, input), "none", "reset once per reply");
    // And it stays silent even when the cause clears.
    assertEquals(readAloudStep(st, { ...base, loading: false, lastId: "r" }), "none");
  }
});

Deno.test("read-aloud: a reply that starts while the mic records is never read", () => {
  const st = readAloudStart();
  assertEquals(readAloudStep(st, { ...base, micActive: true, loading: true, lastId: "r" }), "reset");
  assertEquals(readAloudStep(st, { ...base, loading: false, lastId: "r" }), "none");
});
