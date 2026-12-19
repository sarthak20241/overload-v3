// Parse the proposed action before showing a card. The assistant can suggest
// data, but it cannot choose a table, owner, route, or confirmation label.
import { parseDeviceAction, describeDeviceAction, type DeviceAction } from './coachDeviceAction';
import { parseExerciseChange, type CoachExerciseChange } from './coachExerciseChange';
import { parseRoutineChange, type CoachRoutineChange } from './coachRoutineChange';
import { isThemeName, type ThemeName } from './themeNames';
import { parseFinishedWorkoutEdit, type FinishedWorkoutEdit } from './coachFinishedWorkout';
import { MEASUREMENT_KEYS, toBodyFat, toCm, toKg, type MeasurementKey } from './bodyLog';
import { formatStepsFull, validSteps } from './stepsEntry';

export const COACH_DESTINATIONS = {
  nutrition: { label: 'Nutrition', route: '/(app)/nutrition' },
  history: { label: 'Workout history', route: '/(app)/history' },
  routines: { label: 'Routines', route: '/(app)/routines' },
  exercises: { label: 'Exercises', route: '/(app)/exercises' },
  analytics: { label: 'Analytics', route: '/(app)/analytics' },
  plan: { label: 'Goal & Plan', route: '/goal-plan' },
  health: { label: 'Health', route: '/health' },
  profile: { label: 'Profile', route: '/(app)/profile' },
  form_check: { label: 'Form Check', route: '/form-check' },
  import_workouts: { label: 'Import workouts', route: '/(app)/import' },
  upgrade: { label: 'Plans and subscriptions', route: '/upgrade' },
  connect_ai: { label: 'Connect to ChatGPT or Claude', route: '/connect-ai' },
} as const;

// The longest request the plan chat card carries (the tool says the same).
export const PLAN_CHAT_MAX = 500;

/** Where the plan chat card goes: the Goal screen, which opens Drona's program
 * chat with the request typed and unsent (app/goal-plan.tsx reads it back with
 * readPlanChatParams). fresh=1 starts a new goal instead of changing this one. */
export function planChatRoute(action: { request: string; newGoal: boolean }): string {
  const query = [
    'drona=chat',
    ...(action.request ? [`ask=${encodeURIComponent(action.request)}`] : []),
    ...(action.newGoal ? ['fresh=1'] : []),
  ];
  return `/goal-plan?${query.join('&')}`;
}

export function readPlanChatParams(params: { drona?: string; ask?: string; fresh?: string }):
  { draft: string | undefined; fresh: boolean } | null {
  if (params.drona !== 'chat') return null;
  const ask = typeof params.ask === 'string' ? params.ask.trim() : '';
  return { draft: ask && ask.length <= PLAN_CHAT_MAX ? ask : undefined, fresh: params.fresh === '1' };
}

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ActionWithId = 'delete_saved_meal' | 'delete_routine' | 'delete_food_entry' | 'start_routine' | 'edit_workout' | 'delete_finished_workout';

