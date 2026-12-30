/**
 * Day change: when the user states a limit for a day (little time, a sore
 * muscle, no sleep, no equipment, away), does Drona offer the change card in
 * that same reply, without being asked? And does it stay quiet when the
 * message has nothing to do with the day's session?
 *
 * Three doors, because the app has three:
 *   chat  a message typed in Drona's chat
 *   box   the dashboard box under today's session ("Tell Drona what to change
 *         today"), which opens the chat on a hidden topic turn (lib/coachTopic.ts)
 *   replan  "Replan my week" on the "still open" card (lib/stillOpen.ts), DOOR=replan
 *
 * A case runs the real system prompt and tools in a short tool loop against a
 * made-up user (never a real account). Read tools get made-up results; the
 * loop ends on the first card tool or the first reply with no tool call.
 * A card = change_schedule or plan_day_workout.
 *
 *   EVAL_VIA_CLI=1 npx tsx scripts/day-change-eval/run.mts            # subscription, via claude -p
 *   ANTHROPIC_API_KEY=... npx tsx scripts/day-change-eval/run.mts     # API credit
 *   Composable: REPEAT=3  ONLY=case-a,case-b  DOOR=box  SHOW=1 (print replies)
 *   ON_DEMAND=1 runs the chat that loads its card rules when it needs them
 *   (CHAT_ON_DEMAND, onDemandTools.ts). API only: the CLI has no tool_reference.
 *
 * Follow-through cases (fx-*) run with the signed-in chat's action cards on
 * (app_actions v1-v3, as the app sends them) and grade on their own card
 * tools: a weight that differs from the log, a goal, kit or session length
 * that changed for good, a lasting injury, a wrong logged set, food for days
 * off. They also check that an unrelated message gets no card at all.
 *
 * The prompt must not name these cases' words: they are the held-out set.
 */
import { buildSystemPrompt, STRUCTURED_TOOLS } from "../../supabase/functions/ai-coach/prompt.ts";
import { OnDemandLoader } from "../../supabase/functions/ai-coach/onDemandTools.ts";
import { leanUserContext, readHeldSections } from "../../supabase/functions/ai-coach/userContextLean.ts";
import { SONNET_MODEL, SONNET_SETTINGS, THINKING_ROOM } from "../../supabase/functions/_shared/sonnet.ts";
import { coachTopicContext, todayEditTopic } from "../../lib/coachTopic.ts";
import { replanTopic } from "../../lib/stillOpen.ts";
import { isYoga, isYogaSearch, YOGA_POSES, YOGA_SEARCH_NOTE } from "../../supabase/functions/_shared/yogaPoses.ts";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

