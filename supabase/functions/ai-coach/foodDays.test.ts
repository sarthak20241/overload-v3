import { assert, assertEquals } from "jsr:@std/assert@1";
import { type FoodDayRow, type FoodDaysStore, readFoodDays } from "./foodDays.ts";
import { addDays } from "./loggedMeals.ts";

const TODAY = "2026-12-09"; // a Wednesday
const row = (back: number, kcal: number, protein_g: number, entry_count = 3): FoodDayRow =>
  ({ day: addDays(TODAY, -back), kcal: String(kcal), protein_g, carb_g: 200, fat_g: 60, entry_count });
const store = (stats: FoodDayRow[], over: Partial<FoodDaysStore> = {}): FoodDaysStore => ({
  stats: (from, to) => Promise.resolve(stats.filter((r) => r.day >= from && r.day <= to)),
  goal: () => Promise.resolve({ daily_calorie_target: 2000, protein_target_g: 150, carb_target_g: 200, fat_target_g: 60 }),
  goalHistory: () => Promise.resolve([]),
  dayGoals: () => Promise.resolve([]),
  ...over,
});
// deno-lint-ignore no-explicit-any
const read = async (input: Record<string, unknown>, s: FoodDaysStore, clock = { todayLocal: TODAY }): Promise<any> => await readFoodDays(input, clock, s);

Deno.test("averages are done, and today is in none of them", async () => {
  const r = await read({ days: 7 }, store([row(0, 600, 40), row(1, 2000, 150), row(2, 2100, 120), row(3, 3000, 90), row(4, 2900, 100)]));
  assertEquals(r.average, { days: 4, kcal: 2500, protein_g: 115, carb_g: 200, fat_g: 60 });
  assertEquals(r.weekday_average.kcal, 2050); // Tue, Mon
  assertEquals(r.weekend_average.kcal, 2950); // Sun, Sat
  assertEquals([r.from, r.to], ["2026-12-02", "2026-12-08"]);
  assertEquals(r.by_day.map((d: { day: string }) => d.day), ["Tue", "Mon", "Sun", "Sat"]);
  assertEquals(r.today, { date: TODAY, day: "Wed", so_far: { kcal: 600, protein_g: 40, carb_g: 200, fat_g: 60 }, left: { kcal: 1400, protein_g: 110 } });
  assertEquals([r.highest.date, r.lowest.date], ["2026-12-06", "2026-12-08"]);
});

Deno.test("a day with nothing logged is missing, not zero", async () => {
  const r = await read({ days: 3 }, store([row(1, 2000, 150), row(2, 0, 0, 0)]));
  assertEquals(r.average.kcal, 2000);
  assertEquals(r.days_logged, 1);
  assert(r.missing.startsWith("Days with nothing logged: 2 of 3."));
  const none = await read({}, store([]));
  assertEquals([none.average, none.days_logged, none.today.left.kcal], [null, 0, 2000]);
});

Deno.test("each day is held against its own goal: past goal, fuel day, one-day goal", async () => {
  const s = store([row(1, 2300, 150), row(2, 2300, 149), row(3, 2300, 150), row(6, 2300, 150)], {
    goal: () => Promise.resolve({ daily_calorie_target: 2000, protein_target_g: 150, carb_target_g: 200, fat_target_g: 60, calorie_day_boosts: null }),
    goalHistory: () => Promise.resolve([
      { effective_from: "2026-11-01", kcal: 2600, protein_g: 150, carb_g: 200, fat_g: 60 },
      { effective_from: "2026-12-05", kcal: 2000, protein_g: 150, carb_g: 200, fat_g: 60 },
    ]),
    dayGoals: () => Promise.resolve([{ day: addDays(TODAY, -3), kcal: 2300, protein_g: null, carb_g: null, fat_g: null }]),
  });
  const r = await read({ days: 7 }, s);
  assertEquals(r.by_day.map((d: { goal_kcal: number }) => d.goal_kcal), [2000, 2000, 2300, 2600]);
  assertEquals(r.against_goal, { average_goal_kcal: 2225, kcal_over_goal_per_day: 75, days_within_10_percent_of_kcal: 1, days_more_than_10_percent_over: 2, days_more_than_10_percent_under: 1, days_protein_goal_met: 3, days_with_protein_goal: 4 });
});

