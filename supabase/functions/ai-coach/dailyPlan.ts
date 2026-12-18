/**
 * The story behind the TODAY card, for the people Drona plans a week for
 * (drona-today): how it works, what this week rests on, and what each morning
 * decided and why. user_context.schedule.week_plan says WHAT is planned and is
 * always there; this answers "why" and "how", so it waits behind
 * coach_get_user_details (section daily_plan, userContextLean.ts).
 *
 * Pure. Read in weekPlanRead.ts.
 */

// deno-lint-ignore no-explicit-any
type Any = any;

export interface WeekRow { plan: Any; trace: Any }
/** One morning of drona_day_plans, newest first. */
export interface MorningRow { day: string; week_id: number; plan: Any; trace: Any }

/** Kept true to drona-today/run.ts (hours, one decision a day) and _shared/todayNews.ts (what counts as new). */
export const HOW_IT_WORKS =
  "You plan this person's training in two steps. Once a plan week, early in the morning of its first day, you read " +
  "their goal, the program phase, their last 4 weeks of training, their recovery and what they told you, and write " +
  "every session of the week. Then each morning, between 3:00 and 10:00 their time, the app checks what is new since " +
  "the last decision: something they said, a session missed, swapped or cut short, long cardio, 5 days without " +
  "training, or a bad night. Nothing new: the day stays as planned. Something new: you decide again and make the " +
  "smallest change that does the job, and a second check reads the result against their own words. One bad night " +
  "alone changes nothing. There is one decision a day, so what they tell you now is read the next morning; to " +
  "change today, offer a card. What they told you counts for the days it was about, and pain counts until they say " +
  "it is gone. A day they set themselves is never changed. The week is written again early when they start a new " +
  "program, or when you judged in the morning that it no longer fits.";

const DECIDED: Record<string, string> = {
  hand: "They set this day themselves, so you left it alone.",
  done: "They had already trained, so there was nothing to decide.",
  plan: "The day stayed as the week plan had it.",
  drona: "Something was new, and you decided the day again.",
  safe: "You kept the planned day without the part that was in doubt.",
  ask_first: "They may be hurt, so you offered no workout until they say how it feels.",
};

/** "[S2]" and "[M3, M4]" are labels of the planning page; they mean nothing to the person. */
const plain = (t: unknown) => String(t ?? "").replace(/\s*\[[A-Z]\d+(?:,\s*[A-Z]\d+)*\]/g, "").trim();
const has = <T>(key: string, list: T[]) => (list.length > 0 ? { [key]: list } : {});

const told = (words: unknown) => (Array.isArray(words) ? words as Any[] : []).map((w) => ({
  they_meant: plain(w.means),
  what_you_did: plain(w.used),
  ...(w.until ? { counts_until: w.until } : w.lasts === "until_they_say" ? { counts_until: "they say it changed" } : {}),
}));
const conclusions = (list: unknown) => (Array.isArray(list) ? list as Any[] : []).map((r) => ({
  you_think: plain(r.says), because: plain(r.because), how_sure: r.sure, until: r.until,
}));

/** What the day held. Left out when the row does not say. */
function sessionOf(plan: Any): string | undefined {
  if (plan.workout?.name) return plan.workout.name;
  if (plan.by === "ask_first") return "none yet";
  if (plan.by === "done") return "already done";
  // Their own day names its session on the card; a week session may come without its workout.
  if (plan.by === "hand" || plan.session) return undefined;
  return "rest";
}

export function dailyPlanStory(week: WeekRow, mornings: MorningRow[]): Record<string, unknown> {
  const p = week.plan;
  return {
    how_it_works: HOW_IT_WORKS,
    this_week: {
      made_on: p.made_on,
      until: p.ends_on,
      focus: p.focus,
      ...has("what_they_told_you", told(week.trace?.words)),
      ...has("your_conclusions", conclusions(p.readings)),
      ...has("if_something_changes", (p.if_then ?? []).map(plain)),
      ...(p.question ? { you_wanted_to_ask: p.question.ask } : {}),
    },
    ...has("mornings", mornings.map(({ day, plan, trace }) => ({
      day,
      decided: DECIDED[plan.by] ?? plan.by,
      session: sessionOf(plan),
      why: plain(plan.card),
      ...has("what_was_new", (trace?.news ?? []).map((n: Any) => (n.kind === "words" ? "They told you something." : plain(n.text)))),
      ...has("what_they_told_you", told(trace?.words)),
      // A failed answer keeps its faults in what_happened: those are for us.
      ...(plan.by === "drona" && trace?.what_happened ? { how_you_read_the_last_days: plain(trace.what_happened) } : {}),
      ...(plan.by === "drona" ? has("your_conclusions", conclusions(plan.readings)) : {}),
      ...(plan.question ? { you_wanted_to_ask: plan.question.ask } : {}),
      ...(plan.remake_week ? { week: "You judged that the week no longer fits, so it is written again the next morning." } : {}),
    }))),
    note: "Conclusions are your own reading, not something they said: say them as a guess, with the reason. " +
      "what_they_told_you is how you read their words; if they say you got it wrong, they are right. The app does " +
      "not show them your questions yet, so you may ask one here. Take only what the question is about: 'how do you " +
      "decide?' is the two steps and one example from their own week, in under 120 words, and 'why this day?' is the " +
      "reason in a sentence or two. The rest can wait until they ask.",
  };
}