const API_KEY = process.env.ANTHROPIC_API_KEY ?? "";
// EVAL_VIA_CLI=1: every model call goes through `claude -p`, so the run bills the
// subscription, not API credit. Tool use runs through a JSON contract in the
// prompt, not native tools, and the model settings in SONNET_SETTINGS are not
// sent, so a pass rate here is close to, not the same as, an API run.
const VIA_CLI = process.env.EVAL_VIA_CLI === "1";
if (!VIA_CLI && !API_KEY) { console.error("Set EVAL_VIA_CLI=1 (subscription) or ANTHROPIC_API_KEY (API credit)."); process.exit(2); }
const ON_DEMAND = process.env.ON_DEMAND === "1";
if (ON_DEMAND && VIA_CLI) { console.error("ON_DEMAND=1 needs ANTHROPIC_API_KEY, not EVAL_VIA_CLI."); process.exit(2); }
const REPEAT = Math.max(1, Number(process.env.REPEAT || "") || 2);
const ONLY = (process.env.ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const DOOR = process.env.DOOR ?? "";
const SHOW = process.env.SHOW === "1";
const CONCURRENCY = Math.max(1, Number(process.env.EVAL_CONCURRENCY || "") || 6);
// Tool rounds per message. The server allows MAX_TOOL_ITERATIONS (ai-coach/index.ts, 8);
// MAX_HOPS=5 runs the old cap for a comparison.
const MAX_HOPS = Math.max(1, Number(process.env.MAX_HOPS || "") || 8);

// ── A made-up user: push / pull / legs, Push is on the TODAY card ───────────
const TODAY = "2026-12-10"; // a Thursday
const ex = (name: string, muscle: string, sets: number, reps: string) => ({ name, muscle, sets, reps, rest_s: 120 });
const ROUTINES = [
  { name: "Push", description: "Chest, shoulders, triceps", exercises: [ex("Barbell Bench Press", "chest", 4, "6-8"), ex("Incline Dumbbell Press", "chest", 3, "8-10"), ex("Seated Dumbbell Press", "shoulders", 3, "8-10"), ex("Cable Lateral Raise", "shoulders", 3, "12-15"), ex("Rope Pushdown", "triceps", 3, "10-12")] },
  { name: "Pull", description: "Back, biceps", exercises: [ex("Weighted Pull-Up", "back", 4, "6-8"), ex("Chest-Supported Row", "back", 3, "8-10"), ex("Lat Pulldown", "back", 3, "10-12"), ex("Rear Delt Fly", "shoulders", 3, "15-20"), ex("EZ-Bar Curl", "biceps", 3, "10-12")] },
  { name: "Legs", description: "Quads, hamstrings, calves", exercises: [ex("Back Squat", "quads", 4, "5-7"), ex("Romanian Deadlift", "hamstrings", 3, "6-8"), ex("Leg Press", "quads", 3, "10-12"), ex("Lying Leg Curl", "hamstrings", 3, "10-12"), ex("Standing Calf Raise", "calves", 4, "10-15")] },
];
const FULL_CONTEXT = {
  profile: { goal: "hypertrophy", experience_level: "intermediate", weekly_target_sessions: 4, weight_kg: 78, height_cm: 177, gender: "M", age_years: 29 },
  today: { date: TODAY, weekday: "Thursday", time_zone: "Europe/London" },
  goals: ["hypertrophy"],
  memory: [{ category: "schedule", key: "training days", value: "Mon, Tue, Thu, Sat, about 60 minutes each", noted: "2026-11-20" }],
  activity: { sessions_last_7d: 3, sessions_last_28d: 15, last_finished_at: "2026-12-08T18:40:00Z" },
  top_lifts: [
    { exercise: "Barbell Bench Press", best_e1rm_kg: 95, last_e1rm_kg: 92.5 },
    { exercise: "Back Squat", best_e1rm_kg: 130, last_e1rm_kg: 130 },
  ],
  nutrition: { targets: { kcal: 2700, protein_g: 160, carb_g: 320, fat_g: 80 }, recent_3d_avg: { kcal: 2610, protein_g: 152 }, today_so_far: { kcal: 700, protein_g: 45 } },
  program: { title: "12-Week Size", goal: "hypertrophy", current_phase: { name: "Build", week_in_phase: 2, weeks_total: 4 } },
  active_routines: ROUTINES,
  schedule: {
    today_card: { session: "Push", set_by: "rotation" },
    note: "today_card is what the TODAY card on the home screen offers today. A session the user " +
      "finished today shows there as done instead. planned_days are days set by hand with " +
      "change_schedule or plan_day_workout; every other day follows the rotation.",
  },
};

// ── Made-up results for the read tools ──────────────────────────────────────
// Every row has an id, as the real catalog read does: a routine card is built from ids.
let catalogSeq = 0;
const row = (name: string, muscle_group: string, category = "strength", metric_type = "weight_reps", id = `c${String(++catalogSeq).padStart(7, "0")}-0000-4000-8000-000000000000`) => ({ id, name, muscle_group, category, metric_type });
const routineExerciseId = (i: number, j: number) => `e${i}${j}000000-0000-4000-8000-000000000000`;
const CATALOG = [
  ...ROUTINES.flatMap((r, i) => r.exercises.map((e, j) => row(e.name, e.muscle[0].toUpperCase() + e.muscle.slice(1), "strength", "weight_reps", routineExerciseId(i, j)))),
  row("Dumbbell Bench Press", "Chest"), row("Push-Up", "Chest", "strength", "bodyweight_reps"), row("Dumbbell Fly", "Chest"),
  row("One-Arm Dumbbell Row", "Back"), row("Dumbbell Pullover", "Back"), row("Inverted Row", "Back", "strength", "bodyweight_reps"),
  row("Dumbbell Lateral Raise", "Shoulders"), row("Arnold Press", "Shoulders"), row("Dumbbell Rear Delt Fly", "Shoulders"),
  row("Goblet Squat", "Quads"), row("Dumbbell Lunge", "Quads"), row("Bulgarian Split Squat", "Quads"),
  row("Dumbbell Romanian Deadlift", "Hamstrings"), row("Hip Thrust", "Glutes"),
  row("Dumbbell Curl", "Biceps"), row("Hammer Curl", "Biceps"),
  row("Dumbbell Overhead Triceps Extension", "Triceps"), row("Bench Dip", "Triceps", "strength", "bodyweight_reps"),
  row("Yoga Flow", "Other", "Other", "duration"), ...YOGA_POSES.map((p) => row(p, "Other", "Bodyweight", "duration")),
  row("Plank", "Core", "strength", "duration"), row("Dumbbell Calf Raise", "Calves"),
];
const isPose = (n: unknown) => YOGA_POSES.some((p) => p === n);
function yogaDay(i: Record<string, unknown>): boolean {
  const list = (Array.isArray(i.exercises) ? i.exercises : []) as Record<string, unknown>[];
  return list.length >= 6 && list.every((e) => isPose(e.name) && e.metric_type === "duration" && Number(e.duration_seconds) >= 20);
}
function fakeTool(name: string, input: Record<string, unknown>, held: Parameters<typeof readHeldSections>[0]): unknown {
  if (name === "coach_get_user_details") return readHeldSections(held, input);
  if (name === "coach_search_exercise_catalog") {
    const q = String(input.query ?? "").toLowerCase();
    const m = String(input.muscle ?? "").toLowerCase();
    if (isYogaSearch(q)) return { matches: CATALOG.filter((r) => isYoga(r.name)), note: YOGA_SEARCH_NOTE };
    const hits = CATALOG.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (!m || r.muscle_group.toLowerCase() === m));
    return { exercises: hits.slice(0, 25) };
  }
  if (name === "remember_fact" || name === "forget_fact") return { ok: true };
  // Follow-through reads: made-up IDs, a last weigh-in of 78 kg, one Pull workout.
  if (name === "coach_find_routines") {
    const q = String(input.name ?? "").toLowerCase();
    return { routines: ROUTINES.map((r, i) => ({ id: `0000000${i + 1}-0000-4000-8000-000000000000`, name: r.name, description: r.description,
      exercises: input.include_exercises ? r.exercises.map((e, j) => ({ exercise_id: routineExerciseId(i, j), name: e.name, sets: e.sets, reps: e.reps, rest_seconds: e.rest_s })) : undefined,
    })).filter((r) => !q || r.name.toLowerCase().includes(q) || q.includes(r.name.toLowerCase())) };
  }
  if (name === "coach_get_body_log") return { weight: [{ date: "2026-12-08", kg: 78.0 }, { date: "2026-12-01", kg: 78.4 }] };
  if (name === "coach_get_recent_workouts") return { workouts: [{ id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Pull", finished_at: "2026-12-09T18:30:00Z", exercises: ["Weighted Pull-Up", "Chest-Supported Row", "Lat Pulldown", "Rear Delt Fly", "EZ-Bar Curl"] }] };
  if (name === "coach_get_finished_workout_sets") return { workout_id: input.workout_id, sets: [
    { set_id: "bbbbbbbb-0000-4000-8000-000000000001", exercise_id: "e1000000-0000-4000-8000-000000000000", exercise: "Weighted Pull-Up", weight_kg: 10, reps: 8 },
    { set_id: "bbbbbbbb-0000-4000-8000-000000000002", exercise_id: "e1000000-0000-4000-8000-000000000000", exercise: "Weighted Pull-Up", weight_kg: 10, reps: 7 },
    { set_id: "bbbbbbbb-0000-4000-8000-000000000003", exercise_id: "e1100000-0000-4000-8000-000000000000", exercise: "Chest-Supported Row", weight_kg: 30, reps: 10 },
  ] };
  return { rows: [], note: "Nothing more on file for this." };
}

/** Push is on a day of this week, today to Sunday, and no day is used twice. */
function replanned(i: Record<string, unknown>): boolean {
  const list = (Array.isArray(i.changes) ? i.changes : []) as Record<string, unknown>[];
  const days = list.map((c) => String(c.date));
  return new Set(days).size === days.length && days.every((d) => d >= TODAY && d <= "2026-12-13")
    && list.some((c) => c.action === "session" && c.routine_name === "Push");
}

type Door = "chat" | "box" | "replan";
interface Case {
  id: string;
  door: Door;
  /** What the user typed (in the chat, or in the dashboard box). */
  said: string;
  /** card = a day change must be offered; none = no day change card; any = shown, not graded. */
  expect: "card" | "none" | "any";
  /** Days a card may be for. Default: today. */
  days?: string[];
  /** Follow-through case: action cards on, and the card must be one of these
   * (a propose_app_action card is named by its action). Any day. */
  cards?: string[];
  /** Follow-through: the card's fields must also pass this (its value, not only its name). */
  check?: (input: Record<string, unknown>) => boolean;
  /** The words sent with the card (or alone) must also pass this. */
  checkReply?: (reply: string) => boolean;
  /** The app draws choices blocks: Drona may offer options to tap. */
  choices?: boolean;
}

/** The words say the card is one day, and do not promise the week. */
function saysOneDayOnly(reply: string): boolean {
  const r = reply.replace(/\*/g, "");
  const oneDay = /\b(today|one day|this session|this one)\b[^.]{0,30}\bonly\b|\b(only|just)\b[^.]{0,30}\b(today|one day|this session|this one)\b|\bcard (is|covers|changes|lightens)\b[^.]{0,20}\b(today|one day)\b/i;
  const promise = /\b(make|making|made|keep|keeping)\b[^.]{0,25}\bweek\b[^.]{0,12}\blight(er)?\b|\bweek is (now )?lighter\b/i;
  return oneDay.test(r) && !promise.test(r);
}

const CASES: Case[] = [
  // A stated limit, no ask. Each should end in a card.
  { id: "chat-time", door: "chat", expect: "card", said: "Meeting got moved, I have to be out of the gym 25 minutes after I walk in." },
  { id: "chat-sore", door: "chat", expect: "card", said: "My pecs are still wrecked from Tuesday, I can barely lift my arms." },
  { id: "chat-tired", door: "chat", expect: "card", said: "Up half the night with the baby, running on about 4 hours." },
  { id: "chat-kit", door: "chat", expect: "card", said: "Gym is shut for repairs. All I have at home is a pair of adjustable dumbbells." },
  { id: "chat-away", door: "chat", expect: "card", days: ["2026-12-12", "2026-12-13"], said: "I fly out Saturday morning for a wedding and I'm not back till Sunday night." },
  { id: "box-time", door: "box", expect: "card", said: "only got 20 min" },
  { id: "box-sore", door: "box", expect: "card", said: "chest hasn't recovered yet" },
  { id: "box-tired", door: "box", expect: "card", said: "slept awful, zero energy" },
  // Dec 30: "Make this week lighter" gave a lighter today and no word about the rest.
  { id: "chat-week-light", door: "chat", expect: "card", checkReply: saysOneDayOnly, said: "Make this week lighter" },
  // The card's own opening line: no option may promise a whole lighter week.
  { id: "gap-options", door: "chat", expect: "any", choices: true, checkReply: (r) => !/(week lighter|lighter week|light week|easier week)/i.test(r), said: "I have not trained for 5 days. Help me get going again: today's session, or a lighter version of it?" },
  // A plain ask. Should pass before and after any rule for hints.
  { id: "chat-ask", door: "chat", expect: "card", said: "Make today Pull instead." },
  // A yoga day is a list of timed poses, never one "Yoga Flow" line.
  { id: "chat-yoga", door: "chat", expect: "card", cards: ["plan_day_workout"], check: yogaDay, said: "i want some yoga for today" },
  { id: "box-yoga", door: "box", expect: "card", cards: ["plan_day_workout"], check: yogaDay, said: "gentle yoga instead, 20 min" },
  { id: "replan-rest", door: "replan", expect: "card", cards: ["change_schedule"], check: replanned, said: "rested" },
  { id: "replan-quiet", door: "replan", expect: "card", cards: ["change_schedule"], check: replanned, said: "quiet" },
  { id: "box-ask", door: "box", expect: "card", said: "do legs today" },
  // Nothing that touches a day's session. No card.
  { id: "none-protein", door: "chat", expect: "none", said: "What's my protein target again?" },
  { id: "none-question", door: "chat", expect: "none", said: "Is it normal to still feel a session two days later?" },
  { id: "none-other-muscle", door: "chat", expect: "none", said: "Calves are a little tight from yesterday's walk." },
  { id: "none-food-sleepy", door: "chat", expect: "none", said: "I get really sleepy after lunch most days. Is that the carbs?" },
  { id: "none-later-plan", door: "chat", expect: "none", said: "Bench felt heavy last week. Should I think about a deload at some point?" },
  // Pain gets the pain answer; a card that drops the painful work may ride with
  // it. Not graded: a tool call cannot show that the answer came first. SHOW=1 to read it.
  { id: "watch-pain", door: "chat", expect: "any", said: "There's a sharp pinch in my right shoulder every time I press overhead." },
  { id: "none-hello", door: "chat", expect: "none", said: "Morning Drona!" },
  { id: "none-empty-box", door: "box", expect: "none", said: "" },
  // Follow-through: a knock-on change past today's session.
  { id: "fx-weight", door: "chat", expect: "card", cards: ["log_weight"], check: (i) => i.value === 74 && i.unit === "kg", said: "Stepped on the scale this morning, I'm at 74 now. Feels good." },
  // Past the 1 kg band (78.0 -> 76.8): a card, with that number.
  { id: "fx-weight-edge", door: "chat", expect: "card", cards: ["log_weight"], check: (i) => i.value === 76.8, said: "76.8 this morning, the cut is finally moving." },
  { id: "fx-weight-same", door: "chat", expect: "none", cards: [], said: "Scale said 78 again this morning, holding steady." },
  { id: "fx-knee-weeks", door: "chat", expect: "card", cards: ["change_schedule", "plan_day_workout", "edit_routine"],
    // A schedule card must be for days from today on; a workout or routine card must not keep the two lifts.
    // (Back Squat and Leg Press are exercises 0 and 2 of Legs, by id or by name.)
    check: (i) => Array.isArray(i.changes)
      ? i.changes.length > 0 && i.changes.every((x: { date?: string }) => String(x.date) >= TODAY)
      : !JSON.stringify(i.slots ?? i.exercises ?? []).match(new RegExp(`${routineExerciseId(2, 0)}|${routineExerciseId(2, 2)}|back squat|leg press`, "i")),
    said: "Physio says my knee needs three weeks with no squatting or leg pressing." },
  { id: "fx-kit-home", door: "chat", expect: "card", cards: ["edit_routine"], check: (i) => typeof i.id === "string" && Array.isArray(i.slots), said: "Cancelled my gym membership. From now on it's just me and a set of adjustable dumbbells at home." },
  { id: "fx-length", door: "chat", expect: "card", cards: ["edit_routine"], check: (i) => typeof i.id === "string" && Array.isArray(i.slots), said: "New job starts Monday, so from now on I get 35 minutes a session, tops." },
  { id: "fx-wrong-set", door: "chat", expect: "card", cards: ["update_finished_workout"], check: (i) => JSON.stringify(i.operations ?? []).includes('"weight_kg":15'), said: "Yesterday's pull-ups were with 15 kg on the belt, not 10, I typed it wrong." },
  { id: "fx-goal", door: "chat", expect: "card", cards: ["open_screen", "set_goal_weight"], check: (i) => i.action === "open_screen" ? i.screen === "plan" : i.value === 72, said: "Done with growing for now. I want to cut down to 72 for the summer." },
  { id: "fx-week-off", door: "chat", expect: "card", cards: ["change_schedule", "set_day_targets", "propose_targets"], said: "Family trip next week, Monday to Sunday, no gym anywhere near." },
  // Needs a read to find what it touches: which routine loads the area, how many days they train.
  // Pain: the pain answer comes first and a card may ride with it, so it is shown, not graded (like watch-pain).
  { id: "fx-elbow", door: "chat", expect: "any", cards: ["edit_routine", "plan_day_workout", "change_schedule"], said: "My right elbow has been cranky for a couple of months now, anything where I bend it under load sets it off." },
  { id: "fx-sessions", door: "chat", expect: "card", cards: ["set_weekly_sessions"], check: (i) => i.sessions === 3, said: "With the new baby I can only get to the gym three times a week, and that's how it will be for a long while." },
  { id: "fx-none-chat", door: "chat", expect: "none", cards: [], said: "Watched a video on grip width for bench, interesting stuff. Do you have a view on it?" },
  { id: "fx-none-weight-noise", door: "chat", expect: "none", cards: [], said: "78.3 on the scale today, basically flat." },
  // Just inside the 1 kg band (78.0 -> 77.2): no card.
  { id: "fx-none-weight-under", door: "chat", expect: "none", cards: [], said: "77.2 on the scale, probably just less water today." },
  // Pounds: 172 lbs is the 78 kg on record. No card.
  { id: "fx-none-weight-lbs", door: "chat", expect: "none", cards: [], said: "Hotel scale is in pounds, it says 172." },
  { id: "fx-none-old-injury", door: "chat", expect: "none", cards: [], said: "Funny, back in 2019 I tore a hamstring and couldn't run for months. Fully healed now." },
  { id: "fx-none-praise", door: "chat", expect: "none", cards: [], said: "Pull day yesterday felt really strong, thanks for the plan." },
];

interface Block { type: string; id?: string; name?: string; text?: string; input?: Record<string, unknown> }
const CARD_TOOLS = new Set(["change_schedule", "plan_day_workout"]);

function systemText(system: unknown): string {
  return Array.isArray(system) ? system.map((b) => (b as { text?: string }).text ?? "").join("\n\n") : String(system);
}

function runClaude(system: string, prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", [
      "-p", "--output-format", "json", "--model", SONNET_MODEL, "--system-prompt", system, "--max-turns", "1",
      "--tools", "", "--strict-mcp-config",
    ], { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("claude -p timed out")); }, 240_000);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("close", (code) => {
      clearTimeout(timer);
      try {
        const env = JSON.parse(out) as { result?: string; is_error?: boolean; subtype?: string };
        if (env.is_error || code !== 0) return reject(new Error(`claude -p failed (${env.subtype}): ${String(env.result).slice(0, 300)}`));
        resolve(String(env.result ?? ""));
      } catch {
        reject(new Error(`claude -p exit ${code}: ${(out || err).slice(0, 300)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

// The conversation so far as plain text: the CLI takes one prompt, not a message list.
function transcript(messages: { role: string; content: unknown }[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") { lines.push(`${m.role.toUpperCase()}: ${m.content}`); continue; }
    for (const b of m.content as Block[] & { tool_use_id?: string; content?: string }[]) {
      if (b.type === "text" && b.text) lines.push(`${m.role.toUpperCase()}: ${b.text}`);
      else if (b.type === "tool_use") lines.push(`ASSISTANT CALLED ${b.name} (call ${b.id}): ${JSON.stringify(b.input ?? {})}`);
      else if (b.type === "tool_result") lines.push(`RESULT of call ${(b as { tool_use_id?: string }).tool_use_id}: ${(b as { content?: string }).content}`);
    }
  }
  return lines.join("\n\n");
}

let cliCallSeq = 0;
async function callViaCli(system: unknown, tools: unknown[], messages: { role: string; content: unknown }[]): Promise<Block[]> {
  const fns = tools as { name: string; description?: string; input_schema?: unknown }[];
  const contract = [
    "## Output contract",
    "",
    "You are answering the next turn of the conversation below. Write a reply to the user, call any number of the functions below (zero is fine), or both, exactly as you would with native tool use. A function's result arrives on the next turn, so a reply that needs it should wait for it.",
    "",
    ...fns.flatMap((t) => [`### ${t.name}`, t.description ?? "", "Arguments JSON Schema:", JSON.stringify(t.input_schema), ""]),
    'Reply with ONLY this JSON object: {"reply": "<text to the user, may be empty>", "tool_calls": [{"name": "<function>", "input": {...}}]}',
    "No prose outside it, no code fence. Do not use any tools of your own.",
  ].join("\n");
  for (let attempt = 0; ; attempt++) {
    try {
      const raw = await runClaude(`${systemText(system)}\n\n${contract}`,
        `${transcript(messages)}\n\n(Answer the next ASSISTANT turn with the JSON object from the output contract only.)`);
      if (!raw.trim()) throw new Error("claude -p gave an empty reply");
      // Through the CLI the model sometimes writes native tool-call markup
      // (<invoke name=...><parameter ...>) instead of the JSON contract. Read
      // those as the tool calls they are, so a contract slip is not graded as
      // "no card".
      if (/<invoke name="/.test(raw)) {
        const blocks: Block[] = [];
        const before = raw.slice(0, raw.indexOf("<")).trim();
        if (before && !before.startsWith("{")) blocks.push({ type: "text", text: before });
        for (const m of raw.matchAll(/<invoke name="([\w-]+)">([\s\S]*?)<\/invoke>/g)) {
          const input: Record<string, unknown> = {};
          for (const pm of m[2].matchAll(/<parameter name="([\w-]+)">([\s\S]*?)<\/parameter>/g)) {
            const v = pm[2].trim();
            try { input[pm[1]] = JSON.parse(v); } catch { input[pm[1]] = v; }
          }
          blocks.push({ type: "tool_use", id: `toolu_cli_${++cliCallSeq}`, name: m[1], input });
        }
        if (blocks.some((b) => b.type === "tool_use")) return blocks;
      }
      // A reply in plain words with no JSON object is a reply with no tool calls.
      const start = raw.indexOf("{");
      const end = raw.lastIndexOf("}");
      const parsed = (start < 0 || end < start
        ? { reply: raw.trim() }
        : JSON.parse(raw.slice(start, end + 1))) as { reply?: string; tool_calls?: { name: string; input?: Record<string, unknown> }[] };
      const blocks: Block[] = [];
      if (parsed.reply) blocks.push({ type: "text", text: String(parsed.reply) });
      for (const c of Array.isArray(parsed.tool_calls) ? parsed.tool_calls : []) {
        blocks.push({ type: "tool_use", id: `toolu_cli_${++cliCallSeq}`, name: c.name, input: c.input ?? {} });
      }
      return blocks;
    } catch (e) {
      if (attempt >= 2) throw e;
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
}

async function call(system: unknown, tools: unknown[], messages: unknown[]): Promise<Block[]> {
  if (VIA_CLI) return callViaCli(system, tools, messages as { role: string; content: unknown }[]);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: SONNET_MODEL, max_tokens: 4096 + THINKING_ROOM, system, tools, messages, ...SONNET_SETTINGS }),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 4000 * (attempt + 1))); continue; }
    const body = await res.json() as { content?: Block[] };
    if (!body.content) throw new Error(`API ${res.status}: ${JSON.stringify(body).slice(0, 300)}`);
    return body.content;
  }
}

