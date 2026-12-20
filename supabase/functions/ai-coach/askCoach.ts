// ask_coach: the one small tool that opens the rest of the app to the food box.
// Its definition and the rule for calling it, apart from what answers it
// (foodBarCoach.ts), so the food agent can hold the tool without loading the
// chat's prompt.

export interface CoachCard { name: string; input: Record<string, unknown> }

export interface CoachAnswer {
  text: string;
  /** A change the user confirms. Never applied here. */
  card: CoachCard | null;
}

export interface CoachAsk {
  /** The part of the message that is for the coach. */
  question: string;
  /** The answer goes to the user as it is. False: the food agent reads it and
   *  answers itself, and no card can ride along. */
  whole: boolean;
}

/** Null: the coach could not answer (a failed call). Never throws. */
export type FoodBarCoach = (ask: CoachAsk) => Promise<CoachAnswer | null>;

export const ASK_COACH = "ask_coach";
export const ASK_COACH_TOOL = {
  name: ASK_COACH,
  description:
    "Hand a question or request to Drona's full coach, who can see and change everything else in this app: the user's calorie and " +
    "macro targets and what is left today, weight, goal and plan, today's workout, routines, training history, sleep, steps, " +
    "reminders, settings, and how any part of the app works.",
  input_schema: {
    type: "object",
    properties: {
      question: { type: "string", description: "What the user asks or wants done, in their own words, complete on its own." },
    },
    required: ["question"],
  },
};

/** The same tool for the food agent, which may have food to handle too. */
export const ASK_COACH_AGENT_TOOL = {
  ...ASK_COACH_TOOL,
  input_schema: {
    ...ASK_COACH_TOOL.input_schema,
    properties: {
      ...ASK_COACH_TOOL.input_schema.properties,
      whole_message: {
        type: "boolean",
        description: "true when the message asks for nothing else: the coach then answers the user directly and you are done. " +
          "false when there is also food to log, change or save: you get the answer back and finish both.",
      },
    },
    required: ["question", "whole_message"],
  },
};

/** When to call it. One rule for both holders. */
export const ASK_COACH_RULE =
  "You see only food here. For anything that depends on this user's targets, calories left, weight, plan, workouts or settings, for how " +
  "the app works, or for a change anywhere in the app (a weigh-in, a target, a workout, a reminder), call ask_coach. Never say you " +
  "cannot see it or do it, never guess it, and never send the user to another screen or to Chat for it. " +
  "Answer greetings, thanks, what this box can do, food already in the diary, and general food facts (\"is rice bad for cutting\") yourself, " +
  "without ask_coach.";

export const ASK_COACH_AGENT_NOTE = ASK_COACH_RULE +
  " Food still goes through your own tools. With whole_message false, put the coach's answer in the line the user reads: in `reply` " +
  "beside a card change, else in the `summary` of your finish.";

/**
 * A food log that also asks about the app ("had 2 eggs, how many calories do I
 * have left?"). Quick and Auto log it with no agent, so the question would go
 * unanswered. Read in code, so a plain log costs nothing: it has to ask, and
 * name something the app holds. A miss is today's behaviour.
 */
export function asksBesideFood(text: string): boolean {
  // A change asked for beside the food ("I weigh 78.2, log it. Ate 3 idli").
  if (/\bi weigh(?:ed)?\b(?! (?:it|the|out|them|my|(?:about |around |~)?\d+(?:[.,]\d+)? ?(?:g|gms?|grams?|ml|oz))\b)|\bmy weight\b(?! ?(?:watchers|gain|loss))|\b(?:move|change|set|update|skip|raise|lower) (?:my|today['’]?s|tomorrow['’]?s) (?:\w+ )?(?:workout|session|goal|target|calories|plan|routine)\b/i.test(text)) return true;
  const asks = /\?|\bhow (?:many|much)\b|\bkitn[aie]\b/i.test(text);
  // "Post gym shake" and "meal plan bar" name the food or when it was eaten, not the app.
  const rest = text.replace(/\b(?:pre|post|after|before)[- ]?(?:my |the )?(?:gym|work ?out|training)\b|\b(?:gym|work ?out|training|weight (?:gain|loss)) (?:shake|snack|meal|drink|bar|food)s?\b|\bmeal plan\b/gi, " ");
  return asks && /\b(?:left|remaining|remain|goal|target|limit|budget|(?:am i|i'?m|i’m|go|going|went|me) over|over (?:for )?(?:my|today)|enough|my macros?|workout|train(?:ing)?|gym|weigh(?:t|ing)?|plan|phase|bach[aie])\b/i.test(rest);
}

/** The question for the coach when this message's food is on a new card. */
export function besideFoodQuestion(text: string, items: { food_name: string; kcal: number; protein_g: number }[]): string {
  const foods = items.map((i) => `${i.food_name} ${Math.round(i.kcal)} kcal, ${Math.round(i.protein_g)} g protein`).join("; ");
  return `${text}\n(The box has put the food in this message on a card, not yet counted in today's numbers: ${foods}. Answer only the rest of the message, with this food counted. Do not say if the food is in the diary or not.)`;
}

/** The coach could not answer: true, and it says what to do. */
export const COACH_FAILED_REPLY = "I could not get to that just now. Ask me again in a moment.";
