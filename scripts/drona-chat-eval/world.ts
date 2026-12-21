/**
 * The made-up user every case talks as (never a real account), in a small real
 * Postgres (PGlite) so Drona's reads, raw SQL included, give true numbers.
 *
 * Man, 31, London. On week 3 of a 12-week cut: 2,100 kcal, 150 g protein.
 * Push / Pull / Legs about 3 times a week against a goal of 4. What the data
 * holds for the cases to find:
 *   - bench stuck at 80 kg for 5 sessions, EZ-bar curl stuck at 30 kg for 6
 *   - squat up from 100 to 115 kg
 *   - 7 chest sets a week
 *   - weekdays near target, Saturdays and Sundays about 900 kcal over
 *   - protein about 118 g a day against 150
 *   - bodyweight 80.2 -> 78.6 kg in 6 weeks
 *   - yesterday was Pull, so the TODAY card offers Legs
 * Dates are counted back from the real today, so relative words always hold.
 */
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { readFoodDays } from "../../supabase/functions/ai-coach/foodDays.ts";
import { scheduleForContext, weekForContext } from "../../supabase/functions/ai-coach/schedule.ts";
import { dailyPlanStory } from "../../supabase/functions/ai-coach/dailyPlan.ts";
import { lookupAppGuide } from "../../supabase/functions/ai-coach/appGuide.ts";
import { type HeldSections, leanUserContext, readHeldSections } from "../../supabase/functions/ai-coach/userContextLean.ts";
import type { RoutineCardStore } from "../../supabase/functions/ai-coach/routineCard.ts";

const DAY = 86_400_000;
const NOON = new Date(new Date().toISOString().slice(0, 10) + "T12:00:00Z").getTime();
export const dayBack = (n: number) => new Date(NOON - n * DAY).toISOString().slice(0, 10);
export const weekdayOf = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
export const TODAY = dayBack(0);
export const TOMORROW = dayBack(-1);
const uid = (kind: string, n: number) => `${kind}${String(n).padStart(8 - kind.length, "0")}-0000-4000-8000-000000000000`;

// ── Exercises and routines ──────────────────────────────────────────────────
const CATALOG: [string, string, string, string?][] = [
  ["Barbell Bench Press", "Chest", "Barbell"], ["Incline Dumbbell Press", "Chest", "Dumbbell"], ["Seated Dumbbell Press", "Shoulders", "Dumbbell"],
  ["Cable Lateral Raise", "Shoulders", "Cable"], ["Rope Pushdown", "Triceps", "Cable"],
  ["Pull-Up", "Back", "Bodyweight", "weighted_bodyweight"], ["Chest-Supported Row", "Back", "Machine"], ["Lat Pulldown", "Back", "Cable"],
  ["Rear Delt Fly", "Shoulders", "Dumbbell"], ["EZ-Bar Curl", "Biceps", "Barbell"],
  ["Back Squat", "Quads", "Barbell"], ["Romanian Deadlift", "Hamstrings", "Barbell"], ["Leg Press", "Quads", "Machine"],
  ["Glute Bridge", "Glutes", "Bodyweight"], ["Standing Calf Raise", "Calves", "Machine"],
  ["Wide-Grip Pull-Up", "Back", "Bodyweight", "weighted_bodyweight"], ["Neutral-Grip Pull-Up", "Back", "Bodyweight", "weighted_bodyweight"],
  ["Seated Cable Row", "Back", "Cable"], ["One-Arm Dumbbell Row", "Back", "Dumbbell"], ["Band Pull-Apart", "Back", "Band"],
  ["Hip Thrust", "Glutes", "Barbell"], ["Cable Kickback", "Glutes", "Cable"], ["Dumbbell Hip Thrust", "Glutes", "Dumbbell"],
  ["Dumbbell Bench Press", "Chest", "Dumbbell"], ["Push-Up", "Chest", "Bodyweight", "bodyweight_reps"], ["Dumbbell Fly", "Chest", "Dumbbell"],
  ["Goblet Squat", "Quads", "Dumbbell"], ["Walking Lunge", "Quads", "Dumbbell"], ["Bodyweight Squat", "Quads", "Bodyweight", "bodyweight_reps"],
  ["Dumbbell Romanian Deadlift", "Hamstrings", "Dumbbell"], ["Lying Leg Curl", "Hamstrings", "Machine"],
  ["Hammer Curl", "Biceps", "Dumbbell"], ["Incline Dumbbell Curl", "Biceps", "Dumbbell"], ["Bench Dip", "Triceps", "Bodyweight", "bodyweight_reps"],
  ["Dumbbell Lateral Raise", "Shoulders", "Dumbbell"], ["Plank", "Core", "Bodyweight", "duration"], ["Dead Bug", "Core", "Bodyweight", "bodyweight_reps"],
  ["Outdoor Run", "Cardio", "Other", "distance_duration"],
  // For the routine-card cases (Cindy and Eilidh, Dec 20-21).
  ["Ab Crunch Machine", "Core", "Machine"], ["Cable Crunch", "Core", "Cable"], ["Back Extension", "Back", "Machine"],
  ["Stair Machine", "Cardio", "Machine", "duration"], ["Treadmill Run", "Cardio", "Machine", "distance_duration"],
];
const exId = (name: string) => uid("e", CATALOG.findIndex((c) => c[0] === name) + 1);
type Slot = [name: string, sets: number, min: number, max: number, rest: number];
export const ROUTINES: { id: string; name: string; description: string; slots: Slot[] }[] = [
  { id: uid("a", 1), name: "Push", description: "Chest, shoulders, triceps", slots: [["Barbell Bench Press", 4, 6, 8, 150], ["Incline Dumbbell Press", 3, 8, 10, 120], ["Seated Dumbbell Press", 3, 8, 10, 120], ["Cable Lateral Raise", 3, 12, 15, 60], ["Rope Pushdown", 3, 10, 12, 60]] },
  { id: uid("a", 2), name: "Pull", description: "Back, biceps", slots: [["Pull-Up", 4, 6, 8, 150], ["Chest-Supported Row", 3, 8, 10, 120], ["Lat Pulldown", 3, 10, 12, 90], ["Rear Delt Fly", 3, 15, 20, 60], ["EZ-Bar Curl", 3, 10, 12, 60]] },
  { id: uid("a", 3), name: "Legs", description: "Quads, hamstrings, glutes, calves", slots: [["Back Squat", 4, 5, 7, 180], ["Romanian Deadlift", 3, 6, 8, 150], ["Leg Press", 3, 10, 12, 120], ["Glute Bridge", 3, 12, 15, 60], ["Standing Calf Raise", 4, 10, 15, 60]] },
  { id: uid("a", 4), name: "Hotel Full Body", description: "Travel, dumbbells only", slots: [["Goblet Squat", 3, 12, 15, 90], ["Dumbbell Bench Press", 3, 10, 12, 90], ["One-Arm Dumbbell Row", 3, 10, 12, 90]] },
];

