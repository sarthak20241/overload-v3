import { assert, assertEquals, assertStrictEquals } from "jsr:@std/assert@1";
import { FakeTime } from "jsr:@std/testing@1/time";
import { BLOCKED_TRIES, FoodOutbox, isBlocked, isRefused, LINE_GONE, overlayDay, type OutboxItem } from "./foodOutbox.ts";

const DAY = "2026-12-20";
const LUNCH = { dayIso: DAY, loggedAt: "2026-12-20T08:00:00.000Z", mealType: "lunch" };
const food = (food_name: string, kcal = 100) => ({ food_name, kcal });

/** A database that refuses an id it holds, the way the real one does. */
function world() {
  const w = {
    db: new Map<string, string>(), disk: new Map<string, string>(), saves: 0, drained: 0, cleaned: [] as string[],
    lost: [] as string[][], lostEdits: [] as string[], mode: "ok" as "ok" | "offline" | "answer_lost" | "refuse" | "blocked",
    hold: null as Promise<void> | null, ids: 0, loadFails: false,
  };
  const make = () => new FoodOutbox({
    load: (u) => w.loadFails ? Promise.reject(new Error("disk")) : Promise.resolve(w.disk.get(u) ?? null),
    store: (u, j) => { if (j) w.disk.set(u, j); else w.disk.delete(u); return Promise.resolve(); },
    save: async (item, rows) => {
      w.saves++;
      await Promise.resolve();
      if (w.hold) await w.hold;
      if (w.mode === "offline") throw new TypeError("Network request failed");
      if (w.mode === "refuse" && rows.some((r) => r.food_name === "bad")) throw { code: "23514", message: "check" };
      if (w.mode === "blocked" && rows.some((r) => r.food_name === "bad")) throw { code: "42501", message: "rls" };
      item.mealId = "m1";
      if (rows.some((r) => w.db.has(r.id))) return; // 23505: an earlier try landed
      for (const r of rows) w.db.set(r.id, String(r.food_name));
      if (w.mode === "answer_lost") throw new TypeError("Network request failed");
    },
    saveEdit: async (edit) => {
      await Promise.resolve();
      if (w.hold) await w.hold;
      if (w.mode === "offline") throw new TypeError("Network request failed");
      if (!w.db.has(edit.rowId)) throw { code: LINE_GONE };
      if (w.mode === "refuse" && edit.patch.food_name === "bad") throw { code: "23514", message: "check" };
      w.db.set(edit.rowId, String(edit.patch.food_name));
      if (w.mode === "answer_lost") throw new TypeError("Network request failed");
    },
    lostEdit: (edit) => { w.lostEdits.push(String(edit.patch.food_name)); },
    remove: (ids) => {
      if (w.mode === "offline") return Promise.reject(new TypeError("Network request failed"));
      for (const id of ids) w.db.delete(id);
      return Promise.resolve();
    },
    cleanup: (m) => { w.cleaned.push(m); return Promise.resolve(); },
    lost: (item: OutboxItem) => { w.lost.push(item.rows.map((r) => String(r.food_name))); },
    drained: () => { w.drained++; },
    newId: () => `id${++w.ids}`,
  });
  return { w, make };
}
/** Let time pass in small steps, so work between two timers gets done. */
const pass = async (time: FakeTime, ms: number) => {
  for (let t = 0; t < ms; t += 100) await time.tickAsync(100);
};
const names = (box: FoodOutbox, at = 0) => box.lines(DAY, at).map((l) => l.row.food_name);

Deno.test("a logged food is in the day in the same call, before any answer", async () => {
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  const ids = box.add(LUNCH, [food("dal"), food("rice")]);
  assertEquals(names(box), ["dal", "rice"]);
  assertEquals(w.db.size, 0);
  await box.flush();
  // The ids it was drawn with are the ids it was saved with: no second draw.
  assertEquals([...w.db.keys()], ids);
  assertEquals(w.drained, 1);
  assertEquals(w.disk.size, 0);
});

Deno.test("nobody signed in: nothing is logged", () => {
  assertEquals(world().make().add(LUNCH, [food("dal")]), null);
});