export type CoachAppAction =
  | { kind: 'device_action'; device: DeviceAction }
  | { kind: 'log_weight' | 'log_body_fat'; day: string; value: number; display: string }
  | { kind: 'log_measurement'; day: string; site: MeasurementKey; cm: number; display: string }
  | { kind: 'log_sleep'; day: string; minutes: number; quality?: number }
  | { kind: 'log_steps'; day: string; steps: number }
  | { kind: 'set_day_targets'; day: string; kcal: number; protein: number; carb: number; fat: number }
  | { kind: 'clear_day_targets'; day: string }
  | { kind: 'set_weekly_sessions'; sessions: number }
  | { kind: 'set_auto_adjust'; enabled: boolean }
  | { kind: 'log_saved_meal'; id: string; meal: (typeof MEALS)[number]; servings: number; day: string }
  | { [K in ActionWithId]: { kind: K; id: string } }[ActionWithId]
  | { kind: 'update_finished_workout'; edit: FinishedWorkoutEdit }
  | { kind: 'create_routine' | 'edit_routine'; change: CoachRoutineChange }
  | { kind: 'change_custom_exercise'; change: CoachExerciseChange }
  | { kind: 'start_workout' }
  | { kind: 'rename_routine' | 'rename_saved_meal'; id: string; name: string }
  | { kind: 'edit_food_entry'; id: string; name?: string; quantity?: number; meal?: (typeof MEALS)[number]; day?: string;
      kcal?: number; protein?: number; carb?: number; fat?: number }
  | { kind: 'delete_body_log'; day: string; metric: 'weight' | 'body_fat' | 'measurement'; site?: MeasurementKey }
  | { kind: 'set_theme'; theme: ThemeName }
  | { kind: 'set_weight_unit'; unit: 'kg' | 'lbs' }
  | { kind: 'set_goal_weight'; kg: number; display: string }
  | { kind: 'set_height'; cm: number }
  | { kind: 'end_plan' }
  | { kind: 'plan_chat'; request: string; newGoal: boolean }
  | { kind: 'delete_program'; id?: string }
  | { kind: 'set_exercise_note'; id: string; note: string }
  | { kind: 'open_screen'; screen: keyof typeof COACH_DESTINATIONS };

function date(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

function number(value: unknown, min: number, max: number, whole = false): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max &&
    (!whole || Number.isInteger(value)) ? value : null;
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
}