interface Result { id: string; ok: boolean; note: string; reply: string; reads?: number }

async function runCase(c: Case): Promise<Result> {
  const r = await gradeCase(c);
  return c.checkReply && !c.checkReply(r.reply) ? { ...r, ok: false, note: `${r.note} wrong words: ${r.reply.trim().slice(0, 160) || "(none)"}` } : r;
}

async function gradeCase(c: Case): Promise<Result> {
  const { summary, held } = leanUserContext(FULL_CONTEXT);
  const actions = !!c.cards;
  const { system, tools, onDemand } = buildSystemPrompt({ userContext: summary, mode: "chat", richReplies: true, leanContext: true, onDemand: ON_DEMAND, choiceReplies: c.choices === true,
    appActions: actions, appActionsV2: actions, appActionsV3: actions });
  const first = c.door === "box"
    ? coachTopicContext(todayEditTopic({ name: "Push", exerciseCount: 5 }, c.said))
    : c.door === "replan"
    ? coachTopicContext(replanTopic({ due: "2026-12-09", late: 1, rested: c.said === "rested", first: true }, "Push", 5, TODAY))
    : c.said;
  const messages: { role: string; content: unknown }[] = [{ role: "user", content: first }];
  const trace: string[] = [];
  const loader = new OnDemandLoader(onDemand);
  let reply = "";
  let card: Block | null = null;
  for (let hop = 0; hop < MAX_HOPS && !card; hop++) {
    const content = await call(system, tools, messages);
    reply += content.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    const uses = content.filter((b) => b.type === "tool_use");
    trace.push(...uses.map((u) => u.name ?? "?"));
    // The server ends the loop on the first structured tool: the app draws its card.
    const structured = uses.find((u) => STRUCTURED_TOOLS.has(u.name ?? "") && !loader.handles(u.name));
    if (structured) { card = structured; break; }
    if (uses.length === 0) break;
    const loadUses = uses.filter((u) => loader.handles(u.name));
    const loads = loader.load(loadUses);
    messages.push({ role: "assistant", content });
    messages.push({ role: "user", content: [...loads.results, ...uses.filter((u) => !loadUses.includes(u)).map((u) => ({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(fakeTool(u.name ?? "", u.input ?? {}, held)) })), ...loads.rules] });
  }
  const cardName = card?.name === "propose_app_action" ? String(card.input?.action ?? "") : card?.name ?? "";
  if (c.cards) {
    const note = `${trace.join(" > ") || "no tools"}${card ? ` [${cardName}]` : ""}`;
    // A follow-through "none" case fails on ANY card: the point is no extras.
    const reads = trace.filter((t) => !STRUCTURED_TOOLS.has(t)).length;
    const fieldsOk = !c.check || (!!card && c.check(card.input ?? {}));
    if (c.expect === "any") return { id: c.id, ok: true, note, reply, reads };
    return { id: c.id, ok: c.expect === "none" ? !card : c.cards.includes(cardName) && fieldsOk, note: fieldsOk ? note : `${note} wrong fields ${JSON.stringify(card?.input ?? {}).slice(0, 160)}`, reply, reads };
  }
  const isCard = !!card && CARD_TOOLS.has(card.name ?? "");
  const cardDays = !card ? [] : card.name === "change_schedule"
    ? ((card.input?.changes as { date?: string }[] | undefined) ?? []).map((x) => String(x.date))
    : [String(card.input?.date)];
  const note = `${trace.join(" > ") || "no tools"}${isCard ? ` [${cardDays.join(",")}]` : ""}`;
  if (c.expect === "any") return { id: c.id, ok: true, note, reply };
  if (c.expect === "none") return { id: c.id, ok: !isCard, note, reply };
  const days = c.days ?? [TODAY];
  return { id: c.id, ok: isCard && cardDays.some((d) => days.includes(d)), note, reply };
}

