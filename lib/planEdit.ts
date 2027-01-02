/**
 * Change the plan right after Drona builds it (the onboarding plan reveal).
 *
 * The reveal has a Drona text box with a moving glow (components/beam), under
 * the program. The person types one change ("no running", "shorter phases"),
 * and the program comes back with it in about 3 seconds: Drona writes only the
 * changed fields (supabase/functions/ai-coach/planPatch.ts). The reveal then
 * goes to the part that moved and marks it (planChange below).
 *
 * It works before there is an account, so it goes through the anonymous
 * ai-coach route (mode onboarding_edit) with its own per-device limit
 * (supabase/migrations/20261205120000_anon_edit_usage.sql). The app sends the
 * intake and the program it shows; the server bounds and fences every word.
 *
 * Days a week and phase 1's fuel come from earlier answers and are pinned again
 * when the program lands (dronaProgramFromStructured). So a change to the days,
 * or to protein and fat, comes back beside the program and the app moves the
 * ANSWER too (PLAN_EDIT_CAN says it can). The calories follow the chosen pace:
 * for those Drona points the person back to the questions.
 */
// Loose types on purpose: this file imports nothing, so its test runs on its
// own. The callers pass lib/onboardingDrona's AnonIntake and lib/programData's
// GeneratedProgram; the server bounds every field anyway.
import { languageField, tr } from './i18n.ts';
type AnonIntake = object;
type GeneratedProgram = object;

/** Longest change a person may type. Equal to the server's ANON_EDIT_MAX_CHARS. */
export const PLAN_EDIT_MAX_CHARS = 300;

/** One tap sends it. Each is a change the program can really make. */
export const PLAN_EDIT_IDEAS = [
  tr('Make the first phase easier'),
  tr('More upper body'),
  tr('No running'),
  tr('Shorter phases'),
] as const;

/** The empty box's words. */
export const PLAN_EDIT_PLACEHOLDER = tr('Tell Drona AI what to change');

/** Under the box while the new program is on its way. */
export const PLAN_EDIT_WORKING = tr('Redoing your plan...');

/** Shown when the server answered but said nothing in words. */
export const PLAN_EDIT_DONE_FALLBACK = tr('Done. Your plan is updated.');

/** limit: this phone is out of changes (the sign-up ask). busy: a shared
 *  limit, try later. off: switched off. failed: anything else. */
export type PlanEditFailure = 'limit' | 'busy' | 'off' | 'failed';

export class PlanEditError extends Error {
  constructor(public kind: PlanEditFailure, message: string) {
    super(message);
  }
}

/** What Drona says under the box when a change did not go through. */
export function planEditFailureCopy(kind: PlanEditFailure): string {
  if (kind === 'limit') return tr("That's all the changes I can make before you sign up. Save the plan and keep changing it with me on the Goal screen.");
  if (kind === 'busy') return tr("I'm a bit busy right now. Your plan is the same. Try again in a little while, or save it and change it any time on the Goal screen.");
  if (kind === 'off') return tr("I can't change plans right now. Save this one and change it any time on the Goal screen.");
  return tr("That didn't go through. Your plan is the same. Try again?");
}

/**
 * Changes a person may make in one onboarding run before Drona asks them to
 * sign up. Counted in the app (successful changes only); the server's own
 * per-phone and per-address caps (anon_edit_usage) stay as the backstop for
 * anyone who skips the app.
 */
export const PLAN_EDIT_FREE_PER_FLOW = 10;

/** The count shows only this close to the end, so it never nags early. */
export const PLAN_EDIT_LEFT_SHOWN_FROM = 3;

export type PlanEditGate = 'open' | 'sign_up';

/** Open while under the run's limit; the server's 429 closes it too. */
export function planEditGate(args: { editsDone: number; serverLimit: boolean }): PlanEditGate {
  if (args.serverLimit) return 'sign_up';
  return args.editsDone >= PLAN_EDIT_FREE_PER_FLOW ? 'sign_up' : 'open';
}

/** The small line under the box: how many changes are left. Only near the end. */
export function planEditLeftCopy(editsDone: number): string | null {
  const left = PLAN_EDIT_FREE_PER_FLOW - editsDone;
  if (left <= 0 || left > PLAN_EDIT_LEFT_SHOWN_FROM) return null;
  return (left === 1 ? tr('{left} more change before you sign up', { left }) : tr('{left} more changes before you sign up', { left }));
}