Deno.test("no internet: the food stays, and goes in by itself later", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.mode = "offline";
  box.add(LUNCH, [food("dal")]);
  await pass(time, 500);
  assertEquals(names(box), ["dal"]);
  assertEquals(w.db.size, 0);
  w.mode = "ok";
  await pass(time, 1_000);
  assertEquals([...w.db.values()], ["dal"]);
  assertEquals(w.lost, []);
});

Deno.test("the answer was lost: the next try does not log it twice", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.mode = "answer_lost";
  box.add(LUNCH, [food("dal")]);
  await pass(time, 10);
  w.mode = "ok";
  await pass(time, 1_000);
  assertEquals(w.saves, 2);
  assertEquals([...w.db.values()], ["dal"]);
});

Deno.test("the app was closed offline: the food is back and is sent", async () => {
  const { w, make } = world();
  const first = make();
  await first.setUser("u");
  w.mode = "offline";
  first.add(LUNCH, [food("dal")]);
  await first.flush();
  await first.setUser(null);
  w.mode = "ok";
  const second = make();
  await second.setUser("other");
  assertEquals(names(second), []);
  await second.setUser("u");
  assertEquals(names(second), ["dal"]);
  await second.flush();
  assertEquals([...w.db.values()], ["dal"]);
});

Deno.test("food logged before the waiting food is read back, or when that read fails, never writes over it", async () => {
  const { w, make } = world();
  w.mode = "offline";
  const old = make();
  await old.setUser("u");
  old.add(LUNCH, [food("dal")]);
  await old.flush();
  const before = w.disk.get("u");
  const box = make();
  const ready = box.setUser("u");
  box.add(LUNCH, [food("rice")]);
  await Promise.resolve();
  assert(w.disk.get("u")!.includes("dal"));
  await ready;
  await box.flush();
  assert(w.disk.get("u")!.includes("dal") && w.disk.get("u")!.includes("rice"));
  for (const b of [old, box]) await b.setUser(null);

  w.disk.set("u", before!);
  w.loadFails = true;
  const blind = make();
  await blind.setUser("u");
  blind.add(LUNCH, [food("rice")]);
  await blind.flush();
  assertEquals(w.disk.get("u"), before);
  await blind.setUser(null);
});

Deno.test("a dead connection times out, so it cannot hold up the queue", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.hold = new Promise(() => {});
  box.add(LUNCH, [food("dal")]);
  await pass(time, 29_000);
  w.hold = null;
  await pass(time, 3_000);
  assertEquals([...w.db.values()], ["dal"]);
});

Deno.test("undo offline: off the screen now, and never in the database", async () => {
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  // The first try landed, only its answer was lost: it must come out again.
  w.mode = "answer_lost";
  const ids = box.add(LUNCH, [food("dal"), food("rice")])!;
  await box.flush();
  w.mode = "offline";
  assertEquals(box.takeOff([ids[0]]), []);
  assertEquals(names(box), ["rice"]);
  await box.flush();
  w.mode = "ok";
  await box.flush();
  assertEquals([...w.db.values()], ["rice"]);
});

Deno.test("undo while the write runs: it lands and comes out again, with its meal", async () => {
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  let go = () => {};
  w.hold = new Promise((r) => { go = r; });
  const ids = box.add(LUNCH, [food("dal")])!;
  box.takeOff(ids);
  go();
  await box.flush();
  assertEquals(w.db.size, 0);
  assertEquals(w.cleaned, ["m1"]);
  assertEquals(names(box), []);
});

Deno.test("a saved line is the caller's to delete, and never drawn again", async () => {
  const { make } = world();
  const box = make();
  await box.setUser("u");
  const ids = box.add(LUNCH, [food("dal")])!;
  await box.flush();
  assertEquals(box.takeOff([...ids, "old"]), [...ids, "old"]);
  box.deleted(ids);
  const day = { lunch: [{ id: ids[0] }, { id: "x" }] };
  assertEquals(overlayDay(day, box, DAY, 0, (l) => ({ id: l.row.id })).lunch, [{ id: "x" }]);
  box.putBack(ids); // The delete failed.
  assertEquals(overlayDay(day, box, DAY, 0, (l) => ({ id: l.row.id })).lunch, [{ id: ids[0] }, { id: "x" }]);
});