Deno.test("no calorie goal set: no goal numbers, never the app's default", async () => {
  const r = await read({ days: 7 }, store([row(1, 2300, 150)], { goal: () => Promise.resolve(null) }));
  assertEquals([r.against_goal, r.by_day[0].goal_kcal, r.today.left], [undefined, undefined, undefined]);
});

Deno.test("a long range is full weeks back from yesterday; days are held to 1 to 90", async () => {
  const all = Array.from({ length: 120 }, (_, n) => row(n, n < 8 ? 2000 : 2500, 150));
  const r = await read({ days: 30 }, store(all));
  assertEquals([r.by_day.length, r.by_week], [30, undefined]);
  const long = await read({ days: 60 }, store(all));
  assertEquals([long.by_day, long.by_week.length, long.by_week[0].days, long.by_week[0].kcal, long.by_week[1].kcal], [undefined, 9, 7, 2000, 2500]);
  assertEquals(long.by_week[8].days, 4);
  assertEquals((await read({ days: 400 }, store(all))).days_asked, 90);
  assertEquals((await read({ days: 0 }, store(all))).days_asked, 1);
  assertEquals((await read({ days: "x" }, store(all))).days_asked, 14);
});

Deno.test("today is the user's day, not the server's", async () => {
  // 20:00 UTC on the 9th is already the 10th in India.
  const clock = { timeZone: "Asia/Kolkata", nowMs: Date.UTC(2026, 11, 9, 20) };
  // deno-lint-ignore no-explicit-any
  const r: any = await readFoodDays({ days: 1 }, clock, store([row(0, 2100, 150)]));
  assertEquals([r.today.date, r.average.kcal, r.zone], ["2026-12-10", 2100, undefined]);
});

Deno.test("average and days hold only what they were asked for", async () => {
  const s = store([row(0, 600, 40), row(1, 2000, 150), row(3, 3000, 90)]);
  assertEquals(await read({ show: "average", days: 3 }, s), {
    from: "2026-12-06", to: "2026-12-08", days_asked: 3, days_logged: 2,
    average: { days: 2, kcal: 2500, protein_g: 120, carb_g: 200, fat_g: 60 },
    goal_now: { kcal: 2000, protein_g: 150 },
    missing: "Days with nothing logged: 1 of 3. They are not zero-calorie days, and no average counts them. The first logged day in this range is 2026-12-06; they may not have used the diary before it.",
  });
  const days = await read({ show: "days", days: 3 }, s);
  assertEquals([days.by_day.length, days.weekend_average, days.against_goal, days.today], [2, undefined, undefined, undefined]);
});

Deno.test("a goal is checked on the full number, not the rounded one", async () => {
  const r = await read({ days: 1 }, store([row(1, 2200.4, 149.6)]));
  assertEquals([r.against_goal.days_more_than_10_percent_over, r.against_goal.days_within_10_percent_of_kcal, r.against_goal.days_protein_goal_met], [1, 0, 0]);
  assertEquals([r.by_day[0].kcal, r.by_day[0].protein_g], [2200, 150]);
});

Deno.test("protein is held against that day's own goal, and a goal of 0 is never shown", async () => {
  const goal = () => Promise.resolve({ daily_calorie_target: 2000, protein_target_g: 0 });
  const rows = [row(0, 500, 40), row(1, 2000, 150), row(2, 2000, 100)];
  const none = await read({ days: 2 }, store(rows, { goal }));
  assertEquals([none.by_day[0].goal_protein_g, none.against_goal.days_protein_goal_met, none.today.left], [undefined, undefined, { kcal: 1500 }]);
  const set = (back: number) => ({ day: addDays(TODAY, -back), kcal: 2000, protein_g: 120, carb_g: null, fat_g: null });
  const oneDay = store(rows, { goal, dayGoals: () => Promise.resolve([set(0), set(1)]) });
  const r = await read({ days: 2 }, oneDay);
  assertEquals([r.against_goal.days_protein_goal_met, r.against_goal.days_with_protein_goal, r.today.left.protein_g], [1, 1, 80]);
  assertEquals((await read({ days: 2, show: "average" }, oneDay)).goal_now, { kcal: 2000, protein_g: 120 });
});
