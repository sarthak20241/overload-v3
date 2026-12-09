/**
 * Change the plan right after Drona builds it (the onboarding plan reveal).
 *
 * The reveal has a Drona text box with a moving glow (components/beam), under
 * the program. The person types one change ("no running", "shorter phases"),
 * Drona sends the whole program back with that change and one or two lines on
 * what changed, and the reveal shows the new program in place.
 *
 * It works before there is an account, so it goes through the anonymous
 * ai-coach route (mode onboarding_edit) with its own per-device limit
 * (supabase/migrations/20261205120000_anon_edit_usage.sql). The app sends the
 * intake and the program it shows; the server bounds and fences every word.
 *
 * Days a week and phase 1's calories come from earlier answers and are pinned
 * again when the program lands (dronaProgramFromStructured), so Drona is told
 * to leave them and to point the person back to those questions.
 */
// Loose types on purpose: this file imports nothing, so its test runs on its
// own. The callers pass lib/onboardingDrona's AnonIntake and lib/programData's
// GeneratedProgram; the server bounds every field anyway.
type AnonIntake = object;
type GeneratedProgram = object;

/** Longest change a person may type. Equal to the server's ANON_EDIT_MAX_CHARS. */
export const PLAN_EDIT_MAX_CHARS = 300;

/** One tap sends it. Each is a change the program can really make. */
export const PLAN_EDIT_IDEAS = [
  'Make the first phase easier',
  'More upper body',
  'No running',
  'Shorter phases',
] as const;

/** The empty box's words. */
export const PLAN_EDIT_PLACEHOLDER = 'Tell Drona AI what to change';

/** Under the box while the new program is on its way. */
export const PLAN_EDIT_WORKING = 'Redoing your plan...';

/** Shown when the server answered but said nothing in words. */
export const PLAN_EDIT_DONE_FALLBACK = 'Done. Your plan is updated.';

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
  if (kind === 'limit') return "That's all the changes I can make before you sign up. Save the plan and keep changing it with me on the Goal screen.";
  if (kind === 'busy') return "I'm a bit busy right now. Your plan is the same. Try again in a little while, or save it and change it any time on the Goal screen.";
  if (kind === 'off') return "I can't change plans right now. Save this one and change it any time on the Goal screen.";
  return "That didn't go through. Your plan is the same. Try again?";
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
  return `${left} more ${left === 1 ? 'change' : 'changes'} before you sign up`;
}

/**
 * Drona's ask once the run's changes are used. A new visitor signs up (the
 * plan is saved and comes with them); someone already signed in starts it.
 */
export function planEditSignUpCopy(freshVisitor: boolean): { text: string; button: string } {
  return freshVisitor
    ? {
        text: "Love the changes. Sign up and I'll keep shaping this plan with you on the Goal screen. Everything you set here comes with you.",
        button: 'Save my plan and sign up',
      }
    : {
        text: "Love the changes. Start the plan and keep shaping it with me on the Goal screen.",
        button: 'Start my plan',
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
        device_id: args.deviceId,
        intake: args.intake,
        program: args.program,
        change,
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
  } | null;
  const program = json?.program?.name === 'generate_program' ? json.program.input : null;
  if (!program) throw new PlanEditError('failed', 'No program in response');
  const reply = typeof json?.reply === 'string' && json.reply.trim() ? json.reply.trim() : PLAN_EDIT_DONE_FALLBACK;
  return { program, reply };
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
