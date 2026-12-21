/**
 * Cardio a person asked for INSIDE their sessions, and a plan that lost it.
 *
 * A user asked in the plan chat for 30 minutes of treadmill after every lifting
 * session. Drona agreed, saved it to memory, and built the plan three times
 * without it. The prompt now says to write it as a line of the session; this is
 * the check behind the prompt: a plan with no cardio at all goes back once.
 *
 * Cardio they do away from these sessions is not a miss: it stays out of the
 * plan by design (generatePlan.ts EQUIPMENT_RULE). So only words that put it in
 * the session count, and the last message about cardio wins.
 *
 * Pure: no I/O. Covered by cardioAsk.test.ts.
 */

const CARDIO = String.raw`(?:cardio|hiit|treadmill|runs?(?! (?:out|late|short|through|into))|running|jog|jogging|sprints?|incline walk|walk|walking|bike|cycling|spin|elliptical|cross ?trainer|stair ?master|stair climber|stepper|rower|rowing machine|skipping|jump rope|conditioning)`;
const LIFT = String.raw`(?:strength|weights?|lift(?:s|ing)?|sessions?|workouts?|training|resistance)`;
/** Words that put the cardio in the same visit as the lifting. */
const INSIDE = [
  // After what matters: "treadmill after weights", never "I run after work".
  new RegExp(String.raw`\b${CARDIO}\b[^.!?\n]{0,60}\b(?:after|before|following)\b[^.!?\n]{0,30}\b(?:${LIFT}|(?:leg|arm|push|pull|upper|lower|chest|back|gym) day)\b`),
  new RegExp(String.raw`\b${CARDIO}\b[^.!?\n]{0,60}\b(?:at the end|at the start of|to finish)\b`),
  new RegExp(String.raw`\b(?:after|before|following|finish(?:ing)?|end|start)\b[^.!?\n]{0,60}\b${LIFT}\b[^.!?\n]{0,60}\b${CARDIO}\b`),
  new RegExp(String.raw`\b${LIFT}\b[^.!?\n]{0,60}\b(?:then|followed by|plus|and then|finish(?:ing)? with|ending? with)\b[^.!?\n]{0,60}\b${CARDIO}\b`),
  new RegExp(String.raw`\b(?:add|include|put|want|need|with|have)\b[^.!?\n]{0,60}\b${CARDIO}\b[^.!?\n]{0,60}\b(?:in|into|to|on|at)\b[^.!?\n]{0,30}\b(?:each|every|all|both|the plan|my plan|the (?:session|workout|routine)s?|my (?:session|workout|routine)s?|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b`),
  new RegExp(String.raw`\b${CARDIO}\b[^.!?\n]{0,40}\b(?:each|every|all (?:\w+ )?)\s?(?:session|workout|training day|gym day|days|sessions)\b`),
];
/** Words that take it out again, or keep it out of these sessions. A comma ends
 *  a "no" ("no days off, 30 min treadmill"), and "no more than 30 min" is a limit. */
const NOT = new RegExp(String.raw`\b(?:no(?! (?:more|less|longer) than)|without|skip|drop|remove|delete|take out|leave out|less(?! than)|don'?t want|do not want|don'?t need|hate|instead of)\b[^.,;:!?\n]{0,30}\b${CARDIO}\b|\b${CARDIO}\b[^.!?\n]{0,60}\b(?:outside (?:of )?(?:the|my|these)|separately|on my own|by myself|on (?:my )?(?:rest|off|other|non)[ -]|elsewhere)`);

/** The words that ask for cardio in the sessions, or null. Oldest message first. */
export function cardioAsk(messages: (string | null | undefined)[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const text = (messages[i] ?? "").replace(/[’‘]/g, "'").toLowerCase();
    if (!new RegExp(String.raw`\b${CARDIO}\b`).test(text)) continue;
    if (NOT.test(text)) return null;
    if (INSIDE.some((re) => re.test(text))) return (messages[i] as string).replace(/\s+/g, " ").trim().slice(0, 200);
    // About cardio, but not where it goes ("make it 30 min"): look further back.
  }
  return null;
}

