// "Cardio is still open this week" (drona-push): one message a week, on Saturday
// or Sunday afternoon. Rules and words only, no model. SQL
// (get_cardio_push_candidates) already picked people whose running phase has a
// cardio goal they have not reached, and who may get a push now.
//
// The goal belongs to the week, so any day counts and nothing is ever "missed".
// Not sent: they did cardio today; or more sessions are open than a weekend can
// hold, when a message would only press them.
//
// Pure: no imports. Unit-tested in cardioPush.test.ts.

/** The person's own clock: from 16:00 until 19:00, time left to go out today, or tomorrow on a Saturday. */
export const CARDIO_FROM_HOUR = 16;
export const CARDIO_UNTIL_HOUR = 19;
export const LEFT_MAX = 2;

export type CardioFacts = {
  /** Monday of their week, YYYY-MM-DD: the message's key, so it goes out once a week. */
  week: string;
  goal: number;
  /** Finished sessions with a timed cardio exercise since Monday. */
  done: number;
  done_today: boolean;
};

export type CardioReason = "send" | "goal_met" | "done_today" | "too_many_left";

export function decideCardio(f: CardioFacts): CardioReason {
  const left = f.goal - f.done;
  if (left <= 0) return "goal_met";
  if (f.done_today) return "done_today";
  return left > LEFT_MAX ? "too_many_left" : "send";
}

export function cardioWords(f: Pick<CardioFacts, "goal" | "done">): { title: string; body: string } {
  const left = f.goal - f.done;
  const title = left === 1 ? "One cardio session left this week" : `${left} cardio sessions left this week`;
  const lead = f.done > 0 ? `${f.done} of ${f.goal} done. ` : "";
  return { title, body: `${lead}A walk, a swim, a game: whatever you enjoy counts, on any day.` };
}

/** The tap opens home, where the cardio goal is. `kind` says which message it was. */
export const cardioTarget = () => ({ type: "drona", kind: "cardio", screen: "home" }) as const;