export function parseCoachAppAction(input: Record<string, unknown>, today: string): CoachAppAction | null {
  const kind = input.action;
  const daysAgo = input.days_ago == null ? 0 : number(input.days_ago, -30, 36500, true);
  if (daysAgo == null || (input.days_ago != null && input.date != null)) return null;
  const todayMs = Date.parse(today);
  const day = date(input.date ?? new Date(todayMs - daysAgo * 86_400_000).toISOString().slice(0, 10));
  const throughToday = day && day >= '1900-01-01' && day <= today ? day : null;
  const id = typeof input.id === 'string' && UUID.test(input.id) ? input.id : null;
  const value = number(input.value, 0, 1000);
  switch (kind) {
    case 'log_weight': {
      const unit = input.unit;
      const kg = value != null && (unit === 'kg' || unit === 'lbs') ? toKg(value, unit) : null;
      return throughToday && kg != null ? { kind, day: throughToday, value: kg, display: `${value} ${unit}` } : null;
    }
    case 'log_body_fat': {
      const pct = value == null ? null : toBodyFat(value);
      return throughToday && pct != null ? { kind, day: throughToday, value: pct, display: `${pct}%` } : null;
    }
    case 'log_measurement': {
      const site = MEASUREMENT_KEYS.find((key) => key === input.site);
      const unit = input.unit;
      const cm = value != null && (unit === 'cm' || unit === 'in') ? toCm(value, unit) : null;
      return throughToday && site && cm != null ? { kind, day: throughToday, site, cm, display: `${value} ${unit}` } : null;
    }
    case 'log_sleep': {
      const minutes = number(input.minutes, 1, 1440, true);
      const quality = number(input.quality, 1, 5, true);
      if (!throughToday || minutes == null || (input.quality != null && quality == null)) return null;
      return { kind, day: throughToday, minutes, ...(quality == null ? {} : { quality }) };
    }
    case 'log_steps': {
      // Whole steps only: "7.5k" arrives as 7500. A day is today or earlier.
      const steps = typeof input.steps === 'number' && Number.isInteger(input.steps) ? validSteps(input.steps) : null;
      return throughToday && steps != null ? { kind, day: throughToday, steps } : null;
    }
    case 'set_day_targets':
    case 'clear_day_targets': {
      if (!day || day < '1900-01-01' || Date.parse(day) - Date.parse(today) > 30 * 86_400_000) return null;
      if (kind === 'clear_day_targets') return { kind, day };
      const kcal = number(input.calories, 800, 8000, true);
      const protein = number(input.protein_g, 0, 500, true);
      const carb = number(input.carb_g, 0, 1200, true);
      const fat = number(input.fat_g, 0, 400, true);
      return kcal != null && protein != null && carb != null && fat != null ? { kind, day, kcal, protein, carb, fat } : null;
    }
    case 'set_weekly_sessions': {
      const sessions = number(input.sessions, 1, 7, true);
      return sessions != null ? { kind, sessions } : null;
    }
    case 'set_auto_adjust':
      return typeof input.enabled === 'boolean' ? { kind, enabled: input.enabled } : null;
    case 'log_saved_meal': {
      const meal = MEALS.find((key) => key === input.meal);
      const servings = number(input.servings ?? 1, 0.01, 50);
      return id && throughToday && meal && servings != null ? { kind, id, meal, servings, day: throughToday } : null;
    }
    case 'update_finished_workout': {
      const edit = parseFinishedWorkoutEdit(input);
      return edit ? { kind, edit } : null;
    }
    case 'delete_finished_workout':
    case 'delete_saved_meal':
    case 'delete_routine':
    case 'delete_food_entry':
    case 'start_routine':
    case 'edit_workout':
      return id ? { kind, id } : null;
    case 'rename_saved_meal':
    case 'rename_routine': {
      const name = text(input.name, 80);
      return id && name ? { kind, id, name } : null;
    }
    case 'create_custom_exercise':
    case 'edit_custom_exercise':
    case 'delete_custom_exercise': {
      const mode = kind === 'create_custom_exercise' ? 'create' : kind === 'edit_custom_exercise' ? 'edit' : 'delete';
      const change = parseExerciseChange(input, mode);
      return change ? { kind: 'change_custom_exercise', change } : null;
    }
    case 'create_routine':
    case 'edit_routine': {
      const change = parseRoutineChange(input, kind === 'edit_routine');
      return change ? { kind, change } : null;
    }
    case 'edit_food_entry': {
      if (!id) return null;
      const meal = MEALS.find((key) => key === input.meal);
      const name = text(input.name, 120);
      const quantity = number(input.quantity, 0.01, 999);
      const kcal = number(input.calories, 0, 20000);
      const protein = number(input.protein_g, 0, 2000);
      const carb = number(input.carb_g, 0, 2000);
      const fat = number(input.fat_g, 0, 2000);
      const dateSet = input.date != null || input.days_ago != null;
      const diaryDay = day && day >= '1900-01-01' && Date.parse(day) - todayMs <= 30 * 86_400_000 ? day : null;
      const fields = [[input.name, name], [input.meal, meal], [input.quantity, quantity], [input.calories, kcal],
        [input.protein_g, protein], [input.carb_g, carb], [input.fat_g, fat], [dateSet || null, diaryDay]];
      if (fields.some(([raw, parsed]) => raw != null && parsed == null) || !fields.some(([raw]) => raw != null)) return null;
      return { kind, id, name: name ?? undefined, quantity: quantity ?? undefined, meal,
        day: dateSet ? diaryDay ?? undefined : undefined, kcal: kcal ?? undefined,
        protein: protein ?? undefined, carb: carb ?? undefined, fat: fat ?? undefined };
    }
    case 'delete_body_log': {
      const metric = input.metric;
      const site = MEASUREMENT_KEYS.find((x) => x === input.site);
      if (!throughToday || (metric !== 'weight' && metric !== 'body_fat' && metric !== 'measurement')) return null;
      if (metric === 'measurement' && !site) return null;
      return { kind, day: throughToday, metric, site };
    }
    case 'set_theme':
      return isThemeName(input.theme) ? { kind, theme: input.theme } : null;
    case 'set_weight_unit':
      return input.unit === 'kg' || input.unit === 'lbs' ? { kind, unit: input.unit } : null;
    case 'set_goal_weight': {
      const unit = input.unit;
      const kg = value != null && (unit === 'kg' || unit === 'lbs') ? toKg(value, unit) : null;
      return kg != null ? { kind, kg, display: `${value} ${unit}` } : null;
    }
    case 'set_height': {
      const cm = number(input.value, 80, 270);
      return cm != null && input.unit === 'cm' ? { kind, cm } : null;
    }
    case 'end_plan':
    case 'start_workout':
      return { kind };
    case 'plan_chat': {
      // A change needs the words; a new goal may come with none (the app asks).
      const newGoal = input.new_goal ?? false;
      if (typeof newGoal !== 'boolean') return null;
      const request = input.request == null || input.request === '' ? '' : text(input.request, PLAN_CHAT_MAX);
      if (request == null || (!request && !newGoal)) return null;
      return { kind, request, newGoal };
    }
    case 'delete_program':
      if (input.id == null) return { kind };
      return id ? { kind, id } : null;
    case 'set_exercise_note': {
      const note = input.note === '' ? '' : text(input.note, 500);
      return id && note != null ? { kind, id, note } : null;
    }
    case 'device_action': {
      const device = parseDeviceAction(input);
      return device && { kind, device };
    }
    case 'open_screen': {
      const screen = input.screen;
      return typeof screen === 'string' && Object.prototype.hasOwnProperty.call(COACH_DESTINATIONS, screen)
        ? { kind, screen: screen as keyof typeof COACH_DESTINATIONS }
        : null;
    }
    default:
      return null;
  }
}