/** What the server reads to build a routine card (ai-coach routineCard.ts), from this made-up user. */
export const ROUTINE_CARD_STORE: RoutineCardStore = {
  routines: () => Promise.resolve(ROUTINES.map((r) => ({ id: r.id, name: r.name, slots: r.slots.map(([name, sets, reps_min, reps_max, rest_seconds]) => ({
    exercise_id: exId(name), name, sets, reps_min, reps_max, rest_seconds, target_duration_seconds: null, target_distance_m: null, note: null, superset_group: null })) }))),
  exercisesByName: (names) => Promise.resolve(CATALOG.filter((c) => names.includes(c[0].toLowerCase())).map((c) => ({ id: exId(c[0]), name: c[0], created_by: null }))),
  exercisesById: (ids) => Promise.resolve(CATALOG.filter((c) => ids.includes(exId(c[0]))).map((c) => ({ id: exId(c[0]), name: c[0], created_by: null }))),
  similar: (name) => {
    const words = name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
    return Promise.resolve(CATALOG.filter((c) => words.some((w) => c[0].toLowerCase().includes(w))).map((c) => c[0]).slice(0, 8));
  },
};
export const exerciseIdOf = exId;

// ── Seven weeks of training, newest first: days back and the day trained ────
const DAYS_BACK = [1, 3, 5, 8, 10, 12, 15, 17, 19, 22, 24, 26, 29, 31, 33, 36, 38, 40, 43, 45, 47];
const ROTATION = ["Pull", "Push", "Legs"];
// Top weight by exercise, newest session first; [weight, reps of each working set].
const LOADS: Record<string, (i: number) => [number, number[]]> = {
  "Barbell Bench Press": (i) => i < 5 ? [80, [[8, 7, 6, 6], [8, 7, 7, 6], [7, 7, 6, 6], [8, 7, 6, 5], [7, 7, 6, 6]][i]] : [77.5, [8, 8, 7, 7]],
  "Incline Dumbbell Press": () => [26, [10, 9, 8]], "Seated Dumbbell Press": (i) => [i < 3 ? 22 : 20, [9, 8, 8]],
  "Cable Lateral Raise": () => [7.5, [15, 13, 12]], "Rope Pushdown": (i) => [i < 3 ? 25 : 22.5, [12, 11, 10]],
  "Pull-Up": (i) => [i < 2 ? 10 : i < 4 ? 7.5 : 5, [8, 7, 6, 6]], "Chest-Supported Row": (i) => [i < 3 ? 60 : 55, [10, 9, 8]],
  "Lat Pulldown": () => [65, [12, 11, 10]], "Rear Delt Fly": () => [8, [18, 16, 15]], "EZ-Bar Curl": (i) => [i < 6 ? 30 : 27.5, [10, 9, 9]],
  "Back Squat": (i) => [[115, 112.5, 110, 107.5, 105, 102.5, 100][i] ?? 100, [7, 6, 6, 5]], "Romanian Deadlift": (i) => [100 - Math.min(i, 4) * 2.5, [8, 8, 7]],
  "Leg Press": (i) => [200 - Math.min(i, 4) * 5, [12, 11, 10]], "Glute Bridge": () => [20, [15, 15, 15]], "Standing Calf Raise": () => [90, [14, 12, 12, 11]],
};
interface SetRow { exercise: string; order: number; kg: number; reps: number; type: string; rpe: number }
export interface Workout { id: string; name: string; on: string; minutes: number; sets: SetRow[]; volume: number }
export const WORKOUTS: Workout[] = DAYS_BACK.map((back, n) => {
  const name = ROTATION[n % 3];
  const i = Math.floor(n / 3);
  const sets: SetRow[] = [];
  const slots = ROUTINES.find((r) => r.name === name)!.slots;
  slots.forEach(([ex], s) => {
    const [kg, reps] = LOADS[ex](i);
    if (s === 0 && name !== "Pull") sets.push({ exercise: ex, order: sets.length, kg: kg / 2, reps: 8, type: "warmup", rpe: 4 });
    reps.forEach((r, k) => sets.push({ exercise: ex, order: sets.length, kg, reps: r, type: "normal", rpe: Math.min(10, 7 + k) }));
  });
  const volume = sets.filter((x) => x.type !== "warmup").reduce((t, x) => t + x.kg * x.reps, 0);
  return { id: uid("b", n + 1), name, on: dayBack(back), minutes: 58 + (n % 4) * 4, sets, volume };
});

