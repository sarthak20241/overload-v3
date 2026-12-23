// The workout reminder (drona-push), at the time the person picked. Rules and
// words only, no model. SQL (get_workout_push_candidates) already picked people
// who switched it on, can use the app, have a phone, have a session for today,
// and whose time has come.
//
// Not sent: they trained today; today is not one of their training days; they
// left the last PAUSE_AFTER reminders unused (no tap, no workout within a day)
// and PAUSE_DAYS have not passed; or they never trained and already had
// FIRST_MAX. Saving the switch or the time again starts the counts again.
//
// On Saturday and Sunday, when one session finishes their week (weekLeft), the
// reminder says so. It then also goes out on a day they do not usually train,
// once a weekend. A rest day still gets nothing: SQL leaves it out.
//
// Pure: its one import is pure too. Unit-tested in workoutPush.test.ts.

import { stillOpenPush } from "./stillOpen.ts";

export const PAUSE_AFTER = 3;
export const PAUSE_DAYS = 30;
/** Reminders to someone who has never trained, and the least time between them. */
export const FIRST_MAX = 2;
const FIRST_GAP_MS = 40 * 3_600_000;
/** A weekday counts as a training day when they trained on it this often in the last 4 weeks. */
export const HABIT_MIN = 2;
/** Newer than this: no weekday habit to read yet, so a day's rest is enough. */
const NEW_DAYS = 21;

export type WorkoutFacts = {
  /** Their local day, YYYY-MM-DD. */
  today: string;
  /** The plan (or Drona, or they) put a session on this day. False: only the next routine in their rotation. */
  scheduled: boolean;
  /** Local days with a session, the last five weeks. */
  trained: string[];
  /** Their first session ever, or null. */
  first_trained: string | null;
  /** The last reminders since they set it, newest first. */
  recent: { sent_at: string; used: boolean }[];
  /** Sessions their week asks for, and how many are done since Monday. Absent or null: not known. */
  week_goal?: number | null;
  week_done?: number;
  now: string;
};

export type WorkoutReason = "send" | "first" | "trained_today" | "not_training_day" | "paused" | "first_done" | "too_soon";

const DAY_MS = 86_400_000;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const isWeekend = (day: string) => weekday(day) === 6 || weekday(day) === 0;
const dayNum = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);

/** One session is left and the week (Monday to Sunday) has two days or fewer to go. */
export function weekLeft(f: Pick<WorkoutFacts, "today" | "week_goal" | "week_done">): boolean {
  const goal = f.week_goal ?? 0;
  return isWeekend(f.today) && goal >= 2 && f.week_done === goal - 1;
}

export function decideWorkout(f: WorkoutFacts): WorkoutReason {
  const today = dayNum(f.today);
  const days = new Set(f.trained.map(dayNum));
  if (days.has(today)) return "trained_today";
  const sinceLast = f.recent.length ? Date.parse(f.now) - Date.parse(f.recent[0].sent_at) : Infinity;

  // No training days to read yet, so any day but a rest day will do: SQL has
  // already left out a planned rest and a rest pick.
  if (!f.first_trained) {
    if (f.recent.length >= FIRST_MAX) return "first_done";
    return sinceLast < FIRST_GAP_MS ? "too_soon" : "first";
  }
  if (f.recent.length >= PAUSE_AFTER && f.recent.slice(0, PAUSE_AFTER).every((r) => !r.used) && sinceLast < PAUSE_DAYS * DAY_MS) {
    return "paused";
  }
  if (!f.scheduled) {
    const sameWeekday = [7, 14, 21, 28].filter((n) => days.has(today - n)).length;
    const isNew = today - dayNum(f.first_trained) < NEW_DAYS;
    // On Sunday only if Saturday had no reminder.
    const lastCall = weekLeft(f) && (weekday(f.today) === 6 || sinceLast >= FIRST_GAP_MS);
    if (!lastCall && sameWeekday < HABIT_MIN && !(isNew && !days.has(today - 1))) return "not_training_day";
  }
  return "send";
}

export type Session = {
  session: string;
  exercises: number;
  /** The first exercise's heaviest set last time, or null. */
  lift: { name: string; weight_kg: number; reps: number } | null;
  unit: string;
  /** A session of the plan that was up on an earlier day, on the first day after (stillOpen.ts). */
  still_open?: boolean;
};

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const weight = (kg: number, unit: string) =>
  unit === "lbs" ? `${Math.round((kg / 0.45359237) * 10) / 10} lbs` : `${Math.round(kg * 100) / 100} kg`;
const count = (n: number) => `${n} exercise${n === 1 ? "" : "s"}`;

/** Coach voice: short, true, about the session only. The words change from one day to the next. */
export function workoutWords(s: Session, first: boolean, today: string, week?: { goal: number; done: number } | null): { title: string; body: string } {
  const name = cut(s.session.replace(/\s+/g, " ").trim(), 36);
  const size = s.exercises > 0 ? count(s.exercises) : null;
  if (first) {
    return {
      title: "Your first session is ready",
      body: size ? `${name}, ${size}. Open it and I'll take you through it set by set.` : `${name}. Open it and I'll take you through it set by set.`,
    };
  }
  if (s.still_open) return stillOpenPush(name);
  const turn = dayNum(today);
  if (week) {
    const done = `${week.done} of ${week.goal} done.`;
    return { title: "One session left this week", body: [`${done} ${name} today finishes your week.`, `${done} Do ${name} today and your week is complete.`][turn % 2] };
  }
  const title = `Today: ${name}`;
  if (s.lift) {
    const last = `${cut(s.lift.name, 40)}, ${weight(Number(s.lift.weight_kg), s.unit)} for ${Number(s.lift.reps)} last time.`;
    return { title, body: [`${last} Let's go and match it.`, `${last} Ready when you are.`, `You start with ${last}`][turn % 3] };
  }
  const lead = size ? `${size[0].toUpperCase()}${size.slice(1)}. ` : "";
  return { title, body: `${lead}${["Ready when you are.", "Your session is set up.", "Open it and start with the first set."][turn % 3]}` };
}