Deno.test("a tap costs one draw: the save that follows tells waiters but asks for no redraw", async () => {
  const { make } = world();
  const box = make();
  await box.setUser("u");
  const before = box.snapshot();
  const ids = box.add(LUNCH, [food("dal")])!;
  assertEquals(box.snapshot(), before + 1);
  let told = 0;
  box.subscribe(() => { told++; });
  assertEquals(await box.settled(ids, 1000), true);
  assertEquals(box.snapshot(), before + 1);
  assertEquals(told > 0, true);
});

Deno.test("refused food leaves the diary and is told; the food behind it goes in", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.mode = "refuse";
  box.add(LUNCH, [food("bad")]);
  box.add(LUNCH, [food("dal")]);
  await pass(time, 10_000);
  assertEquals([...w.db.values()], ["dal"]);
  assertEquals(w.lost, [["bad"]]);
  assertEquals(names(box), ["dal"]);
});

Deno.test("food the database will not let in never holds up the food behind it, and is told in the end", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.mode = "blocked";
  box.add(LUNCH, [food("bad")]);
  box.add(LUNCH, [food("rice")]);
  await pass(time, 5_000);
  assertEquals([...w.db.values()], ["rice"]);
  assertEquals(names(box), ["bad", "rice"]); // It may still pass, so it stays.
  assertEquals(w.lost, []);
  await pass(time, BLOCKED_TRIES * 61_000);
  assertEquals(w.lost, [["bad"]]);
  assertEquals(names(box), ["rice"]);
});

Deno.test("a no about the write is told apart from the connection, the sign-in and a busy server", () => {
  for (const code of ["42501", "42703", "P0001", "PGRST204"]) assert(isBlocked({ code }), code);
  for (const code of ["PGRST301", "PGRST002", "57014", "53300", "", undefined]) assert(!isBlocked({ code }), String(code));
});

Deno.test("only the data itself is refused; a sign-in or a network error is tried again", () => {
  assert(isRefused({ code: "23514" }) && isRefused({ code: "22003" }));
  for (const e of [{ code: "PGRST301" }, { code: "" }, { code: "42501" }, { code: "57014" }, new TypeError("x"), null]) assert(!isRefused(e));
});

Deno.test("a read that started before the save keeps the line; one after it decides", async () => {
  const { make } = world();
  const box = make();
  await box.setUser("u");
  const before = box.readStarts();
  const ids = box.add(LUNCH, [food("dal")])!;
  await box.flush();
  const toEntry = (l: { row: { id: string } }) => ({ id: l.row.id });
  const empty = { lunch: [] as { id: string }[] };
  assertEquals(overlayDay(empty, box, DAY, before, toEntry).lunch.length, 1);
  assert(box.savedSince(before));
  // Read again: the day as read is the truth (it may be deleted elsewhere).
  const after = box.readStarts();
  assertStrictEquals(overlayDay(empty, box, DAY, after, toEntry), empty);
  // An early read that holds it all the same: drawn once.
  const has = { lunch: [{ id: ids[0] }] };
  assertStrictEquals(overlayDay(has, box, DAY, before, toEntry), has);
  // Another day never shows it.
  assertStrictEquals(overlayDay(empty, box, "2026-12-19", before, toEntry), empty);
});

Deno.test("an edit waits for its line, and says when it cannot", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.mode = "offline";
  const ids = box.add(LUNCH, [food("dal")])!;
  const no = box.settled(ids, 500);
  await pass(time, 500);
  assertEquals(await no, false);
  w.mode = "ok";
  const yes = box.settled(ids, 5_000);
  await pass(time, 5_000);
  assertEquals(await yes, true);
  assertEquals(box.mealIdOf(ids[0]), "m1");
});

// ── Changing a logged line ───────────────────────────────────────────────────

type Line = { id: string; meal_type: "lunch" | "dinner"; food_name: string; kcal: number };
const day = (box: FoodOutbox, read: Record<"lunch" | "dinner", Line[]>, at = 0) =>
  overlayDay<"lunch" | "dinner", Line>(read, box, DAY, at, (l) => ({
    id: l.row.id, meal_type: l.item.mealType as "lunch", food_name: String(l.row.food_name), kcal: Number(l.row.kcal),
  }));
const old: Line = { id: "old", meal_type: "lunch", food_name: "2 eggs", kcal: 156 };