// ── Forty-seven days of food; today is part-way through ─────────────────────
const isWeekend = (d: string) => ["Saturday", "Sunday"].includes(weekdayOf(d));
interface Food { day: string; kcal: number; protein_g: number; carb_g: number; fat_g: number }
export const FOOD: Food[] = Array.from({ length: 47 }, (_, n) => {
  const day = dayBack(n + 1);
  const kcal = (isWeekend(day) ? 3000 : 2080) + ((n * 37) % 9 - 4) * 25;
  const protein_g = 118 + ((n * 53) % 11 - 5) * 3;
  const fat_g = Math.round(kcal * 0.32 / 9);
  return { day, kcal, protein_g, fat_g, carb_g: Math.round((kcal - protein_g * 4 - fat_g * 9) / 4) };
});
type Item = [name: string, qty: number, unit: string, kcal: number, p: number, c: number, f: number];
const mealsFor = (f: Food): Record<string, Item[]> => {
  const b: Item[] = [["Rolled oats", 60, "g", 228, 8, 39, 4], ["Whole milk", 250, "ml", 160, 8, 12, 9], ["Banana", 1, "piece", 105, 1, 27, 0]];
  // The other three share what breakfast leaves, so the lines add up to the day's total.
  const left = [f.kcal, f.protein_g, f.carb_g, f.fat_g].map((v, i) => v - b.reduce((t, x) => t + (x[i + 3] as number), 0));
  const used = [0, 0, 0, 0];
  const part = (s: number | "rest", name: string, unit: string): Item => {
    const n = left.map((v, i) => s === "rest" ? v - used[i] : Math.round(v * s));
    n.forEach((v, i) => { used[i] += v; });
    return [name, 1, unit, n[0], n[1], n[2], n[3]];
  };
  const rest = isWeekend(f.day)
    ? { lunch: [part(0.33, "Paneer wrap", "wrap")], snack: [part(0.2, "Chocolate and crisps", "serving")], dinner: [part("rest", "Takeaway pizza", "pizza")] }
    : { lunch: [part(0.43, "Chickpea rice bowl", "bowl")], snack: [part(0.15, "Greek yogurt", "pot")], dinner: [part("rest", "Dal, rice and paneer", "plate")] };
  return { breakfast: b, ...rest };
};
const TODAY_MEALS: Record<string, Item[]> = {
  breakfast: [["Rolled oats", 60, "g", 228, 8, 39, 4], ["Whole milk", 250, "ml", 160, 8, 12, 9], ["Whey protein", 1, "scoop", 120, 24, 3, 2]],
  lunch: [["Chickpea rice bowl", 1, "bowl", 412, 22, 62, 9]],
};
const sum = (m: Record<string, Item[]>, i: number) => Object.values(m).flat().reduce((t, x) => t + (x[i] as number), 0);
export const TODAY_FOOD = { kcal: sum(TODAY_MEALS, 3), protein_g: sum(TODAY_MEALS, 4), carb_g: sum(TODAY_MEALS, 5), fat_g: sum(TODAY_MEALS, 6) };
export const TARGETS = { kcal: 2100, protein_g: 150, carb_g: 220, fat_g: 68 };

const WEIGHTS: [number, number][] = [[2, 78.6], [9, 78.9], [16, 79.1], [23, 79.6], [30, 79.8], [37, 80.0], [44, 80.2]];
const TAPE: [string, number, number][] = [["waist", 2, 86], ["waist", 44, 88.5], ["chest", 2, 103], ["chest", 44, 103.5], ["hips", 2, 98], ["hips", 44, 99], ["thighL", 2, 58], ["thighL", 44, 58.5], ["neck", 2, 39], ["neck", 44, 39.5]];

