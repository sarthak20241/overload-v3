// Run: deno test --allow-all lib/cameraGate.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { createCameraGate } from "./cameraGate.ts";

const running = (needsStart = true) => {
  const g = createCameraGate(needsStart);
  g.setActive(true); g.configured(); g.started();
  return g;
};

Deno.test("connected but not started is not ready on iPhone", () => {
  const g = createCameraGate(true);
  g.setActive(true); g.configured();
  assertEquals(g.isReady(), false);
  g.started();
  assertEquals(g.isReady(), true);
});

Deno.test("Android is ready once connected: it may never say started", () => {
  const g = createCameraGate(false);
  g.setActive(true);
  assertEquals(g.isReady(), false);
  g.configured();
  assertEquals(g.isReady(), true);
});

Deno.test("the second angle: a new camera view starts from nothing", async () => {
  const g = running();
  g.reset();
  g.setActive(true);
  assertEquals(g.isReady(), false);
  const tap = g.whenReady(1000);
  g.configured(); g.started();
  assertEquals(await tap, true);
});

Deno.test("a tap gives up when the camera never runs", async () => {
  const g = createCameraGate(true);
  g.setActive(true); g.configured();
  assertEquals(await g.whenReady(20), false);
});

Deno.test("background and back: only a new start counts", () => {
  const g = running();
  g.setActive(false);
  g.setActive(true);
  assertEquals(g.isReady(), false);
  g.stopped(); g.started();
  assertEquals(g.isReady(), true);
});

Deno.test("an interruption closes it, its end or a new start opens it", () => {
  const g = running();
  g.interrupted(true);
  assertEquals(g.isReady(), false);
  g.interrupted(false);
  assertEquals(g.isReady(), true);
  g.interrupted(true); g.stopped(); g.started();
  assertEquals(g.isReady(), true);
});

Deno.test("another lens: closed until it is connected, with no new start", () => {
  const g = running();
  g.reconnecting();
  assertEquals(g.isReady(), false);
  g.configured();
  assertEquals(g.isReady(), true);
});
