/**
 * What Drona knows about the user's schedule: what the TODAY card offers, and
 * the days planned by hand (planned_days, ../_shared/plannedDays.ts).
 *
 * Before this, Drona could not see the card at all. A trial user asked to make
 * today Pull after doing Push in another app; Drona said the card is "picked
 * once at midnight" and it could not change it. It now sees the card and the
 * plan here, and changes them with change_schedule (prompt.ts).
 *
 * When no saved routine is the day that comes next in what the user trains, the
 * TODAY card offers that day built from their own sessions, imported ones
 * included (../_shared/ownPattern.ts). Drona sees that day and the rotation here, so "what should I do
 * today" gets the same answer as the card, not "you have no routines".
 *
 * For the people Drona plans a week for (drona-today), week_plan holds the coming
 * days of it, so the chat and the TODAY card tell the same story.
 *
 * Pure. The reads happen in index.ts (step 4e) through the user's own client; the
 * week in weekPlanRead.ts.
 */
import type { HistorySplit } from "../_shared/historySplit.ts";
import { addDaysISO } from "../_shared/plannedDays.ts";
import { weekdayOf } from "./loggedMeals.ts";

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
  workout?: { name?: unknown; exercises?: unknown; why?: unknown } | null;
  /** 'drona' = Drona's own morning plan set it (drona-today), not the user. */
  source?: string | null;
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
      ...(p.source === "drona" ? { by_your_daily_plan: true, ...(p.workout.why ? { why: p.workout.why } : {}) } : {}),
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
  /** The day read from the user's own sessions, when no saved routine is it. */
  history?: HistorySplit | null,
  /** They have saved routines, so a card without one does not mean "no routines". */
  hasRoutines = false,
  /** Drona's own week (weekForContext), for the people who get one. */
  week?: Record<string, unknown> | null,
): Record<string, unknown> | null {
  const plannedDays = (planned ?? [])
    .filter((p) => p.day >= today)
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(0, 28)
    .map((p) => p.kind === "rest" ? { day: p.day, rest: true, ...(p.source === "drona" ? { by_your_daily_plan: true } : {}) } : { day: p.day, ...sessionOf(p) });
  const todayPlan = (planned ?? []).find((p) => p.day === today && p.kind === "session" && p.workout);
  const setByPlan = plannedDays.some((p) => p.day === today);

  let card: Record<string, unknown> | null = null;
  if (todayRow && todayRow.day === today) {
    const routine = nameOf(todayRow.routines);
    // A day's own workout is what the card shows, over the saved row.
    if (todayPlan) card = sessionOf(todayPlan);
    else if (todayRow.kind === "planned" && routine) card = { session: routine };
    else if (todayRow.kind === "rest") card = { rest: true, next: routine, next_on: todayRow.resumes_on };
    else if (todayRow.kind === "new") card = history ? historyCard(history) : hasRoutines ? null : { no_routines: true };
    if (card) card.set_by = setByPlan ? "plan" : "rotation";
  }
  if (!card && todayPlan) card = { ...sessionOf(todayPlan), set_by: "plan" };
  if (!card && history) card = { ...historyCard(history), set_by: "rotation" };
  if (!card && plannedDays.length === 0 && !week) return null;
  return {
    ...(card ? { today_card: card } : {}),
    ...(plannedDays.length > 0 ? { planned_days: plannedDays } : {}),
    ...(week ? { week_plan: week } : {}),
    note: "today_card is what the TODAY card on the home screen offers today. A session the user " +
      "finished today shows there as done instead. planned_days are days set by hand with " +
      "change_schedule or plan_day_workout; every other day follows " + (week ? "week_plan" : "the rotation") + ". A session with " +
      "exercises is that day's own workout; changed_copy_of names the saved routine it was made " +
      "from, which itself is unchanged." +
      ((planned ?? []).some((p) => p.source === "drona")
        ? " by_your_daily_plan: you set that day yourself this morning from their week plan, the user did not; why is what you told them."
        : "") +
      (week ? WEEK_NOTE : "") +
      (card?.from_history
        ? " from_history: no saved routine is the day that comes next in what the user trains, so today_card is " +
          "that day built from their logged sessions (imported ones included); rotation lists the days they keep " +
          "coming back to, the one done longest ago first. Suggest that day with those exercises and loads." +
          (hasRoutines
            ? ""
            : " They have no saved routines: the TODAY card offers to save those days as routines; when they ask " +
              "you to, offer create_routine for each day with that day's exercises.")
        : ""),
  };
}

