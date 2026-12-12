/**
 * Calories and macros per day, with the averages already worked out: the read
 * behind "what have I averaged this month" and "am I hitting my protein".
 *
 * Without it Drona wrote SQL for these, which takes the tables (about 2,500
 * tokens), two more model calls, and sums the model does itself and sometimes
 * gets wrong. Here code does the dates, the sums and each day's own goal (fuel
 * days, one-day goals and past goals included, the same as the diary draws it).
 *
 * Today is never in an average: it is not over yet.
 *
 * Structural like loggedMeals.ts: index.ts hands in the rows, the tests and
 * scripts/drona-chat-eval hand in their own.
 */
import { DAY_SHORT, dowOfISO, normalizeFuelDays, type DayTargets } from "../_shared/fuelDays.ts";
import { targetsForDay, type DayTargetRow, type TargetHistoryRow } from "../_shared/targetHistory.ts";
import { addDays, todayFor, type DayClock } from "./loggedMeals.ts";

export const FOOD_DAYS_MAX = 90;
/** Past this many days the reply is a line per week, not per day. */
const DAY_LINES_MAX = 31;

/** A row of user_nutrition_stats. */
export interface FoodDayRow {
  day: string;
  kcal: number | string;
  protein_g: number | string;
  carb_g: number | string;
  fat_g: number | string;
  entry_count: number;
}
/** The live goal on user_profiles. */
export interface GoalRow {
  daily_calorie_target?: number | null;
  protein_target_g?: number | null;
  carb_target_g?: number | null;
  fat_target_g?: number | null;
  calorie_day_boosts?: unknown;
}
export interface FoodDaysStore {
  stats(from: string, to: string): Promise<FoodDayRow[]>;
  goal(): Promise<GoalRow | null>;
  goalHistory(): Promise<TargetHistoryRow[]>;
  dayGoals(from: string, to: string): Promise<DayTargetRow[]>;
}

interface Day { date: string; day: string; kcal: number; protein_g: number; carb_g: number; fat_g: number; goal: DayTargets | null }
const MACROS = ["kcal", "protein_g", "carb_g", "fat_g"] as const;

function average(days: Day[]) {
  if (days.length === 0) return null;
  const out = { days: days.length } as Record<string, number>;
  for (const k of MACROS) out[k] = Math.round(days.reduce((t, d) => t + d[k], 0) / days.length);
  return out;
}
const macros = (d: Omit<Day, "date" | "day" | "goal"> | undefined) => ({
  kcal: Math.round(d?.kcal ?? 0), protein_g: Math.round(d?.protein_g ?? 0), carb_g: Math.round(d?.carb_g ?? 0), fat_g: Math.round(d?.fat_g ?? 0),
});
/** A protein goal of 0 is no goal: leave it out, never "you missed 0 g". */
const protein = (goal: DayTargets, as: (g: number) => Record<string, number>) => goal.protein > 0 ? as(goal.protein) : {};
const line = (d: Day) => ({
  date: d.date, day: d.day, ...macros(d),
  ...(d.goal ? { goal_kcal: Math.round(d.goal.kcal), ...protein(d.goal, (g) => ({ goal_protein_g: Math.round(g) })) } : {}),
});