const CARDIO_NAME = /\b(?:cardio|hiit|treadmill|running|run|jog(?:ging)?|sprints?|walk(?:ing)?|bike|cycling|elliptical|stair ?(?:master|climber|mill)|stepmill|stepper|rower|rowing (?:machine|ergometer)|rowing, stationary|row erg|ski erg|skating|jump(?:ing)? rope|rope jumping|swim(?:ming)?)\b/i;
/** Lifts, carries and drills with a cardio word in the name ("Farmer's Walk"). In the catalog "Air Bike" is a crunch. */
const NOT_CARDIO_NAME = /\b(?:lunges?|carry|walk-?outs?|plank|crab|bear|crawl|farmer'?s?|suitcase|waiter'?s?|yoke|sled|band(?:ed)?|monster|lateral|hand|duck|toe|heel|squats?|air bike|bench|chest|drill|hop)\b/i;
const minutesOf = (reps: unknown): number => {
  const m = /^\s*(\d+(?:\.\d+)?)(?:\s*-\s*\d+(?:\.\d+)?)?\s*(s|min)\b/i.exec(String(reps ?? ""));
  return m ? Number(m[1]) / (m[2].toLowerCase() === "s" ? 60 : 1) : 0;
};
/** 12 x 1 min is 12 minutes of cardio. */
const allMinutes = (e: { reps?: unknown; sets?: unknown }): number => minutesOf(e.reps) * Math.max(1, Number(e.sets) || 1);

export function isCardioLine(e: { name?: unknown; reps?: unknown }): boolean {
  const name = String(e.name ?? "");
  return (CARDIO_NAME.test(name) && !NOT_CARDIO_NAME.test(name))
    || (/^\s*\d+(?:\.\d+)?\s*(?:km|mi)\b/i.test(String(e.reps ?? "")));
}

/** A cardio line long enough to be the cardio they asked for, not a warm-up: 10 minutes in all its sets, or a distance of 1 km or more. */
export const isLongCardio = (e: { name?: unknown; reps?: unknown; sets?: unknown }): boolean =>
  isCardioLine(e) && (allMinutes(e) >= 10 || Number(/^\s*(\d+(?:\.\d+)?)\s*(?:km|mi)\b/i.exec(String(e.reps ?? ""))?.[1] ?? 0) >= 1);

type Exercise = { name?: unknown; reps?: unknown; sets?: unknown };
const exercisesOf = (input: Record<string, unknown>): Exercise[] => {
  const one = (w: unknown) => {
    const list = (w as { exercises?: unknown } | null)?.exercises;
    // Straight from the model: an entry can be null.
    return Array.isArray(list) ? list.filter((e): e is Exercise => !!e && typeof e === "object") : [];
  };
  return Array.isArray(input.workouts) ? input.workouts.flatMap(one) : one(input);
};

/** A 5 minute warm-up walk is not the 30 minutes they asked for. A line with no time counts. */
function answers(e: Exercise, asked: string): boolean {
  if (!isCardioLine(e)) return false;
  const total = allMinutes(e);
  const wanted = Number(/(\d+)\s*-?\s*min/i.exec(asked)?.[1] ?? 10);
  return total === 0 || total >= Math.min(10, wanted);
}

/** What they asked for, when the plan or workout has none of it on any day. */
export function cardioLeftOut(tool: string, input: Record<string, unknown>, messages: string[]): string | null {
  if (tool !== "generate_plan" && tool !== "generate_workout") return null;
  const list = exercisesOf(input);
  if (list.length === 0) return null;
  const asked = cardioAsk(messages);
  return asked && !list.some((e) => answers(e, asked)) ? asked : null;
}

/** The answer that goes back to the model with a plan that lost it. */
export function cardioSendBack(tool: string, asked: string): Record<string, unknown> {
  return {
    shown: false,
    reason: `The ${tool === "generate_plan" ? "plan" : "workout"} was not shown. It does not have the cardio the user asked for in their sessions: "${asked}"`,
    next: `Call ${tool} again now, the same, with that cardio as its own exercise line on every day they asked for, in the order they asked (after the lifting unless they said otherwise), its time or distance in reps ("30min", "5km"). If they have changed their mind since, send it again as it was. Do not repeat the sentence you already wrote, and do not mention this check.`,
  };
}