const WEEK_NOTE =
  " week_plan is the week you planned for them: answer what is on a coming day, or what the rest of the week looks " +
  "like, from its days and sessions. It ends on until, and you write the next week on next_week_made_on, so say " +
  "that when they ask about a later day. Every morning you read it again and change a day only when something is " +
  "new, so a coming day is the plan, not a promise. set_by_user is a day they set themselves. The app shows only " +
  "today, not the week.";

/** Beside the sessions, where the model reads them: a rule in the note alone was passed over (week-move, drona-chat-eval). */
const TO_MOVE =
  "These sessions are not saved routines, so change_schedule cannot use their names. To train one on another day, " +
  "show one plan_day_workout card for the new day with that session's name and its exercises as listed, no others added, and nothing for " +
  "the old day. When the old day is a coming one, tell them you fit it and the ones after it yourself, in the morning after they train. " +
  "When it is today, say that today still shows the session, and offer to make today a rest day next.";

/** The week plan as saved by drona-today: the parts the chat needs (todayNews.ts SavedWeek, SavedDay). */
export interface ChatWeek {
  ends_on: string;
  focus: string;
  sessions: { id: string; name: string; why: string; exercises: { name: string; sets: number; reps_min: number; reps_max: number; seconds: number | null; load: string }[] }[];
  days: { day: string; session: string | null }[];
}

/**
 * user_context.schedule.week_plan: the coming days of Drona's own week. Today is
 * left out, today_card says what today is. Null when there is no week for today.
 */
export function weekForContext(
  today: string,
  week: ChatWeek | null | undefined,
  /** The days as the last morning left them, when one changed the week. */
  latest: ChatWeek["days"] | null | undefined,
  planned: PlannedRow[] | null | undefined,
): Record<string, unknown> | null {
  if (!week || today > week.ends_on) return null;
  const now = new Map([...week.days, ...(latest ?? [])].map((d) => [d.day, d.session]));
  const byUser = new Map((planned ?? []).filter((p) => p.source !== "drona").map((p) => [p.day, p]));
  const next = addDaysISO(week.ends_on, 1);
  const used = new Set<string>();
  const days = [...now].filter(([day]) => day > today && day <= week.ends_on).sort(([a], [b]) => a.localeCompare(b)).map(([day, id]) => {
    const own = byUser.get(day);
    if (own) return { day, weekday: weekdayOf(day), ...(own.kind === "rest" ? { rest: true } : { session: sessionOf(own).session }), set_by_user: true };
    const s = week.sessions.find((x) => x.id === id);
    if (!s) return { day, weekday: weekdayOf(day), rest: true };
    used.add(s.id);
    return { day, weekday: weekdayOf(day), session: s.name };
  });
  return {
    until: `${week.ends_on} (${weekdayOf(week.ends_on)})`,
    next_week_made_on: `${next} (${weekdayOf(next)})`,
    focus: week.focus,
    days,
    ...(used.size > 0 ? { to_move: TO_MOVE } : {}),
    sessions: week.sessions.filter((s) => used.has(s.id)).map((s) => ({
      name: s.name,
      why: s.why,
      exercises: s.exercises.map((e) => {
        const reps = e.seconds ? `${e.seconds}s` : e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`;
        return `${e.name} ${e.sets}x${reps}${e.load === "lighter" ? ", lighter than last time" : ""}`;
      }),
    })),
  };
}

/** today_card for a day picked from the user's own sessions. */
function historyCard(split: HistorySplit): Record<string, unknown> {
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
    rotation: split.rotation.map((d) => ({ day: d.name, last_done: date(d.lastDone), sessions_12_weeks: d.sessions })),
  };
}
