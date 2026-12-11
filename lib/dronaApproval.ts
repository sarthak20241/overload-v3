import type { CoachAppAction } from './coachAppAction';

export const DRONA_APPROVAL_OPTIONS = [
  { mode: 'always_ask', label: 'Always Ask', detail: 'Review each change before it’s applied.' },
  { mode: 'smart_accept', label: 'Smart Accept', detail: 'Apply clear logging and display requests. Ask before other changes.' },
  { mode: 'auto_accept', label: 'Auto Accept', detail: 'Apply eligible changes you request, including edits to your diary and workouts.' },
] as const;

export type DronaApprovalMode = typeof DRONA_APPROVAL_OPTIONS[number]['mode'];
export const DEFAULT_DRONA_APPROVAL_MODE: DronaApprovalMode = 'always_ask';

export function parseDronaApprovalMode(raw: unknown): DronaApprovalMode {
  return DRONA_APPROVAL_OPTIONS.find(({ mode }) => mode === raw)?.mode ?? DEFAULT_DRONA_APPROVAL_MODE;
}

const LOG = /^(?:log|record|track|save|add|enter)\b/i;
const DISPLAY = /^(?:change|set|switch|use|show|display|apply)\b/i;
const EDIT = /^(?:change|set|update|edit|adjust|rename|correct|add|save|create|make|move|switch|replace|use)\b/i;
const PLAN = /^(?:change|set|update|adjust|schedule|reschedule|plan|make|move|switch|swap|rest|create|build)\b/i;
const DO_NOT_AUTO = /\b(?:delete|remove|erase|wipe|discard|clear|unsubscribe|cancel|sign out|log out|don't|don’t|do not|without saving)\b/i;

export interface DronaApprovalRule {
  minimum: 'smart_accept' | 'auto_accept';
  request: RegExp;
}

export const DRONA_AUTO_RULES = {
  food: { minimum: 'auto_accept', request: LOG },
  workoutLog: { minimum: 'auto_accept', request: LOG },
  workoutEdit: { minimum: 'auto_accept', request: EDIT },
  schedule: { minimum: 'auto_accept', request: PLAN },
  nutritionTargets: { minimum: 'auto_accept', request: EDIT },
} as const satisfies Record<string, DronaApprovalRule>;

export function dronaAppActionApproval(action: CoachAppAction): DronaApprovalRule | null {
  switch (action.kind) {
    case 'log_weight':
    case 'log_body_fat':
    case 'log_measurement':
    case 'log_sleep':
    case 'log_saved_meal':
      return { minimum: 'smart_accept', request: LOG };
    case 'set_theme':
    case 'set_weight_unit':
      return { minimum: 'smart_accept', request: DISPLAY };
    case 'change_custom_exercise':
      if (action.change.mode === 'delete') return null;
      break;
    case 'edit_routine':
      if (action.change.slots) return null;
      break;
    case 'update_finished_workout':
      if (action.edit.notes === null || action.edit.operations.some((op) =>
        op.op === 'remove_set' || op.op === 'remove_exercise')) return null;
      break;
    case 'set_exercise_note':
      if (!action.note) return null;
      break;
    case 'create_routine':
    case 'rename_routine':
    case 'rename_saved_meal':
    case 'edit_food_entry':
    case 'set_day_targets':
    case 'set_weekly_sessions':
    case 'set_goal_weight':
    case 'set_height':
      break;
    default:
      return null;
  }
  return { minimum: 'auto_accept', request: EDIT };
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
  return !/[?\r\n]/.test(request) && !DO_NOT_AUTO.test(request) && rule.request.test(request);
}
