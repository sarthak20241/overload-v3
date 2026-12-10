// Parse the proposed action before showing a card. The assistant can suggest
// data, but it cannot choose a table, owner, route, or confirmation label.
import { MEASUREMENT_KEYS, toBodyFat, toCm, toKg, type MeasurementKey } from './bodyLog';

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

const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ActionWithId = 'delete_saved_meal' | 'delete_routine' | 'delete_food_entry' | 'start_routine' | 'edit_workout';

export type CoachAppAction =
  | { kind: 'log_weight' | 'log_body_fat'; day: string; value: number; display: string }
  | { kind: 'log_measurement'; day: string; site: MeasurementKey; cm: number; display: string }
  | { kind: 'log_sleep'; day: string; minutes: number; quality?: number }
  | { kind: 'set_day_targets'; day: string; kcal: number; protein: number; carb: number; fat: number }
  | { kind: 'clear_day_targets'; day: string }
  | { kind: 'set_weekly_sessions'; sessions: number }
  | { kind: 'set_auto_adjust'; enabled: boolean }
  | { kind: 'log_saved_meal'; id: string; meal: (typeof MEALS)[number]; servings: number; day: string }
  | { [K in ActionWithId]: { kind: K; id: string } }[ActionWithId]
  | { kind: 'start_workout' }
  | { kind: 'rename_routine'; id: string; name: string }
  | { kind: 'end_plan' }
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
    case 'delete_saved_meal':
    case 'delete_routine':
    case 'delete_food_entry':
    case 'start_routine':
    case 'edit_workout':
      return id ? { kind, id } : null;
    case 'rename_routine': {
      const name = text(input.name, 80);
      return id && name ? { kind, id, name } : null;
    }
    case 'end_plan':
    case 'start_workout':
      return { kind };
    case 'set_exercise_note': {
      const note = input.note === '' ? '' : text(input.note, 500);
      return id && note != null ? { kind, id, note } : null;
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
    case 'delete_saved_meal':
      return { title: 'Delete saved meal', detail: `${target} will be removed from My Meals.`, button: 'Delete saved meal', destructive: true };
    case 'rename_routine':
      return { title: 'Rename routine', detail: `${target} → ${action.name}`, button: 'Rename routine' };
    case 'delete_routine':
      return { title: 'Delete routine', detail: `${target} will be removed from your routines and schedule.`, button: 'Delete routine', destructive: true };
    case 'delete_food_entry':
      return { title: 'Delete diary entry', detail: target ?? '', button: 'Delete entry', destructive: true };
    case 'start_routine':
      return { title: 'Start a routine', detail: target ?? '', button: 'Open workout' };
    case 'start_workout':
      return { title: 'Start an empty workout', detail: 'Add exercises and record sets in the workout.', button: 'Open workout' };
    case 'edit_workout':
      return { title: 'Edit a logged workout', detail: target ?? '', button: 'Open editor' };
    case 'end_plan':
      return { title: 'End active plan', detail: `${target} will be archived. Your current nutrition targets will carry forward.`, button: 'End plan', destructive: true };
    case 'set_exercise_note':
      return action.note
        ? { title: 'Save exercise note', detail: `${target}\n${action.note}`, button: 'Save note' }
        : { title: 'Remove exercise note', detail: `Remove the note for ${target}.`, button: 'Remove note', destructive: true };
    case 'open_screen': {
      const { label } = COACH_DESTINATIONS[action.screen];
      return { title: label, detail: 'Continue on this screen in Overload.', button: `Open ${label}` };
    }
  }
}
