// Run with: deno test --allow-all lib/foodBoxRow.test.ts
//
// The food box row had up to five icons (search, camera, mode, mic, send).
// Now: the camera on the left, and ONE round button on the right that is the
// mic while the box is empty and the send arrow once there is text.

import { assertEquals } from "jsr:@std/assert@1";
import { roundSlot } from "./foodBoxRow.ts";

const base = { hasText: false, micAvailable: true, micBusy: false };

Deno.test("empty box: the round button is the mic", () => {
  assertEquals(roundSlot(base), "mic");
});

Deno.test("text in the box: the same button sends", () => {
  assertEquals(roundSlot({ ...base, hasText: true }), "send");
});

Deno.test("no mic on this build or plan: always send, as before voice", () => {
  assertEquals(roundSlot({ ...base, micAvailable: false }), "send");
  assertEquals(roundSlot({ ...base, micAvailable: false, hasText: true }), "send");
});

Deno.test("a clip in progress keeps the mic, so typing never cuts a recording", () => {
  // Starting, recording or writing out: the mic stays until it is done.
  assertEquals(roundSlot({ ...base, micBusy: true, hasText: true }), "mic");
  assertEquals(roundSlot({ ...base, micBusy: true }), "mic");
});

Deno.test("a busy flag with no mic is ignored", () => {
  assertEquals(roundSlot({ hasText: true, micAvailable: false, micBusy: true }), "send");
});
