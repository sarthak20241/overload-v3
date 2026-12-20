// The rest of the app, for the food box's one agent (foodOne.ts load_app_data).
//
// The food box knows food. A question like "did I train today, should I eat
// more?" needs the person's training or plan. The agent is shown this short
// list of topics on every message (a few words each), and reads one only when
// a question needs it. The data is the same read the chat gets
// (get_user_coach_context), cut by topic.

export interface AppTopic {
  id: string;
  about: string;
  /** The sections of the user context this topic returns. */
  keys: string[];
}

export const APP_TOPICS: AppTopic[] = [
  { id: "profile", about: "their goal, body weight, height, age, diet and training preferences", keys: ["profile", "units"] },
  { id: "nutrition", about: "calorie and macro targets, today's totals, recent days' averages", keys: ["nutrition"] },
  { id: "training", about: "recent workouts, best lifts, weekly volume, saved routines", keys: ["activity", "top_lifts", "weekly_volume", "active_routines", "training_inactive"] },
  { id: "plan", about: "their goal plan with its phases, the week's schedule, recent plan changes", keys: ["program", "schedule", "recent_plan_changes"] },
  { id: "recovery", about: "sleep, steps, readiness and body measurements", keys: ["recovery", "body_measurements"] },
  { id: "notes", about: "what Drona remembers about them: injuries, diet rules, likes", keys: ["memory", "memory_more"] },
];

/** What a result may weigh, so one read cannot flood the model's context. */
export const APP_TOPIC_MAX_CHARS = 6000;

/** One topic's sections of the user context. Sections the context does not
 *  have are named in `missing`, so the model says so instead of guessing. */
export function readAppTopic(context: unknown, topic: string): unknown {
  const t = APP_TOPICS.find((x) => x.id === topic);
  if (!t) return { error: "There is no such topic." };
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    return { error: "Their data could not be read just now. Say so; do not guess." };
  }
  const ctx = context as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const k of t.keys) {
    if (ctx[k] === undefined || ctx[k] === null) missing.push(k);
    else out[k] = ctx[k];
  }
  if (!Object.keys(out).length) return { topic, empty: true, note: "They have nothing recorded here yet." };
  const text = JSON.stringify(out);
  if (text.length > APP_TOPIC_MAX_CHARS) {
    return { topic, cut: true, data: text.slice(0, APP_TOPIC_MAX_CHARS), note: "Cut for length. Answer from what is here, and say when the answer may be past the cut." };
  }
  return { topic, data: out, ...(missing.length ? { missing } : {}) };
}
