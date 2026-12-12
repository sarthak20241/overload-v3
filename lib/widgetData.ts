// What the phone's widgets say. Pure: the screens hand in what they already
// hold, and lib/glance.ts sends the result to the widget (GlanceData in
// targets/widget/GlanceData.swift reads it).
//
// A widget must stay right with the app closed, so the app writes more than
// today: the food goal of the next days, and the session that follows this one.
import { hologramBody, hologramGlow, type HologramBody, type HologramGlow } from '@/lib/bodyHologram';
import { splitTodayTitle } from '@/lib/todayTitle';
import { learnPatterns, mealsToSuggest, withPreviousDay, type HistoryEntry, type PatternMeal } from '@/lib/foodPatterns';
import { muscleSetCounts, type SummarySet } from '@/lib/workoutSummary';

export interface WidgetMacros { kcal: number; protein: number; carb: number; fat: number }

export interface WidgetFuel {
  day: string;
  eaten: WidgetMacros;
  goals: Record<string, WidgetMacros>;
}

export interface WidgetSession {
  day: string;
  kind: 'planned' | 'rest' | 'complete' | 'new';
  title: string;
  lead: string;
  line: string;
  glow: HologramGlow;
}

export interface WidgetTraining {
  sessions: WidgetSession[];
  trained: string[];
  figure: HologramBody;
}

export interface WidgetLive {
  name: string;
  startedAt: number;
  pausedElapsed: number | null;
  url: string;
}

/** A usual food on a widget button. `line` is the whole line as it was logged; the widget only hands it back. */
export interface WidgetFood {
  key: string;
  name: string;
  kcal: number; protein: number; carb: number; fat: number;
  line: string;
}

export type WidgetFoods = Record<string, Record<PatternMeal, WidgetFood[]>>;

/** What a signed-in person can log from the widget. */
export interface WidgetQuick {
  /** The plan and this build have the mic, and the meal camera. */
  mic: boolean;
  camera: boolean;
  foods: WidgetFoods;
}

/** A short message in the widget after a tap. */
export interface WidgetNote {
  /** 'ask': not logged, the app has the words and opens with them. */
  kind: 'added' | 'ask' | 'failed';
  text: string;
  sub: string;
  /** What an Undo hands back (lib/foodGlance FoodUndo, as text). */
  undo?: string;
  /** Seconds since 1970. */
  until: number;
}

