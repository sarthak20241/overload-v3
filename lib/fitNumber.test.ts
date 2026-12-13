import { assert, assertEquals } from "jsr:@std/assert";
import { fitNumber } from "./fitNumber.ts";

Deno.test("a short number keeps its size", () => {
  assertEquals(fitNumber("60", 60, 20), 20);
  assertEquals(fitNumber("", 60, 20), 20);
});

Deno.test("no box measured yet: the normal size", () => {
  assertEquals(fitNumber("132.3", 0, 20), 20);
});

Deno.test("five characters shrink to fit beside - and +, more so with big text", () => {
  const normal = fitNumber("126.8", 50, 20);
  const big = fitNumber("126.8", 50, 20, 1.35);
  assert(normal < 20 && big < normal, `${normal} ${big}`);
  // 4 digits and a point, drawn at the phone's text size, stay inside the box.
  assert(big * 1.35 * (4 * 0.68 + 0.36) <= 50);
});

Deno.test("never too small to read", () => {
  assertEquals(fitNumber("123456.78", 20, 20, 2), 11);
});