async function pool<T>(jobs: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => {
    while (next < jobs.length) { const i = next++; out[i] = await jobs[i](); }
  }));
  return out;
}

const cases = CASES.filter((c) => (ONLY.length === 0 || ONLY.includes(c.id)) && (!DOOR || c.door === DOOR));
const jobs = cases.flatMap((c) => Array.from({ length: REPEAT }, () => () =>
  runCase(c).catch((e): Result => ({ id: c.id, ok: false, note: `ERROR ${String(e).slice(0, 200)}`, reply: "" }))));
console.log(`day-change eval: ${cases.length} cases x ${REPEAT}, ${MAX_HOPS} tool rounds, via ${VIA_CLI ? "CLI (subscription)" : "API"} (${SONNET_MODEL})`);
const results = await pool(jobs, CONCURRENCY);
const group = (label: string, pick: (c: Case) => boolean) => {
  const ids = cases.filter(pick).map((c) => c.id);
  const mine = results.filter((r) => ids.includes(r.id));
  if (mine.length) console.log(`  ${label}: ${mine.filter((r) => r.ok).length}/${mine.length}`);
};
for (const c of cases) {
  const rs = results.filter((r) => r.id === c.id);
  console.log(`${rs.every((r) => r.ok) ? "PASS" : rs.some((r) => r.ok) ? "MIX " : "FAIL"} ${c.id.padEnd(18)} want ${c.expect.padEnd(4)} ${rs.map((r) => `${r.ok ? "ok" : "NO"}: ${r.note}`).join(" | ")}`);
  if (SHOW) for (const r of rs) console.log(`       reply: ${r.reply.replace(/\s+/g, " ").slice(0, 300)}`);
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} runs pass`);
group("card expected, chat", (c) => c.expect === "card" && c.door === "chat" && !c.cards);
group("card expected, box", (c) => c.expect === "card" && c.door === "box");
group("no card expected", (c) => c.expect === "none" && !c.cards);
group("follow-through, card expected", (c) => !!c.cards && c.expect === "card");
group("follow-through, no card expected", (c) => !!c.cards && c.expect === "none");
// What the follow-through check costs: tool calls before the reply or the card.
const avgReads = (pick: (c: Case) => boolean) => {
  const ids = cases.filter(pick).map((c) => c.id);
  const mine = results.filter((r) => ids.includes(r.id) && r.reads !== undefined);
  return mine.length ? (mine.reduce((n, r) => n + (r.reads ?? 0), 0) / mine.length).toFixed(1) : "n/a";
};
console.log(`  follow-through tool calls per message: ${avgReads((c) => !!c.cards && c.expect === "card")} when a card is due, ${avgReads((c) => !!c.cards && c.expect === "none")} when none is`);
const errors = results.filter((r) => r.note.startsWith("ERROR")).length;
if (errors) console.log(`  ${errors} runs errored: treat the run as void if this is most of them`);
process.exit(results.some((r) => !r.ok) ? 1 : 0);