/**
 * Drona's ask once the run's changes are used. A new visitor signs up (the
 * plan is saved and comes with them); someone already signed in starts it.
 */
export function planEditSignUpCopy(freshVisitor: boolean): { text: string; button: string } {
  return freshVisitor
    ? {
        text: tr("Love the changes. Sign up and I'll keep shaping this plan with you on the Goal screen. Everything you set here comes with you."),
        button: tr('Save my plan and sign up'),
      }
    : {
        text: tr('Love the changes. Start the plan and keep shaping it with me on the Goal screen.'),
        button: tr('Start my plan'),
      };
}

/** The status the server answers with -> what went wrong. */
export function planEditFailureFor(status: number, reason?: string | null): PlanEditFailure {
  // Only this phone's own caps mean "out of changes". A shared address, the
  // day's total or too many failed tries is not the visitor's doing.
  if (status === 429) return !reason || reason === 'device_day' || reason === 'device_life' ? 'limit' : 'busy';
  if (status === 403) return 'off';
  return 'failed';
}

export interface PlanEditResult {
  /** generate_program's input: map it with dronaProgramFromStructured. */
  program: Record<string, unknown>;
  /** Drona's words on what changed. */
  reply: string;
  /** The new training days a week, when they changed. */
  daysPerWeek: number | null;
  /** Phase 1's new protein and fat, when they changed. */
  macros: EditedMacros | null;
}

export interface EditedMacros { protein: number; fat: number }

/** Answers this app can move with a change. The server offers only these. */
export const PLAN_EDIT_CAN = ['days', 'macros'] as const;

const whole = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null;

/**
 * The day's targets with the protein and fat the person asked Drona for. The
 * calories stay the pace's; carbs take what is left. Macros that do not fit
 * inside the calories are left out.
 */
export function withEditedMacros<T extends { kcal: number; protein: number; carb: number; fat: number }>(
  targets: T | null,
  macros: EditedMacros | null,
): T | null {
  if (!targets || !macros) return targets;
  const carb = Math.round((targets.kcal - macros.protein * 4 - macros.fat * 9) / 4);
  return carb < 0 ? targets : { ...targets, protein: macros.protein, fat: macros.fat, carb };
}

/** A part of the plan on the reveal (components/program/ProgramRoad). */
export type PlanPart = 'path' | 'training' | 'week' | 'eat' | 'more';

export interface PlanChange {
  /** The phase to show, as its place in the NEW program. */
  phase: number;
  /** What to mark, top to bottom. */
  parts: PlanPart[];
}

interface ShownPhase {
  name?: string;
  duration_weeks?: number;
  diet?: unknown;
  diet_directive?: string;
  training_directive?: string;
  readiness_directive?: string;
  training_block?: { split_type?: string; week_pattern?: unknown; days_per_week?: number };
  fuel_days?: unknown;
  activity?: unknown;
}

const differ = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);

function partsOf(a: ShownPhase, b: ShownPhase): PlanPart[] {
  const out: PlanPart[] = [];
  if (differ(a.training_directive, b.training_directive)) out.push('training');
  if (differ(
    [a.training_block?.split_type, a.training_block?.week_pattern, a.training_block?.days_per_week],
    [b.training_block?.split_type, b.training_block?.week_pattern, b.training_block?.days_per_week],
  )) out.push('week');
  if (differ(a.diet, b.diet) || differ(a.diet_directive, b.diet_directive)) out.push('eat');
  if (differ([a.fuel_days, a.activity, a.readiness_directive], [b.fuel_days, b.activity, b.readiness_directive])) out.push('more');
  return out;
}

/**
 * What a change moved, so the reveal can go there: the phase on screen when it
 * changed, else the first one that did. Null when nothing the reveal shows is
 * different (Drona said no), so the screen stays where it is.
 */
