// Run: deno test --allow-all --unstable-sloppy-imports lib/progressAsk.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { asked, type Asks, photoAsk, photoAskWords, PRIVATE_LINE, weighInAsk } from "./progressAsk.ts";
import { FULL_FRAME, type ProgressPhoto } from "./progressPhotos.ts";

const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
const photo = (id: string, day: string, added = day): ProgressPhoto =>
  ({ id, day, pose: "front", weightKg: null, width: 3, height: 4, frame: FULL_FRAME, addedAt: at(added), editedAt: at(added) });
const plan = { id: "p1", startDate: "2026-12-20" };

Deno.test("a new plan asks for the before photo, once", () => {
  const f = { photos: [], asks: {} as Asks, today: "2026-12-21" };
  assertEquals(photoAsk({ ...f, program: plan }), "goal");
  const asks = asked("goal", f, "p1");
  assertEquals(photoAsk({ ...f, asks, program: plan }), null);
  const next = { id: "p2", startDate: "2027-01-04" };
  assertEquals(photoAsk({ ...f, asks, today: "2027-01-03", program: next }), null, "never twice in two weeks");
  assertEquals(photoAsk({ ...f, asks, today: "2027-01-04", program: next }), "goal", "the next plan asks again");
});

Deno.test("everyone with no photo is asked, also with an old plan or none, and only once", () => {
  const f = { photos: [], asks: {} as Asks, today: "2027-03-03" };
  assertEquals(photoAsk({ ...f, program: plan }), "goal");
  assertEquals(photoAsk({ ...f, program: null }), "goal");
  const asks = asked("goal", f);
  assertEquals(photoAsk({ ...f, asks, program: null }), null);
  assertEquals(photoAsk({ ...f, asks, today: "2028-01-01", program: null }), null);
  assertEquals(photoAsk({ ...f, asks, today: "2028-01-01", program: plan }), null, "nor later for the old plan");
  assertEquals(photoAsk({ ...f, asks: { weighIn: { photo: null, day: "2027-03-02", times: 1 } }, program: null }), "goal");
});

Deno.test("no before photo with a fresh photo, or for an old plan with photos", () => {
  assertEquals(photoAsk({ photos: [photo("a", "2026-12-15")], asks: {}, today: "2027-01-03", program: plan }), null);
  assertEquals(photoAsk({ photos: [photo("a", "2026-12-15")], asks: {}, today: "2026-12-21", program: plan }), null);
});

Deno.test("a plan that starts next week asks now", () => {
  assertEquals(photoAsk({ photos: [], asks: {}, today: "2026-12-14", program: plan }), "goal");
});

Deno.test("four weeks after the last photo, two times at most, two weeks apart", () => {
  const photos = [photo("a", "2026-09-01"), photo("b", "2026-10-01")];
  const on = (today: string, asks: Asks) => photoAsk({ photos, asks, today, program: null });
  assertEquals(on("2026-10-28", {}), null);
  assertEquals(on("2026-10-29", {}), "due");
  const one = asked("due", { photos, asks: {}, today: "2026-10-29" });
  assertEquals(on("2026-11-11", one), null);
  assertEquals(on("2026-11-12", one), "due");
  const two = asked("due", { photos, asks: one, today: "2026-11-12" });
  assertEquals(on("2027-06-01", two), null, "ignored twice: quiet");
  // They add one: the count starts again.
  const more = [...photos, photo("c", "2027-06-02")];
  assertEquals(photoAsk({ photos: more, asks: two, today: "2027-06-30", program: null }), "due");
});

Deno.test("an old photo added today is not overdue", () => {
  const photos = [photo("a", "2024-01-01", "2026-12-20")];
  assertEquals(photoAsk({ photos, asks: {}, today: "2026-12-23", program: null }), null);
});

Deno.test("the goal ask counts as a due ask", () => {
  const f = { photos: [photo("a", "2026-10-01")], asks: {}, today: "2026-12-21" };
  assertEquals(photoAsk({ ...f, program: plan }), "goal");
  assertEquals(photoAsk({ ...f, asks: asked("goal", f, "p1"), today: "2026-12-22", program: plan }), null);
});

Deno.test("the weigh-in line: every two weeks, three times, not beside a fresh photo", () => {
  let asks: Asks = {};
  for (const today of ["2026-10-01", "2026-10-15", "2026-10-29"]) {
    assert(weighInAsk({ photos: [], asks, today }), today);
    asks = asked("weighIn", { photos: [], asks, today });
    assert(!weighInAsk({ photos: [], asks, today }));
  }
  assert(!weighInAsk({ photos: [], asks, today: "2027-02-01" }), "three times is enough");
  const photos = [photo("a", "2027-02-02")];
  assert(!weighInAsk({ photos, asks, today: "2027-02-10" }));
  assert(weighInAsk({ photos, asks, today: "2027-02-16" }), "a photo starts it again");
});

Deno.test("the words", () => {
  assertEquals(photoAskWords("goal", [], "2026-12-21").line, "You'll want it later.");
  assertEquals(photoAskWords("due", [photo("a", "2026-10-01")], "2026-10-29").title, "4 weeks later");
  // Every before photo says where it goes; "only for your eyes" only while nothing can be shared yet.
  assertEquals(photoAskWords("goal", [], "2026-12-21").saved, PRIVATE_LINE);
  assertEquals(photoAskWords("goal", [photo("a", "2026-10-01")], "2026-12-21").saved, "Saved on your phone.");
  assertEquals(photoAskWords("due", [photo("a", "2026-10-01")], "2026-10-29").saved, null);
  assert(/phone/.test(PRIVATE_LINE) && /eyes/.test(PRIVATE_LINE));
  for (const k of ["goal", "due"] as const) {
    const w = photoAskWords(k, [photo("a", "2026-10-01")], "2026-10-29");
    assert(!/—/.test(w.title + w.line));
    assert((w.title + " " + w.line).split(" ").length <= 8, "the picture says the rest");
  }
});