Deno.test("a change shows in the same call, and no older read brings the old line back", async () => {
  const { w, make } = world();
  w.db.set("old", "2 eggs");
  const box = make();
  await box.setUser("u");
  const at = box.readStarts();
  const read = { lunch: [old, { ...old, id: "x" }], dinner: [] };
  assertEquals(box.edit("old", { food_name: "3 eggs", kcal: 234 }, {}), true);
  const shown = [{ ...old, food_name: "3 eggs", kcal: 234 }, { ...old, id: "x" }];
  assertEquals(w.db.get("old"), "2 eggs");
  assertEquals(day(box, read, at).lunch, shown);
  const drawn = box.snapshot();
  await box.flush();
  assertEquals(w.db.get("old"), "3 eggs");
  assertEquals(box.snapshot(), drawn); // The save costs no draw.
  assertEquals(day(box, read, at).lunch, shown);
  // A read that starts now has it: nothing is laid over it.
  assertStrictEquals(day(box, read, box.readStarts()), read);
  assertEquals(w.disk.size, 0);
});

Deno.test("a change of meal moves the line", async () => {
  const { make } = world();
  const box = make();
  await box.setUser("u");
  box.edit("old", { meal_type: "dinner" }, {});
  assertEquals(day(box, { lunch: [old], dinner: [] }), { lunch: [], dinner: [{ ...old, meal_type: "dinner" }] });
});

Deno.test("a change of food still on its way: shown now, written after the food", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  const box = make();
  await box.setUser("u");
  w.mode = "offline";
  const [id] = box.add(LUNCH, [food("2 eggs")])!;
  box.edit(id, { food_name: "3 eggs" }, {});
  assertEquals(day(box, { lunch: [], dinner: [] }).lunch.map((l) => l.food_name), ["3 eggs"]);
  assertEquals(box.isWaiting(id), true);
  // The app is closed and opened again, still with no internet.
  await pass(time, 500);
  const again = make();
  await again.setUser("u");
  assertEquals(day(again, { lunch: [], dinner: [] }).lunch.map((l) => l.food_name), ["3 eggs"]);
  w.mode = "ok";
  await pass(time, 5_000);
  assertEquals([...w.db.entries()], [[id, "3 eggs"]]);
  assertEquals(w.lostEdits, []);
});

Deno.test("two changes of one line land in order, also when an answer is lost", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  w.db.set("old", "2 eggs");
  const box = make();
  await box.setUser("u");
  w.mode = "answer_lost";
  box.edit("old", { food_name: "3 eggs", kcal: 234 }, {});
  box.edit("old", { food_name: "4 eggs" }, {});
  const l = day(box, { lunch: [old], dinner: [] }).lunch[0];
  assertEquals([l.food_name, l.kcal], ["4 eggs", 234]);
  await pass(time, 200);
  w.mode = "ok";
  await pass(time, 5_000);
  assertEquals(w.db.get("old"), "4 eggs");
});

Deno.test("a refused change is told and the line reads as before; a later one is not overwritten", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  w.db.set("old", "2 eggs");
  const box = make();
  await box.setUser("u");
  w.mode = "refuse";
  box.edit("old", { food_name: "bad" }, {});
  await pass(time, 10_000);
  assertEquals(w.lostEdits, ["bad"]);
  const read = { lunch: [old], dinner: [] };
  assertStrictEquals(day(box, read), read);
  box.edit("old", { food_name: "bad" }, {});
  box.edit("old", { food_name: "3 eggs" }, {});
  await pass(time, 10_000);
  assertEquals(w.db.get("old"), "3 eggs");
});

Deno.test("changed, then deleted: the change goes quietly", async () => {
  using time = new FakeTime();
  const { w, make } = world();
  w.db.set("old", "2 eggs");
  const box = make();
  await box.setUser("u");
  w.mode = "offline";
  box.edit("old", { food_name: "3 eggs" }, {});
  box.deleted(["old"]);
  w.db.delete("old");
  w.mode = "ok";
  await pass(time, 20_000);
  assertEquals(day(box, { lunch: [old], dinner: [] }).lunch, []);
  assertEquals(w.lostEdits, []);
  assertEquals(w.disk.size, 0);
});