export function planChange(
  before: { phases: ShownPhase[] },
  after: { phases: ShownPhase[] },
  showing: number,
): PlanChange | null {
  const path = differ(before.phases.map((p) => [p.name, p.duration_weeks]), after.phases.map((p) => [p.name, p.duration_weeks]));
  // With phases added or cut, places no longer match: the road is the news.
  const sameCount = before.phases.length === after.phases.length;
  const perPhase = after.phases.map((p, i) => (sameCount ? partsOf(before.phases[i], p) : []));
  const moved = (i: number) =>
    perPhase[i].length > 0 || (sameCount && differ([before.phases[i].name, before.phases[i].duration_weeks], [after.phases[i].name, after.phases[i].duration_weeks]));
  const at = Math.min(Math.max(0, showing), after.phases.length - 1);
  const phase = moved(at) ? at : after.phases.findIndex((_, i) => moved(i));
  if (phase < 0) return path ? { phase: 0, parts: ['path'] } : null;
  return { phase, parts: [...(path ? ['path' as const] : []), ...perPhase[phase]] };
}

const REQUEST_TIMEOUT_MS = 75_000;

/**
 * Sends one change. Throws PlanEditError on any failure, so the caller keeps
 * the program it has and says so in the chat.
 */
export async function requestPlanEdit(args: {
  deviceId: string;
  intake: AnonIntake;
  /** The program on screen. Null when only the starter program is shown. */
  program: GeneratedProgram | null;
  change: string;
  /** The changes that already landed in this run, oldest first: Drona keeps them. */
  history?: string[];
  supabaseUrl?: string;
  anonKey?: string;
  fetchImpl?: typeof fetch;
}): Promise<PlanEditResult> {
  const supabaseUrl = args.supabaseUrl ?? process.env.EXPO_PUBLIC_SUPABASE_URL;
  const anonKey = args.anonKey ?? process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) throw new PlanEditError('failed', 'Supabase not configured');
  const change = args.change.trim().slice(0, PLAN_EDIT_MAX_CHARS);
  if (!change) throw new PlanEditError('failed', 'empty change');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    // No Authorization header on purpose: the anonymous route is the one that
    // serves this mode, for a guest and a signed-in re-onboarding alike.
    response = await (args.fetchImpl ?? fetch)(`${supabaseUrl}/functions/v1/ai-coach`, {
      method: 'POST',
      headers: { apikey: anonKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'onboarding_edit',
        ...languageField(),
        device_id: args.deviceId,
        intake: args.intake,
        program: args.program,
        change,
        can: PLAN_EDIT_CAN,
        history: (args.history ?? []).slice(-PLAN_EDIT_FREE_PER_FLOW),
      }),
      signal: controller.signal,
    });
  } catch (e) {
    throw new PlanEditError('failed', e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { reason?: unknown } | null;
    const reason = typeof body?.reason === 'string' ? body.reason : null;
    throw new PlanEditError(planEditFailureFor(response.status, reason), `HTTP ${response.status}${reason ? ` ${reason}` : ''}`);
  }
  const json = (await response.json().catch(() => null)) as {
    program?: { name?: string; input?: Record<string, unknown> } | null;
    reply?: string | null;
    days_per_week?: unknown;
    macros?: { protein?: unknown; fat?: unknown } | null;
  } | null;
  const program = json?.program?.name === 'generate_program' ? json.program.input : null;
  if (!program) throw new PlanEditError('failed', 'No program in response');
  const reply = typeof json?.reply === 'string' && json.reply.trim() ? json.reply.trim() : PLAN_EDIT_DONE_FALLBACK;
  const protein = whole(json?.macros?.protein, 20, 400);
  const fat = whole(json?.macros?.fat, 10, 400);
  return {
    program,
    reply,
    daysPerWeek: whole(json?.days_per_week, 1, 7),
    macros: protein != null && fat != null ? { protein, fat } : null,
  };
}

/**
 * The goal weight is the visitor's own answer, and the reveal's headline and
 * chart show it: an edited program always carries it. With no answer (a
 * strength goal) the program's own value stays.
 */
export function withAnswerTarget<P extends { target_weight_kg?: number }>(program: P, goalWeightKg: number | null | undefined): P {
  return goalWeightKg != null ? { ...program, target_weight_kg: goalWeightKg } : program;
}

/**
 * Drona's reply under the box, cut to its first sentence. The box is one line
 * high and the plan above already shows the change, so one sentence is enough.
 * A dot between digits ("4.5 weeks") does not end a sentence.
 */
export function shortReply(text: string): string {
  const t = text.trim();
  if (!t) return PLAN_EDIT_DONE_FALLBACK;
  const m = t.match(/^.*?[.!?](?=\s|$)/s);
  return m ? m[0].trim() : t;
}
