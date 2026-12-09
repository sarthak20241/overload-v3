// Run with: deno test supabase/functions/_shared/plannedDays.test.ts
//
// What Drona may plan: today and the next four weeks, the account's own
// routines, each day once. Everything is checked before anything is written.

import { assertEquals } from "jsr:@std/assert@1";
import { addDaysISO, cleanPlanChanges, isISODay, MAX_PLAN_CHANGES, plannedFor } from "./plannedDays.ts";

const TODAY = "2026-12-09";
const mine = new Set(["push", "pull", "legs"]);

Deno.test("days: real calendar days only, and plain day arithmetic", () => {
  assertEquals(isISODay("2026-12-09"), true);
  assertEquals(isISODay("2026-02-30"), false);
  assertEquals(isISODay("9 Dec"), false);
  assertEquals(addDaysISO("2026-12-31", 1), "2027-01-01");
  assertEquals(addDaysISO("2026-03-01", -1), "2026-02-28");
});

Deno.test("swap today, move a session, skip a day, clear one", () => {
  const r = cleanPlanChanges([
    { day: TODAY, action: "rest" },
    { day: "2026-12-10", action: "session", routine_id: "pull" },
    { day: "2026-12-12", action: "clear" },
  ], TODAY, mine);
  assertEquals(r, {
    changes: [
      { day: TODAY, action: "rest" },
      { day: "2026-12-10", action: "session", routine_id: "pull" },
      { day: "2026-12-12", action: "clear" },
    ],
  });
});

Deno.test("refused: the past, too far ahead, a day twice, someone else's routine, nothing", () => {
  const err = (raw: unknown) => "error" in cleanPlanChanges(raw, TODAY, mine);
  assertEquals(err([{ day: "2026-12-08", action: "rest" }]), true);
  assertEquals(err([{ day: addDaysISO(TODAY, 29), action: "rest" }]), true);
  assertEquals(err([{ day: addDaysISO(TODAY, 28), action: "rest" }]), false);
  assertEquals(err([{ day: TODAY, action: "rest" }, { day: TODAY, action: "clear" }]), true);
  assertEquals(err([{ day: TODAY, action: "session", routine_id: "someone-elses" }]), true);
  assertEquals(err([{ day: TODAY, action: "session" }]), true);
  assertEquals(err([{ day: TODAY, action: "move" }]), true);
  assertEquals(err([]), true);
  assertEquals(err("rest today"), true);
  const many = Array.from({ length: MAX_PLAN_CHANGES + 1 }, (_, i) => ({ day: addDaysISO(TODAY, i), action: "rest" }));
  assertEquals(err(many), true);
});

Deno.test("a planned session for a deleted routine no longer applies; a rest always does", () => {
  const rows = [
    { day: TODAY, kind: "session" as const, routine_id: "gone" },
    { day: "2026-12-10", kind: "rest" as const, routine_id: null },
    { day: "2026-12-11", kind: "session" as const, routine_id: "legs" },
  ];
  assertEquals(plannedFor(rows, TODAY, mine), null);
  assertEquals(plannedFor(rows, "2026-12-10", mine)?.kind, "rest");
  assertEquals(plannedFor(rows, "2026-12-11", mine)?.routine_id, "legs");
  assertEquals(plannedFor(null, TODAY, mine), null);
});
