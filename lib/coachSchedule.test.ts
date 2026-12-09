// Run with: deno test --allow-all --unstable-sloppy-imports lib/coachSchedule.test.ts
//
// Drona's schedule card (change_schedule): what it shows, when it refuses, and
// what it sends. Plus the bus that hands the new TODAY pick to the dashboard.

import { assertEquals } from "jsr:@std/assert@1";
import { dayLabel, matchRoutine, parseCoachSchedule, planChangesForRequest, scheduleLine } from "./coachSchedule.ts";
import { announceTodayPick, announceTodayPlan, onTodayPickChanged, onTodayPlanChanged } from "./todayPickBus.ts";

const TODAY = "2026-12-09";
const routines = [{ id: "r-push", name: "Push" }, { id: "r-pull", name: "Pull" }, { id: "r-legs", name: "Legs Day" }];

Deno.test("move today's session to tomorrow: two rows, in date order, with routine ids", () => {
  const s = parseCoachSchedule({
    summary: "Rest today, Pull tomorrow.",
    changes: [
      { date: "2026-12-10", action: "session", routine_name: "Pull" },
      { date: TODAY, action: "rest" },
    ],
  }, routines, TODAY)!;
  assertEquals(s.problem, null);
  assertEquals(s.changes.map((c) => scheduleLine(c, TODAY)), [
    { when: "Today", what: "Rest day" },
    { when: "Tomorrow", what: "Pull" },
  ]);
  assertEquals(planChangesForRequest(s), [
    { day: TODAY, action: "rest" },
    { day: "2026-12-10", action: "session", routine_id: "r-pull" },
  ]);
});

Deno.test("routine names match loosely only when one routine fits", () => {
  assertEquals(matchRoutine("legs  day", routines)?.id, "r-legs");
  assertEquals(matchRoutine("Push", [...routines, { id: "r-push2", name: "push" }])?.id, "r-push"); // exact wins
  assertEquals(matchRoutine("push", [{ id: "a", name: "Push" }, { id: "b", name: "PUSH" }]), null);
  assertEquals(matchRoutine("Arms", routines), null);
});

Deno.test("a routine they do not have, or a past day, shows on the card as the reason it cannot apply", () => {
  const unknown = parseCoachSchedule({ changes: [{ date: TODAY, action: "session", routine_name: "Arms" }] }, routines, TODAY)!;
  assertEquals(unknown.problem, 'You have no saved routine called "Arms".');
  const past = parseCoachSchedule({ changes: [{ date: "2026-12-08", action: "rest" }] }, routines, TODAY)!;
  assertEquals(past.problem, "Yesterday has passed.");
  const far = parseCoachSchedule({ changes: [{ date: "2027-01-20", action: "rest" }] }, routines, TODAY)!;
  assertEquals(far.problem?.endsWith("more than four weeks away."), true);
});

Deno.test("nothing usable is no card; a day twice keeps the first", () => {
  assertEquals(parseCoachSchedule({ changes: [] }, routines, TODAY), null);
  assertEquals(parseCoachSchedule({ changes: [{ date: "soon", action: "rest" }] }, routines, TODAY), null);
  assertEquals(parseCoachSchedule({ changes: [{ date: TODAY, action: "session" }] }, routines, TODAY), null);
  const twice = parseCoachSchedule({
    changes: [{ date: TODAY, action: "rest" }, { date: TODAY, action: "session", routine_name: "Push" }],
  }, routines, TODAY)!;
  assertEquals(twice.changes.length, 1);
  assertEquals(twice.changes[0].action, "rest");
});

Deno.test("day labels: today, tomorrow, then the weekday and date", () => {
  assertEquals(dayLabel(TODAY, TODAY), "Today");
  assertEquals(dayLabel("2026-12-10", TODAY), "Tomorrow");
  assertEquals(dayLabel("2026-12-12", TODAY), "Sat, Dec 12");
});

Deno.test("the bus hands a new pick to every listener until it unsubscribes", () => {
  const seen: string[] = [];
  const off = onTodayPickChanged((r) => seen.push(r.routine_id ?? "none"));
  onTodayPickChanged(() => {
    throw new Error("a broken screen");
  });
  const row = { day: TODAY, kind: "planned" as const, routine_id: "r-pull", resumes_on: null, scheduled: true, basis: "b" };
  announceTodayPick(row);
  off();
  announceTodayPick(row);
  assertEquals(seen, ["r-pull"]);
});

Deno.test("every reason shows at once", () => {
  const s = parseCoachSchedule({
    changes: [{ date: "2026-12-08", action: "rest" }, { date: TODAY, action: "session", routine_name: "Arms" }],
  }, routines, TODAY)!;
  assertEquals(s.problem, 'Yesterday has passed. You have no saved routine called "Arms".');
});

Deno.test("a saved day workout tells the dashboard on its own bus, even with no new pick", () => {
  let heard = 0;
  const stop = onTodayPlanChanged(() => { heard++; });
  const broken = onTodayPlanChanged(() => { throw new Error("broken screen"); });
  announceTodayPlan();
  stop();
  broken();
  announceTodayPlan();
  assertEquals(heard, 1);
});
