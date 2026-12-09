/**
 * What Drona knows about the user's schedule: what the TODAY card offers, and
 * the days planned by hand (planned_days, ../_shared/plannedDays.ts).
 *
 * Before this, Drona could not see the card at all. A trial user asked to make
 * today Pull after doing Push in another app; Drona said the card is "picked
 * once at midnight" and it could not change it. It now sees the card and the
 * plan here, and changes them with change_schedule (prompt.ts).
 *
 * Pure. The reads happen in index.ts (step 4e) through the user's own client.
 */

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
  routines?: { name?: string | null } | { name?: string | null }[] | null;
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
): Record<string, unknown> | null {
  const plannedDays = (planned ?? [])
    .filter((p) => p.day >= today)
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(0, 28)
    .map((p) => p.kind === "rest"
      ? { day: p.day, rest: true }
      : { day: p.day, session: nameOf(p.routines) ?? "(deleted routine)" });
  const setByPlan = plannedDays.some((p) => p.day === today);

  let card: Record<string, unknown> | null = null;
  if (todayRow && todayRow.day === today) {
    const routine = nameOf(todayRow.routines);
    if (todayRow.kind === "planned" && routine) card = { session: routine };
    else if (todayRow.kind === "rest") card = { rest: true, next: routine, next_on: todayRow.resumes_on };
    else if (todayRow.kind === "new") card = { no_routines: true };
    if (card) card.set_by = setByPlan ? "plan" : "rotation";
  }
  if (!card && plannedDays.length === 0) return null;
  return {
    ...(card ? { today_card: card } : {}),
    ...(plannedDays.length > 0 ? { planned_days: plannedDays } : {}),
    note: "today_card is what the TODAY card on the home screen offers today. A session the user " +
      "finished today shows there as done instead. planned_days are days set by hand with " +
      "change_schedule; every other day follows the rotation.",
  };
}
