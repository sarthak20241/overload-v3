// Run with: deno test --allow-all lib/foodBoxRow.test.ts
//
// The food box row had up to five icons (search, camera, mode, mic, send).
// Now: the camera on the left, and ONE round button on the right that is the
// mic while the box is empty and the send arrow once there is text.

import { assertEquals } from "jsr:@std/assert@1";
import { busyNotice, roundSlot } from "./foodBoxRow.ts";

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

// ── what the mic tells the screen ───────────────────────────────────────────

Deno.test("mic busy notice: told only when busy flips", () => {
  assertEquals(busyNotice("idle", "starting", true), true);
  assertEquals(busyNotice("starting", "recording", true), null);
  assertEquals(busyNotice("recording", "sending", true), null);
  assertEquals(busyNotice("sending", "idle", true), false);
  assertEquals(busyNotice("idle", "idle", true), null);
});

Deno.test("mic busy notice: a mic that is gone from the screen tells nothing", () => {
  // Typed while the permission check ran: the mic was swapped for send, and
  // its late 'starting' must not leave the box stuck on a mic with no send.
  assertEquals(busyNotice("idle", "starting", false), null);
  assertEquals(busyNotice("starting", "idle", false), null);
});