export async function readFoodDays(input: Record<string, unknown>, clock: DayClock, store: FoodDaysStore) {
  const asked = Math.round(Number(input.days ?? 14));
  const count = Math.min(Math.max(Number.isFinite(asked) ? asked : 14, 1), FOOD_DAYS_MAX);
  // Each shape holds only what its question needs. Given everything, Drona put
  // everything in the reply: four paragraphs for "my average this month".
  const show = input.show === "average" || input.show === "days" ? input.show : "review";
  const today = todayFor(clock);
  const from = addDays(today, -count);
  const [stats, goal, history, overrides] = await Promise.all([
    store.stats(from, today), store.goal(), store.goalHistory(), store.dayGoals(from, today),
  ]);

  // A macro with no goal reads as 0 and is left out of the reply; a user with no
  // calorie goal has no goals at all here, never the app's default numbers.
  const live: DayTargets | null = goal?.daily_calorie_target
    ? { kcal: goal.daily_calorie_target, protein: goal.protein_target_g ?? 0, carb: goal.carb_target_g ?? 0, fat: goal.fat_target_g ?? 0 }
    : null;
  const liveFuel = normalizeFuelDays(goal?.calorie_day_boosts);
  const goalOn = (date: string): DayTargets | null => live && targetsForDay({
    dayISO: date, todayISO: today, dow: dowOfISO(date), live, liveFuel, history, defaults: live, overrides,
  });
  // Full numbers until the reply is written: 149.6 g has not met a goal of 150.
  const days: Day[] = stats.filter((r) => Number(r.entry_count) > 0).map((r) => ({
    date: r.day, day: DAY_SHORT[dowOfISO(r.day)],
    kcal: Number(r.kcal), protein_g: Number(r.protein_g), carb_g: Number(r.carb_g), fat_g: Number(r.fat_g),
    goal: goalOn(r.day),
  })).sort((a, b) => a.date < b.date ? 1 : -1);

  const past = days.filter((d) => d.date < today);
  const now = days.find((d) => d.date === today);
  const weekend = past.filter((d) => d.day === "Sat" || d.day === "Sun");
  const withGoal = past.filter((d) => d.goal);
  const withProtein = withGoal.filter((d) => d.goal!.protein > 0);
  const todayGoal = goalOn(today);

  const out: Record<string, unknown> = {
    from, to: addDays(today, -1), days_asked: count, days_logged: past.length,
    average: average(past),
  };
  if (show === "review") {
    out.weekday_average = average(past.filter((d) => !weekend.includes(d)));
    out.weekend_average = average(weekend);
  }
  if (show === "review" && withGoal.length > 0) {
    const near = (d: Day) => d.kcal / d.goal!.kcal;
    out.against_goal = {
      average_goal_kcal: Math.round(withGoal.reduce((t, d) => t + d.goal!.kcal, 0) / withGoal.length),
      // Over the whole range, weekends and weekdays together; below zero is under.
      kcal_over_goal_per_day: Math.round(withGoal.reduce((t, d) => t + d.kcal - d.goal!.kcal, 0) / withGoal.length),
      days_within_10_percent_of_kcal: withGoal.filter((d) => near(d) >= 0.9 && near(d) <= 1.1).length,
      days_more_than_10_percent_over: withGoal.filter((d) => near(d) > 1.1).length,
      days_more_than_10_percent_under: withGoal.filter((d) => near(d) < 0.9).length,
      ...(withProtein.length > 0 ? { days_protein_goal_met: withProtein.filter((d) => d.protein_g >= d.goal!.protein).length, days_with_protein_goal: withProtein.length } : {}),
    };
  }
  if (show === "review" && past.length > 0) {
    const byKcal = [...past].sort((a, b) => b.kcal - a.kcal);
    out.highest = line(byKcal[0]);
    out.lowest = line(byKcal[byKcal.length - 1]);
  }
  if (show === "average") {
    if (todayGoal) out.goal_now = { kcal: Math.round(todayGoal.kcal), ...protein(todayGoal, (g) => ({ protein_g: Math.round(g) })) };
  } else if (count > DAY_LINES_MAX) {
    // Seven days a line, counted back from yesterday. The oldest line holds what
    // is left over and can be shorter; its from and to say so.
    const weeks = [];
    for (let back = 1; back <= count; back += 7) {
      const end = addDays(today, -back);
      const start = addDays(today, -Math.min(back + 6, count));
      const avg = average(past.filter((d) => d.date >= start && d.date <= end));
      weeks.push({ from: start, to: end, ...(avg ?? { days: 0 }) });
    }
    out.by_week = weeks;
    out.note = `For a line per day, ask for ${DAY_LINES_MAX} days or fewer.`;
  } else {
    out.by_day = past.map(line);
  }
  if (show === "review") out.today = {
    date: today, day: DAY_SHORT[dowOfISO(today)],
    so_far: macros(now),
    // Below zero means over the goal.
    ...(todayGoal ? { left: { kcal: Math.round(todayGoal.kcal - (now?.kcal ?? 0)), ...protein(todayGoal, (g) => ({ protein_g: Math.round(g - (now?.protein_g ?? 0)) })) } } : {}),
  };
  if (past.length < count) out.missing = `Days with nothing logged: ${count - past.length} of ${count}. They are not zero-calorie days, and no average counts them.${past.length ? ` The first logged day in this range is ${past[past.length - 1].date}; they may not have used the diary before it.` : ""}`;
  if (!clock.timeZone && !clock.todayLocal && clock.tzOffsetMin == null) out.zone = "Their time zone is unknown, so today was worked out in UTC.";
  return out;
}