export function describeCoachAppAction(action: CoachAppAction, target?: string): { title: string; detail: string; button: string; destructive?: boolean } {
  switch (action.kind) {
    case 'log_weight':
    case 'log_body_fat':
      return { title: action.kind === 'log_weight' ? 'Log weight' : 'Log body fat', detail: `${action.display} · ${action.day}`, button: 'Save to body log' };
    case 'log_measurement': {
      const site = action.site.replace(/L$/, ' (left)').replace(/R$/, ' (right)');
      return { title: 'Log measurement', detail: `${site[0].toUpperCase()}${site.slice(1)} · ${action.display} · ${action.day}`, button: 'Save to body log' };
    }
    case 'log_sleep':
      return { title: 'Log sleep', detail: `${action.minutes} min · Woke ${action.day}${action.quality == null ? '' : ` · Quality ${action.quality}/5`}`, button: 'Save sleep' };
    case 'log_steps':
      return { title: 'Log steps', detail: `${formatStepsFull(action.steps)} steps · ${action.day}${target ? ` · ${target}` : ''}`, button: 'Save steps' };
    case 'set_day_targets':
      return { title: 'Set nutrition targets for one day', detail: `${action.day} · ${action.kcal} kcal · ${action.protein} g protein · ${action.carb} g carbs · ${action.fat} g fat`, button: 'Save day targets' };
    case 'clear_day_targets':
      return { title: 'Restore regular nutrition targets', detail: `Remove the one-day override for ${action.day}.`, button: 'Remove override', destructive: true };
    case 'set_weekly_sessions':
      return { title: 'Change weekly workout goal', detail: `${action.sessions} workouts per week`, button: 'Save workout goal' };
    case 'set_auto_adjust':
      return { title: 'Change Drona auto-adjust', detail: action.enabled ? 'Turn on automatic adjustments.' : 'Turn off automatic adjustments.', button: action.enabled ? 'Turn on' : 'Turn off' };
    case 'log_saved_meal':
      return { title: 'Log a saved meal', detail: `${target} · ×${action.servings} · ${action.meal} · ${action.day}`, button: 'Log meal' };
    case 'rename_saved_meal':
      return { title: 'Rename saved meal', detail: `${target} → ${action.name}`, button: 'Rename meal' };
    case 'change_custom_exercise':
      return action.change.mode === 'delete'
        ? { title: 'Delete custom exercise', detail: target ?? '', button: 'Delete exercise', destructive: true }
        : { title: action.change.mode === 'create' ? 'Create custom exercise' : 'Edit custom exercise', detail: target ?? '', button: 'Save exercise' };
    case 'create_routine':
    case 'edit_routine':
      return { title: action.kind === 'create_routine' ? 'Create routine' : 'Edit routine',
        detail: target ?? '', button: 'Save routine', destructive: action.kind === 'edit_routine' && !!action.change.slots };
    case 'edit_food_entry':
      return { title: 'Edit diary entry', detail: target ?? '', button: 'Save diary change' };
    case 'delete_body_log':
      return { title: 'Delete body log entry', detail: target ?? action.day, button: 'Delete entry', destructive: true };
    case 'set_theme':
      return { title: 'Change appearance', detail: `${action.theme[0].toUpperCase()}${action.theme.slice(1)} theme`, button: 'Apply theme' };
    case 'set_weight_unit':
      return { title: 'Change weight units', detail: `Show weight in ${action.unit} on this device.`, button: 'Apply units' };
    case 'set_goal_weight':
      return { title: 'Change profile goal weight', detail: action.display, button: 'Save goal weight' };
    case 'set_height':
      return { title: 'Change profile height', detail: `${action.cm} cm`, button: 'Save height' };
    case 'delete_saved_meal':
      return { title: 'Delete saved meal', detail: `${target} will be removed from My Meals.`, button: 'Delete saved meal', destructive: true };
    case 'rename_routine':
      return { title: 'Rename routine', detail: `${target} → ${action.name}`, button: 'Rename routine' };
    case 'delete_routine':
      return { title: 'Delete routine', detail: `${target} will be removed from your routines and schedule.`, button: 'Delete routine', destructive: true };
    case 'delete_food_entry':
      return { title: 'Delete diary entry', detail: target ?? '', button: 'Delete entry', destructive: true };
    case 'update_finished_workout':
      return { title: 'Edit finished workout', detail: target ?? '', button: 'Save workout changes',
        destructive: action.edit.operations.some((op) => op.op === 'remove_set' || op.op === 'remove_exercise') };
    case 'delete_finished_workout':
      return { title: 'Delete finished workout', detail: target ?? '', button: 'Delete workout', destructive: true };
    case 'start_routine':
      return { title: 'Start a routine', detail: target ?? '', button: 'Open workout' };
    case 'start_workout':
      return { title: 'Start an empty workout', detail: 'Add exercises and record sets in the workout.', button: 'Open workout' };
    case 'edit_workout':
      return { title: 'Edit a logged workout', detail: target ?? '', button: 'Open editor' };
    case 'end_plan':
      return { title: 'End active plan', detail: `${target} will be archived. Your current nutrition targets will carry forward.`, button: 'End plan', destructive: true };
    case 'plan_chat':
      return action.newGoal
        ? { title: 'Start a new goal', detail: `${action.request ? `“${action.request}”\n` : ''}Opens the plan chat on the Goal screen. Your current plan stays until you review the new one and tap Apply.`, button: 'Open plan chat' }
        : { title: 'Change your Goal & Plan', detail: `“${action.request}”\nOpens the plan chat on the Goal screen with this typed in. Nothing changes until you review the new plan and tap Apply.`, button: 'Open plan chat' };
    case 'delete_program':
      return { title: 'Delete plan', detail: `${target} and its phases will be deleted for good. Your routines and current nutrition targets stay.`, button: 'Delete plan', destructive: true };
    case 'set_exercise_note':
      return action.note
        ? { title: 'Save exercise note', detail: `${target}\n${action.note}`, button: 'Save note' }
        : { title: 'Remove exercise note', detail: `Remove the note for ${target}.`, button: 'Remove note', destructive: true };
    case 'device_action': {
      const device = action.device.operation === 'form_camera' && target
        ? { ...action.device, exerciseName: target } : action.device;
      return describeDeviceAction(device);
    }
    case 'open_screen': {
      const { label } = COACH_DESTINATIONS[action.screen];
      return { title: label, detail: 'Continue on this screen in Overload.', button: `Open ${label}` };
    }
  }
}