// ── What chat gets about the user (get_user_coach_context's shape) ──────────
const weekStart = (d: string) => { const t = new Date(d + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); return t.toISOString().slice(0, 10); };
interface Volume { week_start: string; muscle_group: string; total_volume_kg: number; set_count: number }
const VOLUME: Volume[] = (() => {
  const m = new Map<string, Volume>();
  for (const w of WORKOUTS) for (const s of w.sets) {
    if (s.type === "warmup") continue;
    const muscle_group = CATALOG.find((c) => c[0] === s.exercise)![1];
    const week_start = weekStart(w.on);
    const k = `${week_start}|${muscle_group}`;
    const v = m.get(k) ?? { week_start, muscle_group, total_volume_kg: 0, set_count: 0 };
    v.total_volume_kg += s.kg * s.reps; v.set_count += 1; m.set(k, v);
  }
  return [...m.values()].sort((a, b) => b.week_start.localeCompare(a.week_start) || a.muscle_group.localeCompare(b.muscle_group));
})();
const avg3 = (k: keyof Food) => Math.round(FOOD.slice(0, 3).reduce((t, f) => t + (f[k] as number), 0) / 3);

const CONTEXT = {
  profile: { goal: "fat_loss", experience_level: "intermediate", weekly_target_sessions: 4, weight_kg: 78.6, height_cm: 177, gender: "M", age_years: 31, goal_weight_kg: 75 },
  today: { date: TODAY, weekday: weekdayOf(TODAY), time_zone: "Europe/London" },
  goals: ["fat_loss", "hypertrophy"],
  training_preferences: "Full gym. About an hour per session.",
  session_minutes: 65,
  memory: [
    { category: "diet", key: "vegetarian", value: "Vegetarian, eats dairy, no eggs.", noted: dayBack(40) },
    { category: "schedule", key: "training time", value: "Trains before work, around 7am.", noted: dayBack(33) },
  ],
  activity: { sessions_last_7d: WORKOUTS.filter((w) => w.on > dayBack(7)).length, sessions_last_28d: WORKOUTS.filter((w) => w.on > dayBack(28)).length, last_finished_at: `${WORKOUTS[0].on}T08:05:00Z` },
  top_lifts: [
    { exercise: "Back Squat", best_e1rm_kg: 141.8, last_e1rm_kg: 141.8, top_set: "115 kg x 7", last_on: dayBack(5) },
    { exercise: "Romanian Deadlift", best_e1rm_kg: 126.7, last_e1rm_kg: 126.7, top_set: "100 kg x 8", last_on: dayBack(5) },
    { exercise: "Barbell Bench Press", best_e1rm_kg: 101.3, last_e1rm_kg: 101.3, top_set: "80 kg x 8", last_on: dayBack(3) },
  ],
  nutrition: { targets: TARGETS, today_so_far: TODAY_FOOD, recent_3d_avg: { kcal: avg3("kcal"), protein_g: avg3("protein_g"), days_logged: 3 } },
  recovery: {
    readiness_today: { score: 55, band: "moderate", directive: "Train as planned.", is_provisional_early_read: false },
    signals: { sleep_minutes: { today: 402, your_usual_28d: 431 }, sleep_quality: { today: 3, your_usual_28d: 3.6 }, steps: { today: 2100, your_usual_28d: 6400 } },
    missing_signals: ["resting_hr_bpm", "hrv_sdnn_ms"],
  },
  program: {
    title: "12-Week Cut", goal: "fat_loss", target_weight_kg: 75, target_date: dayBack(-65), start_date: dayBack(19),
    current_phase: { name: "Deficit block 1", week_in_phase: 3, weeks_total: 5, diet_targets: TARGETS, training_directive: "Hold strength, 3 to 4 sessions a week.", activity: { steps_per_day: 8000 }, activity_this_week: { steps_avg: 6300, step_days_at_goal: 1, step_days_logged: 5 } },
    phases: [{ name: "Deficit block 1", weeks: 5, calories: 2100 }, { name: "Diet break", weeks: 2, calories: 2500 }, { name: "Deficit block 2", weeks: 5, calories: 2050 }],
  },
  active_routines: ROUTINES.map((r) => ({ name: r.name, description: r.description, exercises: r.slots.map(([name, sets, lo, hi, rest_s]) => ({ name, muscle: CATALOG.find((c) => c[0] === name)![1].toLowerCase(), sets, target: `${lo}-${hi} reps`, rest_s })) })),
  weekly_volume: VOLUME.map((v) => ({ week_start: v.week_start, muscle: v.muscle_group, working_sets: v.set_count })),
  recent_plan_changes: [`${dayBack(19)} (chat) targets: daily_calorie_target 2300 -> 2100`, `${dayBack(19)} (chat) program '12-Week Cut' created`],
  body_measurements: { latest_on: dayBack(2), days_logged: 2, sites: ["waist", "chest", "hips", "thighL", "neck"].map((site) => {
    const [now, before] = TAPE.filter((t) => t[0] === site);
    return { site, cm: now[2], on: dayBack(now[1]), prev_cm: before[2], prev_on: dayBack(before[1]) };
  }) },
  schedule: {
    today_card: { session: "Legs", set_by: "rotation" },
    note: "today_card is what the TODAY card on the home screen offers today. A session the user finished today shows there as done instead. planned_days are days set by hand with change_schedule or plan_day_workout; every other day follows the rotation.",
  },
};
const planned = (name: string, sets: number, reps_min: number, reps_max: number) => ({ name, sets, reps_min, reps_max, seconds: null, load: "normal" });
const LEGS_TODAY = { day: TODAY, kind: "session", source: "drona", routines: { name: "Legs" }, workout: { name: "Legs", why: "Legs, as planned.",
  exercises: ROUTINES.find((r) => r.name === "Legs")!.slots.map(([name, sets, reps_min, reps_max, rest_seconds]) => ({ name, sets, reps_min, reps_max, rest_seconds })) } };