/** Local day, yyyy-mm-dd. */
export function localIso(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/** The meal of this hour. The widget (targets/widget/GlanceData.swift) and the Nutrition screen use the same hours. */
export function mealAt(d: Date): PatternMeal {
  const h = d.getHours();
  if (h >= 4 && h < 11) return 'breakfast';
  if (h >= 11 && h < 16) return 'lunch';
  if (h >= 16 && h < 22) return 'dinner';
  return 'snack';
}

/** Two are on the widget; the rest move up when one is logged. */
const FOODS_PER_MEAL = 4;

/**
 * The usual foods for the widget's buttons, for today and tomorrow (a widget must be
 * right with the app closed). The same list as the Nutrition screen's suggestions:
 * a food that is in today's meal already is not there.
 */
export function buildWidgetFoods(history: HistoryEntry[], now: Date): WidgetFoods {
  const today = localIso(now);
  const yesterday = localIso(addDays(now, -1));
  const onDay = (iso: string) => {
    const by: Record<PatternMeal, HistoryEntry[]> = { breakfast: [], lunch: [], dinner: [], snack: [] };
    for (const e of history) if (e.dayIso === iso) by[e.meal_type].push(e);
    return by;
  };
  const button = ({ score: _s, reason: _r, usual: _u, ...f }: ReturnType<typeof learnPatterns>['snack'][number]): WidgetFood => {
    const { key, ...line } = f;
    const m = macros(line);
    return { key, name: f.food_name, ...m, line: JSON.stringify(line) };
  };
  const out: WidgetFoods = {};
  for (const iso of [today, localIso(addDays(now, 1))]) {
    const learned = learnPatterns(history, iso, today);
    const meals = mealsToSuggest(iso === today ? withPreviousDay(learned, onDay(yesterday)) : learned, onDay(iso));
    out[iso] = {
      breakfast: meals.breakfast.slice(0, FOODS_PER_MEAL).map(button),
      lunch: meals.lunch.slice(0, FOODS_PER_MEAL).map(button),
      dinner: meals.dinner.slice(0, FOODS_PER_MEAL).map(button),
      snack: meals.snack.slice(0, FOODS_PER_MEAL).map(button),
    };
  }
  return out;
}

type Totals = { kcal: number; protein_g: number; carb_g: number; fat_g: number };
const macros = (t: Totals): WidgetMacros => ({
  kcal: Math.round(t.kcal), protein: Math.round(t.protein_g), carb: Math.round(t.carb_g), fat: Math.round(t.fat_g),
});

/** Today's food against today's goal, with a week of goals for the days the app stays closed. */
export function buildWidgetFuel(eaten: Totals, goalOn: (d: Date) => WidgetMacros, now: Date): WidgetFuel {
  const goals: Record<string, WidgetMacros> = {};
  for (let i = 0; i < 7; i++) {
    const d = addDays(now, i);
    const g = goalOn(d);
    goals[localIso(d)] = macros({ kcal: g.kcal, protein_g: g.protein, carb_g: g.carb, fat_g: g.fat });
  }
  return { day: localIso(now), eaten: macros(eaten), goals };
}

interface RoutineLike {
  name?: string | null;
  routine_exercises?: ({ sets?: number | null; exercises?: { muscle_group?: string | null } | null } | null)[] | null;
}

interface WorkoutLike {
  name?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  sets?: unknown[] | null;
  workout_sets?: unknown[] | null;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function plannedSession(day: string, routine: RoutineLike): WidgetSession {
  const rows = (routine.routine_exercises ?? []).filter((r) => r != null);
  const sets = rows.reduce((n, r) => n + (r.sets ?? 0), 0);
  const { lead, main } = splitTodayTitle(routine.name?.trim() || "Today's session");
  return {
    day, kind: 'planned', title: main, lead: lead ?? '',
    line: rows.length ? [plural(rows.length, 'exercise'), sets > 0 ? plural(sets, 'set') : ''].filter(Boolean).join(' · ') : '',
    glow: hologramGlow(rows.map((r) => r.exercises?.muscle_group)),
  };
}

const nextLine = (next: RoutineLike | null | undefined, when: string) =>
  next?.name?.trim() ? `Next: ${splitTodayTitle(next.name).main}, ${when}` : '';

/** `counts`: sets done for each muscle group. */
function doneSession(day: string, name: string | null | undefined, counts: Record<string, number>, line: string): WidgetSession {
  const { lead, main } = splitTodayTitle(name?.trim() || 'Workout complete');
  return {
    day, kind: 'complete', title: main, lead: lead ?? '', line,
    glow: hologramGlow(Object.entries(counts).flatMap(([g, n]) => Array.from({ length: n }, () => g))),
  };
}

/**
 * The workout was saved a moment ago: today is done, with no wait for the dashboard
 * (it reads again when it is next on screen, and many people lock the phone first).
 */
export function withWorkoutDone(
  training: WidgetTraining, workout: { name: string; startedAt: string; counts: Record<string, number> }, now: Date,
): WidgetTraining {
  const day = localIso(new Date(workout.startedAt));
  const trained = [...new Set([...training.trained, day])].sort();
  if (day !== localIso(now)) return { ...training, trained }; // saved for an earlier day
  return {
    ...training, trained,
    sessions: [doneSession(day, workout.name, workout.counts, ''), ...training.sessions.filter((s) => s.day > day)],
  };
}

/** What the dashboard's TODAY card and its "up next" hold now. */
export interface WidgetTrainingInput {
  now: Date;
  today:
    | { kind: 'planned'; routine: RoutineLike }
    | { kind: 'rest'; next: RoutineLike; when: string }
    | { kind: 'complete'; workout: WorkoutLike }
    | { kind: 'new' };
  /** The pick run again from tomorrow, for a day that is done or is a rest. */
  tomorrow: { kind: 'planned'; routine: RoutineLike } | { kind: 'rest'; next: RoutineLike; when: string } | null;
  workouts: WorkoutLike[];
  gender: string | null | undefined;
}

export function buildWidgetTraining(input: WidgetTrainingInput): WidgetTraining {
  const { now, today, tomorrow } = input;
  const iso = localIso(now);
  const after = localIso(addDays(now, 1));
  const rest = (day: string, next: RoutineLike, when: string): WidgetSession =>
    ({ day, kind: 'rest', title: 'Rest day', lead: '', line: nextLine(next, when), glow: hologramGlow([]) });

  const sessions: WidgetSession[] = [];
  if (today.kind === 'planned') sessions.push(plannedSession(iso, today.routine));
  if (today.kind === 'rest') sessions.push(rest(iso, today.next, today.when));
  if (today.kind === 'new') {
    sessions.push({ day: iso, kind: 'new', title: 'Build a session', lead: '', line: 'Drona makes it fit you', glow: hologramGlow([]) });
  }
  if (today.kind === 'complete') {
    const counts = muscleSetCounts((today.workout.sets ?? today.workout.workout_sets) as SummarySet[] | null | undefined);
    const next = tomorrow?.kind === 'planned' ? nextLine(tomorrow.routine, 'tomorrow') : tomorrow ? 'Rest tomorrow' : '';
    sessions.push(doneSession(iso, today.workout.name, counts, next));
  }
  if (tomorrow && today.kind !== 'planned' && today.kind !== 'new') {
    sessions.push(tomorrow.kind === 'planned' ? plannedSession(after, tomorrow.routine) : rest(after, tomorrow.next, tomorrow.when));
  }

  // The last eight days cover every week the widget can draw. A workout counts for the day it started.
  const from = addDays(now, -8).getTime();
  const trained = new Set<string>();
  for (const w of input.workouts) {
    const at = w.finished_at && w.started_at ? new Date(w.started_at) : null;
    if (at && at.getTime() >= from) trained.add(localIso(at));
  }
  return { sessions, trained: [...trained].sort(), figure: hologramBody(input.gender) };
}
