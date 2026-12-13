// The evening food message (drona-push): nothing is logged today. Rules and
// words only, no model. SQL (get_food_day_candidates) already picked people who
// can use the app, have a phone, left the food switch on, are inside the
// evening hour on their own clock, and keep to the limits (push_blocks).
//
// It goes on the first MAX_QUIET evenings after their last food day, then
// stops until they log again. So someone who does not care for it gets three,
// not one a day. Who never logged food gets none.
//
// Pure: no imports. Unit-tested in foodDayPush.test.ts.

/** Local hours it may go: from 20:00 up to (not at) 21:00. */
export const EVENING_FROM_HOUR = 20;
export const EVENING_UNTIL_HOUR = 21;
export const MAX_QUIET = 3;

const dayNum = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

/** `last`: their newest local day with food on it, today or before. */
export function decideFoodDay(f: { today: string; last: string }): "send" | "logged_today" | "quiet_too_long" {
  const quiet = dayNum(f.today) - dayNum(f.last);
  if (quiet <= 0) return "logged_today";
  return quiet <= MAX_QUIET ? "send" : "quiet_too_long";
}

// Coach voice: an easy next step. No guilt, no numbers.
const WORDS: { title: string; body: string }[] = [
  { title: "Nothing logged today yet", body: "Tell me what you ate and I'll work out the numbers. A rough guess is fine." },
  { title: "What did you eat today?", body: "Write it the way you'd text a friend. I'll do the rest." },
  { title: "Still time to log today", body: "Start with your last meal. One line is enough." },
  { title: "Quick food check", body: "Your food log is empty today. Add what you remember and I'll fill in the numbers." },
];

/** The words change every evening. */
export const foodDayWords = (today: string): { title: string; body: string } => WORDS[dayNum(today) % WORDS.length];

/** `type` is the food check-in's, so an app from before this push opens Nutrition too. `kind` names the push_sends row. */
export const foodDayTarget = () => ({ type: "food_lapse", kind: "food_day", screen: "nutrition" }) as const;
