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
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "new" }), "feed");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "new" }), "feed");
  assertEquals(readAloudStep(st, { ...base, loading: false, lastId: "new" }), "feed");
});

Deno.test("read-aloud: turning it on mid-reply leaves that reply; the next is read", () => {
  const st = readAloudStart();
  readAloudTurnedOn(st, "streaming");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "streaming" }), "none");
  assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "next" }), "feed");
});

Deno.test("read-aloud: off, or not Drona's turn, reads nothing", () => {
  const st = readAloudStart();
  assertEquals(readAloudStep(st, { ...base, on: false, loading: true, lastId: "a" }), "none");
  assertEquals(readAloudStep(st, { ...base, lastRole: "user", loading: true, lastId: "u" }), "none");
});

Deno.test("read-aloud: Stop, an error or the mic silences the reply once, not on every update", () => {
  for (const cut of [{ stopped: true }, { failed: true, loading: false }, { micActive: true }]) {
    const st = readAloudStart();
    assertEquals(readAloudStep(st, { ...base, loading: true, lastId: "r" }), "feed");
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