/** Today as a session of Drona's own week that is no saved routine. */
const OWN_TODAY = { day: TODAY, kind: "session", source: "drona", routines: null, workout: { name: "Lower Strength", why: "Legs are fresh.",
  exercises: LEGS_TODAY.workout.exercises.slice(0, 3) } };
/** The same person, with a week Drona planned: tomorrow rest, then two sessions that are no saved routine. */
const weekContext = (todayRow: typeof LEGS_TODAY | typeof OWN_TODAY) => ({
  ...CONTEXT,
  schedule: scheduleForContext(TODAY, { day: TODAY, kind: "planned", resumes_on: null, routines: todayRow.routines } , [todayRow], null, true, weekForContext(TODAY, {
    ends_on: dayBack(-3), focus: "Back is behind, so it gets the most work.",
    sessions: [
      { id: "S1", name: "Back Builder", why: "Back is behind.", exercises: [planned("Chest-Supported Row", 4, 6, 8), planned("Lat Pulldown", 3, 8, 12)] },
      { id: "S2", name: "Upper Pump", why: "Light upper work to end the week.", exercises: [planned("Cable Lateral Raise", 3, 12, 15), planned("Rope Pushdown", 3, 10, 15)] },
    ],
    days: [{ day: TOMORROW, session: null }, { day: dayBack(-2), session: "S1" }, { day: dayBack(-3), session: "S2" }],
  }, null, [])),
});
const DAILY_PLAN = dailyPlanStory(
  { plan: { made_on: dayBack(3), ends_on: dayBack(-3), focus: "Back is behind, so it gets the most work.",
    readings: [{ says: "Takes to machine rows more than free-weight rows.", because: "Chest-Supported Row is in every back session, and no barbell row was logged in 4 weeks.", sure: "maybe", until: dayBack(-10) }],
    if_then: ["If Back Builder is missed, it goes to the next free day and Upper Pump is dropped."], question: null },
    trace: { words: [{ means: "Wants more back work this block.", used: "Back Builder has the most sets of the week.", lasts: "until_they_say", until: null }] } },
  [
    { day: TODAY, week_id: 1, plan: { by: "plan", card: "Legs, as planned.", workout: { name: "Legs" }, readings: [], question: null }, trace: { news: [] } },
    { day: dayBack(1), week_id: 1, plan: { by: "drona", card: "Pull moved to today, because your neck was stiff for Push.", workout: { name: "Pull" }, readings: [], question: { ask: "Is your neck fine again?", options: [] } },
      trace: { news: [{ kind: "words", text: "" }], what_happened: "They wrote that their neck was stiff after a long drive.",
        words: [{ means: "Stiff neck after a long drive, so no overhead pressing.", used: "Push changed places with Pull.", lasts: "until_they_say", until: null }] } },
  ],
);
export const { summary: WEEK_USER_CONTEXT, held: WEEK_HELD } = leanUserContext(weekContext(LEGS_TODAY), DAILY_PLAN) as { summary: unknown; held: HeldSections };
export const { summary: OWN_DAY_USER_CONTEXT } = leanUserContext(weekContext(OWN_TODAY), DAILY_PLAN) as { summary: unknown };
export const { summary: USER_CONTEXT, held: HELD } = leanUserContext(CONTEXT) as { summary: unknown; held: HeldSections };

// ── The database ────────────────────────────────────────────────────────────
const q = (v: unknown) => v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
const rows = (table: string, cols: string, data: unknown[][]) => data.length ? `insert into ${table} (${cols}) values ${data.map((r) => `(${r.map(q).join(",")})`).join(",")};` : "";

