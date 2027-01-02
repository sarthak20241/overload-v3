import type { CoachAppAction } from './coachAppAction';
import { tr } from './i18n.ts';

export const DRONA_APPROVAL_OPTIONS = [
  { mode: 'always_ask', label: tr('Always Ask'), detail: tr('Review each change before it’s applied.') },
  { mode: 'smart_accept', label: tr('Smart Accept'), detail: tr('Apply clear logging and display requests. Ask before other changes.') },
  { mode: 'auto_accept', label: tr('Auto Accept'), detail: tr('Apply eligible changes you request, including edits to your diary and workouts.') },
] as const;

export type DronaApprovalMode = typeof DRONA_APPROVAL_OPTIONS[number]['mode'];
export const DEFAULT_DRONA_APPROVAL_MODE: DronaApprovalMode = 'always_ask';

export function parseDronaApprovalMode(raw: unknown): DronaApprovalMode {
  return DRONA_APPROVAL_OPTIONS.find(({ mode }) => mode === raw)?.mode ?? DEFAULT_DRONA_APPROVAL_MODE;
}

const LOG = /^(?:log|record|track|save|add|enter)\b/i;
const DISPLAY = /^(?:change|set|switch|use|show|display|apply)\b/i;
const EDIT = /^(?:change|set|update|edit|adjust|rename|correct|add|save|create|make|move|switch|replace|use)\b/i;
const EDIT_ENTRY = /^(?:change|set|update|edit|adjust|correct|move|replace)\b/i;
const PLAN = /^(?:change|set|update|adjust|schedule|reschedule|plan|make|move|switch|swap|rest|create|build)\b/i;
const DO_NOT_AUTO = /\b(?:delete|remove|erase|wipe|discard|clear|unsubscribe|cancel|sign out|log out|don't|don’t|do not|never|instead of|without saving)\b/i;

export interface DronaApprovalRule {
  minimum: 'smart_accept' | 'auto_accept';
  request: RegExp;
  subject: RegExp;
  exactSubjects?: string[];
  numbers?: number[];
  alternativeNumbers?: number[];
  exactValue?: string;
  /** "10k" in the request also names 10000 (steps only). */
  thousandsK?: boolean;
}

export const DRONA_AUTO_RULES = {
  food: { minimum: 'auto_accept', request: LOG, subject: /\b(?:meal|food|diary|breakfast|lunch|dinner|snack|calories)\b/i },
  workoutLog: { minimum: 'auto_accept', request: LOG, subject: /\b(?:workout|workouts|session|sets|reps|training)\b/i },
  workoutEdit: { minimum: 'auto_accept', request: EDIT, subject: /\b(?:workout|session|exercise|sets|reps?|rest|set \d+)\b/i },
  schedule: { minimum: 'auto_accept', request: PLAN, subject: /\b(?:workout|schedule|train|session|routine|rest|gym)\b/i },
  nutritionTargets: { minimum: 'auto_accept', request: EDIT, subject: /\b(?:nutrition|calorie|calories|macros?|protein|carbs?|fat|kcal)\b/i },
} as const satisfies Record<string, DronaApprovalRule>;

export function dronaAppActionApproval(action: CoachAppAction): DronaApprovalRule | null {
  switch (action.kind) {
    case 'log_weight':
      return { minimum: 'smart_accept', request: LOG, subject: /\b(?:weigh-in|weight|weigh|kg|kgs|lbs|pounds|kilograms)\b/i,
        numbers: [Number.parseFloat(action.display)] };
    case 'log_body_fat':
      return { minimum: 'smart_accept', request: LOG, subject: /\bbody[ -]fat\b/i, numbers: [action.value] };
    case 'log_measurement':
      return { minimum: 'smart_accept', request: LOG, subject: /\b(?:measurement|measurements|tape|chest|neck|waist|hips?|biceps?|thighs?|calves?|shoulders?|forearms?)\b/i, numbers: [Number.parseFloat(action.display)] };
    case 'log_sleep':
      return { minimum: 'smart_accept', request: LOG, subject: /\b(?:sleep|slept)\b/i,
        alternativeNumbers: [action.minutes, action.minutes / 60] };
    case 'log_steps':
      // "Add 10k steps" and "log 10,000 steps" both name 10000; "log 10 steps" does not.
      return { minimum: 'smart_accept', request: LOG, subject: /\bsteps?\b/i, numbers: [action.steps], thousandsK: true };
    case 'log_saved_meal':
      return { ...DRONA_AUTO_RULES.food, minimum: 'smart_accept' };
    case 'set_theme':
      return { minimum: 'smart_accept', request: DISPLAY, subject: /\b(?:theme|appearance|(?:light|dark|volt) mode)\b/i, exactValue: action.theme };
    case 'set_weight_unit':
      return { minimum: 'smart_accept', request: DISPLAY, subject: /\bunits?\b|^(?:switch|use|show|display).*\b(?:kg|kgs|lbs|pounds|kilograms)\b/i };
    case 'change_custom_exercise':
      return action.change.mode === 'delete' ? null
        : { minimum: 'auto_accept', request: EDIT, subject: /\b(?:exercise|movement)\b/i };
    case 'edit_routine':
    case 'create_routine':
    case 'rename_routine':
      return action.kind === 'edit_routine' && action.change.slots ? null
        : { minimum: 'auto_accept', request: EDIT, subject: /\broutine\b/i };
    case 'update_finished_workout':
      if (action.edit.notes === null || action.edit.operations.some((op) =>
        op.op === 'remove_set' || op.op === 'remove_exercise')) return null;
      return { minimum: 'auto_accept', request: EDIT, subject: /\b(?:workout|session)\b/i,
        exactValue: action.edit.name };
    case 'set_exercise_note':
      return !action.note ? null : { minimum: 'auto_accept', request: EDIT, subject: /\bnotes?\b/i };
    case 'rename_saved_meal':
      return { minimum: 'auto_accept', request: EDIT_ENTRY, subject: /\b(?:meal|food)\b/i };
    case 'edit_food_entry':
      return { ...DRONA_AUTO_RULES.food, request: EDIT_ENTRY };
    case 'set_day_targets':
      return { ...DRONA_AUTO_RULES.nutritionTargets, numbers: [action.kcal] };
    case 'set_weekly_sessions':
      return { minimum: 'auto_accept', request: EDIT, subject: /\b(?:weekly|week|per week)\b/i, numbers: [action.sessions] };
    case 'set_goal_weight':
      return { minimum: 'auto_accept', request: EDIT, subject: /\b(?:goal|target) weight\b/i, numbers: [Number.parseFloat(action.display)] };
    case 'set_height':
      return { minimum: 'auto_accept', request: EDIT, subject: /\bheight\b/i, numbers: [action.cm] };
    default:
      return null;
  }
}

export function mayAutoApplyDronaAction(
  mode: DronaApprovalMode,
  text: string,
  rule: DronaApprovalRule | null,
): boolean {
  if (!rule || mode === 'always_ask' || (mode === 'smart_accept' && rule.minimum !== 'smart_accept')) return false;
  // Require a direct typed instruction. Questions, quotations, negation and
  // destructive language all fall back to the same review card.
  const request = text.trim().replace(/^(?:(?:please|drona)[\s,:]+)+/i, '');
  if (/[?\r\n]/.test(request) || DO_NOT_AUTO.test(request) || !rule.request.test(request)) return false;
  const lowerRequest = request.toLowerCase();
  const mentionsSubject = rule.subject.test(request) || rule.exactSubjects?.some((subject) =>
    subject.trim().length >= 3 && lowerRequest.includes(subject.trim().toLowerCase()));
  if (!mentionsSubject || (rule.exactValue && !lowerRequest.includes(rule.exactValue.toLowerCase()))) return false;
  const numbers = new Set((request.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? [])
    .map((value) => Number(value.replace(/,/g, ''))));
  // "10k" also names 10000 (the bare 10 stays in the set too).
  if (rule.thousandsK) for (const m of request.matchAll(/(\d+(?:\.\d+)?)\s*k\b/gi)) numbers.add(Math.round(Number(m[1]) * 1000));
  if (rule.numbers?.some((value) => !numbers.has(value))) return false;
  return !rule.alternativeNumbers || rule.alternativeNumbers.some((value) => numbers.has(value));
}
