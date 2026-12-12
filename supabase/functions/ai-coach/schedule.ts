/**
 * What Drona knows about the user's schedule: what the TODAY card offers, and
 * the days planned by hand (planned_days, ../_shared/plannedDays.ts).
 *
 * Before this, Drona could not see the card at all. A trial user asked to make
 * today Pull after doing Push in another app; Drona said the card is "picked
 * once at midnight" and it could not change it. It now sees the card and the
 * plan here, and changes them with change_schedule (prompt.ts).
 *
 * With no routines, the TODAY card offers the most due day of the split the
 * user's own sessions follow (../_shared/historySplit.ts), imported sessions
 * included. Drona sees that day and the rotation here, so "what should I do
 * today" gets the same answer as the card, not "you have no routines".
 *
 * Pure. The reads happen in index.ts (step 4e) through the user's own client.
 */
import type { HistorySplit, InsteadOf } from "../_shared/historySplit.ts";

/** daily_suggestions as index.ts reads it, routine name embedded. */
export interface TodayRow {
  day: string;
  kind: string;
  resumes_on: string | null;
  routines?: { name?: string | null } | { name?: string | null }[] | null;
}

/** planned_days as index.ts reads it, routine name embedded. */
export interface PlannedRow {
  day: string;
  kind: string;
  /** A day's own workout (plannedDays.ts DayWorkout), when Drona set one. */
  workout?: { name?: unknown; exercises?: unknown } | null;
  routines?: { name?: string | null } | { name?: string | null }[] | null;
}

/** "Bench Press 3x8-10 @20kg, rest 120s": one line per exercise of a day's workout. */
export function dayWorkoutLines(workout: PlannedRow["workout"]): string[] {
  const list = Array.isArray(workout?.exercises) ? workout!.exercises as Record<string, unknown>[] : [];
  return list.slice(0, 20).map((e) => {
    const reps = Number(e.reps_min) > 0
      ? (e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`)
      : Number(e.target_duration_seconds) > 0 ? `${e.target_duration_seconds}s` : "";
    const weight = Number(e.weight_kg) > 0 ? ` @${e.weight_kg}kg` : "";
    const note = typeof e.note === "string" && e.note ? ` (${e.note})` : "";
    return `${String(e.name ?? "?")} ${e.sets}x${reps}${weight}, rest ${e.rest_seconds}s${note}`;
  });
}

/** How a planned session reads to Drona. */
function sessionOf(p: PlannedRow): Record<string, unknown> {
  const routine = nameOf(p.routines);
  if (p.workout && typeof p.workout.name === "string") {
    return {
      session: p.workout.name,
      ...(routine ? { changed_copy_of: routine } : { one_off: true }),
      exercises: dayWorkoutLines(p.workout),
    };
  }
  return { session: routine ?? "(deleted routine)" };
}

const nameOf = (r: TodayRow["routines"]) => (Array.isArray(r) ? r[0]?.name : r?.name) ?? null;

/**
 * user_context.schedule, or null when there is nothing to say. `today` is the
 * user's local date (user_context.today.date): a row for another day is stale
 * and left out rather than shown as today's.
 */
export function scheduleForContext(
  today: string,
  todayRow: TodayRow | null | undefined,
  planned: PlannedRow[] | null | undefined,
  /** The split read from the user's sessions, when the TODAY card offers a day from it. */
  history?: HistorySplit | null,
  /** With history: what their plan or routines would have offered, when they train around them. */
  instead?: InsteadOf | null,
): Record<string, unknown> | null {
  const plannedDays = (planned ?? [])
    .filter((p) => p.day >= today)
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(0, 28)
    .map((p) => p.kind === "rest" ? { day: p.day, rest: true } : { day: p.day, ...sessionOf(p) });
  const todayPlan = (planned ?? []).find((p) => p.day === today && p.kind === "session" && p.workout);
  const setByPlan = plannedDays.some((p) => p.day === today);

  let card: Record<string, unknown> | null = null;
  if (todayRow && todayRow.day === today) {
    const routine = nameOf(todayRow.routines);
    // A day's own workout is what the card shows, over the saved row.
    if (todayPlan) card = sessionOf(todayPlan);
    else if (history && instead) card = historyCard(history, instead);
    else if (todayRow.kind === "planned" && routine) card = { session: routine };
    else if (todayRow.kind === "rest") card = { rest: true, next: routine, next_on: todayRow.resumes_on };
    else if (todayRow.kind === "new") card = history ? historyCard(history) : { no_routines: true };
    if (card) card.set_by = setByPlan ? "plan" : "rotation";
  }
  if (!card && todayPlan) card = { ...sessionOf(todayPlan), set_by: "plan" };
  if (!card && history) card = { ...historyCard(history, instead), set_by: "rotation" };
  if (!card && plannedDays.length === 0) return null;
  return {
    ...(card ? { today_card: card } : {}),
    ...(plannedDays.length > 0 ? { planned_days: plannedDays } : {}),
    note: "today_card is what the TODAY card on the home screen offers today. A session the user " +
      "finished today shows there as done instead. planned_days are days set by hand with " +
      "change_schedule or plan_day_workout; every other day follows the rotation. A session with " +
      "exercises is that day's own workout; changed_copy_of names the saved routine it was made " +
      "from, which itself is unchanged." +
      (card?.from_history
        ? " from_history: the user has no saved routines, so today_card is the most due day of the split their " +
          "logged sessions follow (imported ones included); rotation lists those days, the one done longest ago " +
          "first. Suggest that day with those exercises and loads. The TODAY card offers to save the split as " +
          "routines; when they ask you to, offer create_routine for each day with that day's exercises." +
          (card?.differs_from_plan
            ? " differs_from_plan: they do have a plan or routines, but most of their sessions in the last two " +
              "weeks matched none of its days, so the card follows their own split; plan_day is what the plan or " +
              "routines would have offered today. When it bears on what they ask, say plainly that they have been " +
              "training their own way and how it differs from the plan, once, without blame. Offer the choice: go " +
              "back to the plan's days, or change the plan to fit how they train (Adjust with Drona, or " +
              "create_routine / edit_routine). Do not push them back to the plan."
            : "")
        : ""),
  };
}

/** today_card for a day picked from the user's own sessions. */
function historyCard(split: HistorySplit, instead?: InsteadOf | null): Record<string, unknown> {
  const day = split.days[0];
  // index.ts hands the sessions over as the user's wall clock read in this
  // runtime's own zone, so the date is read back the same way.
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  return {
    session: day.name,
    from_history: true,
    exercises: dayWorkoutLines(day.workout as PlannedRow["workout"]),
    rotation: split.rotation.map((d) => ({ day: d.name, last_done: date(d.lastDone), sessions_6_weeks: d.sessions })),
    ...(instead
      ? {
        differs_from_plan: true,
        plan_day: instead.rest ? "rest" : instead.name,
        plan_kind: instead.fromPlan ? "drona_plan" : "saved_routines",
      }
      : {}),
  };
}