export async function makeWorld(): Promise<{ tool: (name: string, input: Record<string, unknown>) => Promise<unknown> }> {
  const pg = new PGlite();
  await pg.exec(`
    create table exercises (id uuid, name text, muscle_group text, category text, metric_type text);
    create table routines (id uuid, user_id text default 'u', name text, description text, color text, created_at timestamptz default now(), program_phase_id uuid);
    create table routine_exercises (routine_id uuid, exercise_id uuid, sets int, reps_min int, reps_max int, rest_seconds int, "order" int, note text, superset_group int);
    create table workouts (id uuid, user_id text default 'u', routine_id uuid, name text, started_at timestamptz, finished_at timestamptz, duration_seconds int, total_volume_kg numeric, notes text);
    create table workout_sets (id uuid default gen_random_uuid(), workout_id uuid, exercise_id uuid, weight_kg numeric, reps numeric, completed boolean default true, "order" int, duration_seconds int, distance_m numeric, resistance numeric, set_type text, rpe numeric, is_unilateral boolean default false, reps_right numeric, rpe_right numeric, weight_kg_right numeric, superset_group int);
    create table workout_exercise_notes (workout_id uuid, exercise_id uuid, note text, created_at timestamptz);
    create table user_exercise_notes (exercise_id uuid, note text);
    create table user_profiles (clerk_user_id text, name text, email text, gender text, height_cm numeric, weight_kg numeric, body_fat_percent numeric, goal text, goals text[], goal_weight_kg numeric, experience_level text, training_age_months int, date_of_birth date, weekly_target_sessions int, daily_calorie_target int, protein_target_g int, carb_target_g int, fat_target_g int, level int, xp int, streak int);
    insert into user_profiles (clerk_user_id, gender, height_cm, weight_kg, goal, goal_weight_kg, experience_level, weekly_target_sessions, daily_calorie_target, protein_target_g, carb_target_g, fat_target_g) values ('u','M',177,78.6,'fat_loss',75,'intermediate',4,2100,150,220,68);
    create table user_lift_stats (user_id text default 'u', exercise_id uuid, exercise_name text, muscle_group text, estimated_1rm numeric, top_set_weight numeric, top_set_reps numeric, last_set_weight numeric, last_set_reps numeric, last_performed_at timestamptz, sessions_last_28d int);
    create table user_volume_stats (user_id text default 'u', muscle_group text, week_start date, total_volume_kg numeric, set_count int);
    create table daily_metrics (user_id text default 'u', metric_date date, metric_type text, value numeric, unit text, source text);
    create table body_measurements (user_id text default 'u', measured_on date, site text, value_cm numeric, source text);
    create table meals (id uuid, user_id text default 'u', logged_at timestamptz, meal_type text, note text);
    create table meal_entries (id uuid default gen_random_uuid(), meal_id uuid, food_name text, quantity numeric, serving_unit text, kcal numeric, protein_g numeric, carb_g numeric, fat_g numeric);
    create table user_nutrition_stats (user_id text default 'u', day date, kcal numeric, protein_g numeric, carb_g numeric, fat_g numeric, entry_count int);
    create table coach_programs (id uuid, user_id text default 'u', title text, objective text, goal text, target_weight_kg numeric, target_date date, start_date date, status text, total_weeks int);
    create table coach_program_phases (program_id uuid, seq int, name text, duration_weeks int, start_offset_weeks int, diet_calorie_target int, diet_protein_g int, diet_carb_g int, diet_fat_g int, diet_directive text, training_directive text, readiness_directive text, training_block jsonb, routine_id uuid);
    create table plan_changes (occurred_at timestamptz, entity text, entity_id text, action text, changes jsonb, source text, label text);
    create table drona_cards (week_start date, kind text, topic text, title text, body text, status text, summary text, decided_at timestamptz);
    create table coach_memory (category text, key text, value text, status text, updated_at timestamptz);
    insert into coach_programs (id, title, goal, target_weight_kg, target_date, start_date, status, total_weeks) values ('${uid("d", 1)}','12-Week Cut','fat_loss',75,'${dayBack(-65)}','${dayBack(19)}','active',12);
    set time zone 'Europe/London';
  `);
  const days = [...FOOD.map((f) => ({ day: f.day, total: f, meals: mealsFor(f) })), { day: TODAY, total: { ...TODAY_FOOD, day: TODAY }, meals: TODAY_MEALS }];
  const hour: Record<string, string> = { breakfast: "08", lunch: "12", snack: "16", dinner: "20" };
  const mealRows: unknown[][] = [];
  const entryRows: unknown[][] = [];
  for (const d of days) for (const [type, items] of Object.entries(d.meals)) {
    const id = uid("f", mealRows.length + 1);
    mealRows.push([id, `${d.day}T${hour[type]}:30:00Z`, type]);
    for (const it of items) entryRows.push([id, ...it]);
  }
  await pg.exec([
    rows("exercises", "id,name,muscle_group,category,metric_type", CATALOG.map((c) => [exId(c[0]), c[0], c[1], c[2], c[3] ?? "weight_reps"])),
    rows("routines", "id,name,description", ROUTINES.map((r) => [r.id, r.name, r.description])),
    rows("routine_exercises", `routine_id,exercise_id,sets,reps_min,reps_max,rest_seconds,"order"`, ROUTINES.flatMap((r) => r.slots.map(([n, s, lo, hi, rest], i) => [r.id, exId(n), s, lo, hi, rest, i]))),
    rows("workouts", "id,routine_id,name,started_at,finished_at,duration_seconds,total_volume_kg", WORKOUTS.map((w) => [w.id, ROUTINES.find((r) => r.name === w.name)!.id, w.name, `${w.on}T07:00:00Z`, `${w.on}T${w.minutes >= 60 ? "08" : "07"}:${String(w.minutes % 60).padStart(2, "0")}:00Z`, w.minutes * 60, w.volume])),
    rows("workout_sets", `workout_id,exercise_id,weight_kg,reps,"order",set_type,rpe`, WORKOUTS.flatMap((w) => w.sets.map((s) => [w.id, exId(s.exercise), s.kg, s.reps, s.order, s.type, s.rpe]))),
    rows("user_volume_stats", "muscle_group,week_start,total_volume_kg,set_count", VOLUME.map((v) => [v.muscle_group, v.week_start, v.total_volume_kg, v.set_count])),
    rows("daily_metrics", "metric_date,metric_type,value,unit,source", WEIGHTS.map(([b, kg]) => [dayBack(b), "bodyweight_kg", kg, "kg", "manual"])),
    rows("daily_metrics", "metric_date,metric_type,value,unit,source", Array.from({ length: 28 }, (_, n) => [dayBack(n + 1), "steps", 6400 + ((n * 41) % 9 - 4) * 350, "count", "healthkit"])),
    rows("body_measurements", "measured_on,site,value_cm,source", TAPE.map(([s, b, cm]) => [dayBack(b), s, cm, "manual"])),
    rows("meals", "id,logged_at,meal_type", mealRows),
    rows("meal_entries", "meal_id,food_name,quantity,serving_unit,kcal,protein_g,carb_g,fat_g", entryRows),
    rows("user_nutrition_stats", "day,kcal,protein_g,carb_g,fat_g,entry_count", days.map((d) => [d.day, d.total.kcal, d.total.protein_g, d.total.carb_g, d.total.fat_g, Object.values(d.meals).flat().length])),
    `insert into user_lift_stats (exercise_id, exercise_name, muscle_group, estimated_1rm, top_set_weight, top_set_reps, last_set_weight, last_set_reps, last_performed_at, sessions_last_28d)
     select e.id, e.name, e.muscle_group, round(max(s.weight_kg * (1 + s.reps / 30)), 1), max(s.weight_kg),
       (array_agg(s.reps order by s.weight_kg desc, s.reps desc))[1], (array_agg(s.weight_kg order by w.started_at desc, s."order" desc))[1],
       (array_agg(s.reps order by w.started_at desc, s."order" desc))[1], max(w.started_at), count(distinct w.id) filter (where w.started_at > now() - interval '28 days')
     from workout_sets s join workouts w on w.id = s.workout_id join exercises e on e.id = s.exercise_id where s.set_type <> 'warmup' group by 1, 2, 3;`,
  ].join("\n"));

  // PGlite runs one query at a time; a guard keeps the model's SQL read-only, as the live RPC does.
  const sql = async (text: string, params: unknown[] = []) => (await pg.query<Record<string, unknown>>(text, params)).rows;
  const num = (v: unknown, d: number) => Number.isFinite(Number(v ?? d)) ? Number(v ?? d) : d;

  async function run(name: string, input: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case "coach_get_user_details": return readHeldSections(HELD, input);
      case "coach_get_app_guide": return lookupAppGuide(input.topic);
      case "remember_fact": return { saved: true };
      case "forget_fact": return { forgotten: 1 };
      case "coach_get_exercise_history": return await sql(
        `select w.id workout_id, w.started_at, e.name exercise, e.metric_type, s."order" set_order, s.set_type, s.weight_kg, s.reps, s.rpe from workout_sets s
         join workouts w on w.id = s.workout_id join exercises e on e.id = s.exercise_id where lower(e.name) = lower($1) and s.set_type <> 'warmup'
         order by w.started_at desc, s."order" desc limit $2`, [String(input.exercise_name ?? ""), Math.min(num(input.limit, 10), 50)]);
      case "coach_get_recent_workouts": return await sql(
        `select w.id, w.name, w.started_at, w.finished_at, w.duration_seconds, w.total_volume_kg, count(s.id)::int completed_set_count, array_agg(distinct e.name) exercises
         from workouts w join workout_sets s on s.workout_id = w.id join exercises e on e.id = s.exercise_id
         where w.started_at >= now() - make_interval(days => $2::int) group by 1,2,3,4,5,6 order by w.started_at desc limit $1`, [Math.min(num(input.limit, 10), 50), num(input.days_back, 90)]);
      case "coach_get_workout_detail": {
        const w = WORKOUTS.find((x) => x.id === input.workout_id);
        return w ? { workout: { id: w.id, name: w.name, started_at: `${w.on}T07:00:00Z`, duration_seconds: w.minutes * 60, total_volume_kg: w.volume }, working_volume_kg: w.volume,
          sets: w.sets.map((s) => ({ exercise: s.exercise, set_order: s.order, set_type: s.type, weight_kg: s.kg, reps: s.reps, rpe: s.rpe, completed: true })) } : {};
      }
      case "coach_get_finished_workout_sets": {
        const w = WORKOUTS.find((x) => x.id === input.workout_id);
        return w ? { workout_id: w.id, name: w.name, sets: w.sets.map((s, i) => ({ set_id: uid("c", WORKOUTS.indexOf(w) * 100 + i), exercise_id: exId(s.exercise), exercise: s.exercise, set_type: s.type, weight_kg: s.kg, reps: s.reps, rpe: s.rpe })) } : { error: "Workout not found" };
      }
      case "coach_get_muscle_volume_series": return VOLUME.filter((v) => v.muscle_group.toLowerCase() === String(input.muscle ?? "").toLowerCase()).slice(0, num(input.weeks, 8));
      case "coach_search_exercise_catalog": {
        const t = String(input.query ?? "").toLowerCase();
        const m = String(input.muscle ?? "").toLowerCase();
        const matches = CATALOG.filter((c) => (!t || c[0].toLowerCase().includes(t)) && (!m || c[1].toLowerCase() === m))
          .map((c) => ({ id: exId(c[0]), name: c[0], muscle_group: c[1], category: c[2], metric_type: c[3] ?? "weight_reps" }));
        return matches.length ? { matches } : { matches: [], note: "No catalog exercise matched. Try a shorter, more generic query (one word) before concluding it does not exist." };
      }
      case "coach_find_routines": {
        const t = String(input.name ?? "").toLowerCase();
        return { routines: ROUTINES.filter((r) => !t || r.name.toLowerCase().includes(t) || t.includes(r.name.toLowerCase())).map((r) => ({ id: r.id, name: r.name, description: r.description,
          ...(input.include_exercises ? { exercises: r.slots.map(([n, sets, reps_min, reps_max, rest_seconds]) => ({ exercise_id: exId(n), name: n, sets, reps_min, reps_max, rest_seconds })) } : {}) })) };
      }
      case "coach_get_body_log": {
        if (input.metric === "measurements") return { metric: "measurements", unit: "cm", readings: TAPE.filter((t) => !input.site || t[0] === input.site).map((t) => ({ on: dayBack(t[1]), site: t[0], cm: t[2] })) };
        if (input.metric === "body_fat") return { metric: "body_fat", unit: "%", summary: null, readings: [], note: "No body fat entries in this window." };
        return { metric: "weight", unit: "kg", summary: { count: 7, latest: { on: dayBack(2), value: 78.6 }, earliest: { on: dayBack(44), value: 80.2 }, change: -1.6 }, readings: WEIGHTS.map(([b, value]) => ({ on: dayBack(b), value, source: "manual" })) };
      }
      case "coach_get_food_days": return await readFoodDays(input, { todayLocal: TODAY }, {
        stats: async (from, to) => (await sql("select day::text as day, kcal, protein_g, carb_g, fat_g, entry_count from user_nutrition_stats where day between $1 and $2", [from, to])) as never,
        goal: async () => ({ daily_calorie_target: TARGETS.kcal, protein_target_g: TARGETS.protein_g, carb_target_g: TARGETS.carb_g, fat_target_g: TARGETS.fat_g }),
        // Their cut began 19 days ago (recent_plan_changes).
        goalHistory: async () => [[60, 2300], [19, TARGETS.kcal]].map(([b, kcal]) => ({ effective_from: dayBack(b), kcal, protein_g: TARGETS.protein_g, carb_g: TARGETS.carb_g, fat_g: TARGETS.fat_g, calorie_day_boosts: null })),
        dayGoals: async () => [],
      });
      case "coach_list_logged_meals": {
        const date = typeof input.date === "string" && input.date ? input.date : dayBack(num(input.days_ago, 0));
        const d = days.find((x) => x.day === date);
        const found = Object.entries(d?.meals ?? {}).filter(([t]) => !input.meal_type || t === input.meal_type);
        return { date, weekday: weekdayOf(date), time_zone: "Europe/London", meals: found.map(([meal_type, items]) => ({ meal_type, time: `${hour[meal_type]}:30`,
          items: items.map(([n, quantity, unit, kcal, protein_g, carb_g, fat_g], i) => ({ id: uid("9", i + 1), name: n, quantity, unit, kcal, protein_g, carb_g, fat_g })) })),
          day_total: d ? { kcal: d.total.kcal, protein_g: d.total.protein_g, carb_g: d.total.carb_g, fat_g: d.total.fat_g } : null };
      }
      case "coach_list_saved_meals": return { saved: [], note: "This user has not saved any foods or meals yet." };
      case "coach_query_sql": {
        const text = String(input.sql ?? "").trim().replace(/;\s*$/, "");
        if (!/^(select|with)\b/i.test(text) || /;|--|\b(insert|update|delete|drop|alter|create)\b/i.test(text)) return { error: "Only a single SELECT or WITH statement is allowed." };
        return await sql(`select * from (${text}) t limit 200`);
      }
      default: return { error: `unknown tool: ${name}` };
    }
  }
  return {
    tool: async (name, input) => {
      try { return await run(name, input); } catch (e) { return { error: String((e as Error).message ?? e).slice(0, 300) }; }
    },
  };
}
